import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { validateReceiptImageBase64 } from '@/lib/receipt-image-validation';
import { getRequestEditor } from '@/lib/services/request-editor';
import {
  readReceiptImage,
  buildCandidates,
  matchLineByCode,
  matchLineByName,
  shortlistFor,
  type Candidate,
  type LineMatch,
} from '@/lib/receipt-matching';
import { type ReceiptOcrHints } from '@/lib/receipt-ocr-hints';
import {
  aliasKey,
  collectFuzzyAliasCandidateIds,
  findFuzzyAliasMatch,
  rankFuzzyAliasSuggestions,
  type FuzzyAliasMatch,
} from '@/lib/receipt-alias-fuzzy';
import {
  aliasTrustworthy,
  loadMultiVariantInfo,
  loadSupplierAliases,
  suggestionAliasTrustworthy,
} from '@/lib/services/receipt-alias-rules';

export const maxDuration = 60;

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const supabase = createClient(supabaseUrl, supabaseKey);

export async function POST(request: Request) {
  try {
    const editor = await getRequestEditor();
    if (!editor?.isManagement) {
      return NextResponse.json({ error: 'Owners only' }, { status: 403 });
    }

    const body = await request.json();
    const imageBase64 = typeof body?.imageBase64 === 'string' ? body.imageBase64 : '';
    const supplierId =
      typeof body?.supplierId === 'string' && body.supplierId.trim() ? body.supplierId.trim() : null;
    const tableItems = Array.isArray(body?.tableItems) ? body.tableItems : undefined;

    if (!imageBase64) {
      return NextResponse.json({ error: 'Missing imageBase64' }, { status: 400 });
    }

    const validated = validateReceiptImageBase64(imageBase64);
    if (!validated.ok) {
      return NextResponse.json({ error: validated.error }, { status: 400 });
    }

    // 1. Load supplier-scoped candidates + remembered aliases as disambiguation hints.
    const [{ candidates, codeByProduct }, supplierAliases] = await Promise.all([
      buildCandidates(supabase, supplierId, tableItems),
      loadSupplierAliases(supabase, supplierId),
    ]);
    const ocrHints: ReceiptOcrHints = {
      aliases: supplierAliases.map((a) => a.textKey),
      products:
        supplierId || (tableItems && tableItems.length > 0)
          ? candidates.map((c) => ({ code: c.existingCode, sku: c.sku, name: c.productName }))
          : [],
    };

    // 2. Read the receipt into line items.
    const { engine, lines } = await readReceiptImage(validated.normalizedDataUri, ocrHints);

    // 3. Match each line (exact alias -> exact code/SKU -> fuzzy alias -> name); unsure lines get a shortlist.
    const aliasByKey = new Map<string, string>();
    for (const a of supplierAliases) {
      if (!aliasByKey.has(a.textKey)) aliasByKey.set(a.textKey, a.productId);
    }
    const lineKeys = lines.map((l) => aliasKey(l.description || l.code || l.rawText)).filter(Boolean);
    const fuzzySuggestionsPerLine: FuzzyAliasMatch[][] = lines.map((l) =>
      rankFuzzyAliasSuggestions(aliasKey(l.description || l.code || l.rawText), supplierAliases, { limit: 8 }),
    );
    const candidateAliasIds = Array.from(
      new Set([
        ...collectFuzzyAliasCandidateIds(lineKeys, supplierAliases),
        ...fuzzySuggestionsPerLine.flatMap((hits) => hits.map((h) => h.productId)),
      ]),
    );
    const multiVariant = await loadMultiVariantInfo(supabase, candidateAliasIds);

    const candidateById = new Map<string, Candidate>(candidates.map((c) => [c.productId, c]));
    const missingAliasIds = candidateAliasIds.filter((id) => !candidateById.has(id));
    for (let i = 0; i < missingAliasIds.length; i += 200) {
      const { data: extraProds } = await supabase
        .from('products')
        .select('id, name, sku')
        .in('id', missingAliasIds.slice(i, i + 200))
        .not('name', 'ilike', '[DELETED]%');
      for (const p of (extraProds || []) as { id: string; name: string | null; sku: string | null }[]) {
        candidateById.set(p.id, {
          productId: p.id,
          productName: p.name || 'Product',
          sku: p.sku ?? null,
          existingCode: codeByProduct.get(p.id) ?? null,
        });
      }
    }

    const results = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const lineText = line.description || line.code || line.rawText;
      const lineKey = aliasKey(lineText);
      const exactId = lineKey ? aliasByKey.get(lineKey) : undefined;
      let match: LineMatch | null = null;
      if (exactId && aliasTrustworthy(lineText, exactId, multiVariant)) {
        const c = candidateById.get(exactId);
        if (c) match = { ...c, matchedBy: 'alias', confidence: 1 };
      }
      if (!match) match = matchLineByCode(line, candidates);
      if (!match && lineKey) {
        const fuzzy = findFuzzyAliasMatch(lineKey, supplierAliases, (pid) =>
          aliasTrustworthy(lineText, pid, multiVariant),
        );
        if (fuzzy) {
          const c = candidateById.get(fuzzy.productId);
          if (c) match = { ...c, matchedBy: 'alias_fuzzy', confidence: fuzzy.similarity };
        }
      }
      if (!match) match = matchLineByName(line, candidates);

      const shortlist: Candidate[] = [];
      if (!match) {
        const fuzzyShortlist = fuzzySuggestionsPerLine[i]
          .filter((h) => suggestionAliasTrustworthy(lineText, h.aliasKey, h.productId, multiVariant))
          .slice(0, 3)
          .map((h) => candidateById.get(h.productId))
          .filter((c): c is Candidate => !!c);
        const tokenShortlist = await shortlistFor(supabase, line, candidates, codeByProduct);
        const seen = new Set<string>();
        for (const c of [...fuzzyShortlist, ...tokenShortlist]) {
          if (shortlist.length >= 5) break;
          if (seen.has(c.productId)) continue;
          seen.add(c.productId);
          shortlist.push(c);
        }
      }

      results.push({
        rawText: line.rawText,
        qty: line.qty,
        unitCost: line.unitCost,
        code: line.code,
        match,
        candidates: shortlist,
      });
    }

    return NextResponse.json({
      success: true,
      engine,
      lineCount: results.length,
      lines: results,
    });
  } catch (error: unknown) {
    console.error('[ScanReceipt] Error:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to scan receipt' },
      { status: 500 }
    );
  }
}
