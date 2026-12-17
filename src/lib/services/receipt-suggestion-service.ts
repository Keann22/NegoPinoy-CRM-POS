import type { SupabaseClient } from '@supabase/supabase-js';
import type { DeliverySlipSuggestion } from '@/types';
import { longestToken, tokenScore } from '@/lib/receipt-ocr';
import { aliasKey, rankFuzzyAliasSuggestions, type FuzzyAliasMatch } from '@/lib/receipt-alias-fuzzy';
import { calculateProcurementDemand } from './procurement-demand-service';
import {
  loadMultiVariantInfo,
  loadSupplierAliases,
  suggestionAliasTrustworthy,
} from './receipt-alias-rules';

type RawProductRow = {
  id: string;
  name: string | null;
  variant_name: string | null;
  sku: string | null;
  supplier_id: string | null;
  supplier_pricing: { supplierId?: string; supplierCode?: string }[] | null;
  assembly_recipe: unknown[] | null;
};

type CandidateItem = {
  productId: string;
  productName: string;
  sku: string | null;
  supplierCode: string | null;
  belongsToSupplier: boolean;
  onBuyList: boolean;
  isParent: boolean;
};

const ABBREV: Record<string, string> = {
  pnk: 'pink',
  blk: 'black',
  wht: 'white',
  grn: 'green',
  blu: 'blue',
  knf: 'knife',
  ss: 'stainless',
  mk: 'maker',
  // Not "g" (grams: "500 g"), "r" or "kit" (tool kit, perfume kit): they misread more than they fix.
};

const normalizeUnit = (u: string) => {
  const low = u.toLowerCase();
  if (low === 'inch' || low === 'inches' || low === '"') return 'in';
  if (low === 'pcs' || low === 'pc') return 'pc';
  return low;
};

const expandText = (raw: string): string => {
  const cleaned = raw
    .replace(/\bs\/s\b/gi, 'stainless')
    .replace(/([a-z0-9])\*/gi, '$1x')
    .replace(/\*/g, ' ');
  return cleaned
    .split(/\s+/)
    .map((w) => {
      const low = w.toLowerCase().replace(/[^a-z0-9]/g, '');
      return ABBREV[low] || w;
    })
    .join(' ');
};

const extractDimensions = (s: string): string[] => {
  const out: string[] = [];
  const matches = s.toLowerCase().matchAll(/\b(\d+(?:\.\d+)?)\s*[*x×]\s*(\d+(?:\.\d+)?)(?:\s*[*x×]\s*(\d+(?:\.\d+)?))?\s*(?:cm|mm)?\b/g);
  for (const m of matches) {
    out.push(m[3] ? `${m[1]}x${m[2]}x${m[3]}` : `${m[1]}x${m[2]}`);
  }
  return out;
};

const extractUnitSizes = (s: string): { value: number; unit: string }[] => {
  const out: { value: number; unit: string }[] = [];
  const matches = s.toLowerCase().matchAll(/\b(\d+(?:\.\d+)?)\s*(kg|g|l|ml|cm|mm|in|inch|oz|pc|pcs)\b/g);
  for (const m of matches) {
    const val = Number(m[1]);
    if (Number.isFinite(val)) out.push({ value: val, unit: normalizeUnit(m[2]) });
  }
  return out;
};

function scoreCandidate(
  line: { description: string; code: string | null },
  c: CandidateItem,
  allowCloseUnit: boolean,
): number {
  if (line.code) {
    const target = line.code.trim().toUpperCase();
    if (c.supplierCode && c.supplierCode.toUpperCase() === target) return 1.0;
    if (c.sku && c.sku.toUpperCase() === target) return 0.98;
  }

  const lineDesc = expandText(line.description || '');
  const candName = expandText(c.productName || '');

  // Dimension match (e.g. 60*35*35cm <-> 60x35x35)
  const lineDims = extractDimensions(line.description || '');
  const candDims = extractDimensions(c.productName || '');
  if (lineDims.length > 0 && candDims.length > 0) {
    if (lineDims.some((d) => candDims.includes(d))) return 0.9;
  }

  // Unit-size match (e.g. 15kg <-> 15kg, or close 4kg <-> 5kg within same supplier)
  const lineUnits = extractUnitSizes(lineDesc);
  const candUnits = extractUnitSizes(candName);
  let unitScore = 0;
  let unitConflict = false;

  if (lineUnits.length > 0 && candUnits.length > 0) {
    const exactUnit = lineUnits.some((lu) =>
      candUnits.some((cu) => cu.unit === lu.unit && cu.value === lu.value),
    );
    if (exactUnit) {
      unitScore = 0.78;
    } else {
      const sameUnitPairs = lineUnits.flatMap((lu) =>
        candUnits.filter((cu) => cu.unit === lu.unit).map((cu) => ({ lu, cu })),
      );
      if (sameUnitPairs.length > 0) {
        const close = allowCloseUnit && sameUnitPairs.some(({ lu, cu }) => {
          const max = Math.max(lu.value, cu.value);
          return max > 0 && Math.abs(lu.value - cu.value) / max <= 0.25;
        });
        if (close) unitScore = 0.45;
        else unitConflict = true;
      }
    }
  }

  const wordScore = tokenScore(lineDesc, candName);
  const combined = Math.max(unitScore, wordScore, unitScore > 0 && wordScore > 0 ? Math.min(0.95, unitScore + wordScore * 0.25) : 0);
  if (unitConflict && unitScore === 0) return combined * 0.2;
  return combined;
}

const isUsableProduct = (p: RawProductRow) =>
  !!p.name &&
  !p.name.startsWith('[DELETED]') &&
  !(Array.isArray(p.assembly_recipe) && p.assembly_recipe.length > 0);

const displayNameOf = (p: RawProductRow) =>
  p.variant_name && p.name && !p.name.includes(p.variant_name) ? `${p.name} [${p.variant_name}]` : p.name || 'Product';

const toSuggestion = (c: CandidateItem): DeliverySlipSuggestion => ({
  productId: c.productId,
  productName: c.productName,
  isParent: c.isParent,
  onBuyList: c.onBuyList,
});

/**
 * Computes up to 5 staff-safe product suggestions per unresolved receipt line:
 * 1) Current Procurement Sheet (Need to Buy / open requests) for this supplier
 * 2) Full product catalog for this supplier
 * 3) Cryptic-line buy-list fallback / other buy-list / broad catalog fallback
 *
 * STRICT CONFIDENTIALITY: never returns supplier IDs, supplier names, costs, or codes.
 */
export async function getSuggestionsForReceiptLines(
  supabase: SupabaseClient,
  receiptId: string,
  opts: { includeNotInList?: boolean } = {},
): Promise<Record<string, DeliverySlipSuggestion[]>> {
  const { data: receipt, error: rErr } = await supabase
    .from('purchase_receipts')
    .select('id, supplier_id')
    .eq('id', receiptId)
    .maybeSingle();
  if (rErr) throw rErr;
  if (!receipt) return {};

  const statuses = opts.includeNotInList ? ['unmatched', 'not_in_list'] : ['unmatched'];
  const { data: rawLines, error: lErr } = await supabase
    .from('purchase_receipt_lines')
    .select('id, description, code, status')
    .eq('receipt_id', receiptId)
    .in('status', statuses)
    .order('created_at', { ascending: true });
  if (lErr) throw lErr;

  const lines = (rawLines || []) as { id: string; description: string | null; code: string | null }[];
  if (lines.length === 0) return {};

  const supplierId: string | null = receipt.supplier_id || null;

  // Load current Procurement Sheet product IDs + remembered supplier aliases.
  const [{ data: drafts }, { data: pendingPurchased }, supplierAliases] = await Promise.all([
    supabase
      .from('purchase_order_items')
      .select('product_id, purchase_orders!inner(notes)')
      .eq('purchase_orders.notes', 'STAFF_DRAFT')
      .eq('status', 'pending_receipt'),
    supabase
      .from('purchase_order_items')
      .select('id, product_id, expected_qty, received_qty, purchase_orders!inner(notes)')
      .or('notes.is.null,notes.neq.STAFF_DRAFT', { foreignTable: 'purchase_orders' })
      .eq('status', 'pending_receipt'),
    loadSupplierAliases(supabase, supplierId),
  ]);

  const draftIds = new Set((drafts || []).map((d: { product_id: string }) => d.product_id).filter(Boolean));
  const { needToBuyMap } = await calculateProcurementDemand(supabase, draftIds, pendingPurchased || []);
  const buyListIds = new Set<string>(draftIds);
  needToBuyMap.forEach((qty, id) => {
    if (qty > 0) buyListIds.add(id);
  });

  // Fetch candidate products: supplier products + buy-list products.
  const poolMap = new Map<string, RawProductRow>();
  if (supplierId) {
    const [{ data: priced }, { data: direct }] = await Promise.all([
      supabase
        .from('products')
        .select('id, name, variant_name, sku, supplier_id, supplier_pricing, assembly_recipe')
        .contains('supplier_pricing', [{ supplierId }])
        .not('name', 'ilike', '[DELETED]%'),
      supabase
        .from('products')
        .select('id, name, variant_name, sku, supplier_id, supplier_pricing, assembly_recipe')
        .eq('supplier_id', supplierId)
        .not('name', 'ilike', '[DELETED]%'),
    ]);
    for (const p of [...(priced || []), ...(direct || [])] as unknown as RawProductRow[]) {
      if (isUsableProduct(p)) poolMap.set(p.id, p);
    }
  }

  // Compute fuzzy alias suggestions once per line so pool loading, multi-variant checks, and ranking stay aligned.
  const rawFuzzyByLine = new Map<string, FuzzyAliasMatch[]>();
  const fuzzySuggestedSet = new Set<string>();
  for (const l of lines) {
    const hits = rankFuzzyAliasSuggestions(aliasKey(l.description || ''), supplierAliases, { limit: 10 });
    rawFuzzyByLine.set(l.id, hits);
    for (const h of hits) fuzzySuggestedSet.add(h.productId);
  }
  const fuzzySuggestedIds = Array.from(fuzzySuggestedSet);

  const missingPoolIds = Array.from(
    new Set([...buyListIds, ...fuzzySuggestedIds]),
  ).filter((id) => !poolMap.has(id));
  for (let i = 0; i < missingPoolIds.length; i += 200) {
    const { data: rows } = await supabase
      .from('products')
      .select('id, name, variant_name, sku, supplier_id, supplier_pricing, assembly_recipe')
      .in('id', missingPoolIds.slice(i, i + 200))
      .not('name', 'ilike', '[DELETED]%');
    for (const p of (rows || []) as unknown as RawProductRow[]) {
      if (isUsableProduct(p)) poolMap.set(p.id, p);
    }
  }

  const multiVariant = await loadMultiVariantInfo(supabase, fuzzySuggestedIds);

  // Detect which candidate products are parent products with active variants.
  const allPoolIds = Array.from(poolMap.keys());
  const parentIdsSet = new Set<string>();
  for (let i = 0; i < allPoolIds.length; i += 200) {
    const { data: children } = await supabase
      .from('products')
      .select('parent_id')
      .in('parent_id', allPoolIds.slice(i, i + 200))
      .not('name', 'ilike', '[DELETED]%');
    for (const ch of (children || []) as { parent_id: string | null }[]) {
      if (ch.parent_id) parentIdsSet.add(ch.parent_id);
    }
  }

  const candidates: CandidateItem[] = Array.from(poolMap.values()).map((p) => {
    const pricingEntry = supplierId && Array.isArray(p.supplier_pricing)
      ? p.supplier_pricing.find((sp) => sp?.supplierId === supplierId)
      : undefined;
    const belongsToSupplier = !!supplierId && (p.supplier_id === supplierId || !!pricingEntry);
    return {
      productId: p.id,
      productName: displayNameOf(p),
      sku: p.sku || null,
      supplierCode: pricingEntry?.supplierCode || null,
      belongsToSupplier,
      onBuyList: buyListIds.has(p.id),
      isParent: parentIdsSet.has(p.id),
    };
  });

  const candidateById = new Map(candidates.map((c) => [c.productId, c]));
  const tier1A = candidates.filter((c) => c.belongsToSupplier && c.onBuyList);
  const tier2 = candidates.filter((c) => c.belongsToSupplier && !c.onBuyList);
  const tier1B = candidates.filter((c) => !c.belongsToSupplier && c.onBuyList);

  const result: Record<string, DeliverySlipSuggestion[]> = {};

  for (const line of lines) {
    const desc = line.description || '';
    const lineInput = { description: desc, code: line.code };
    const picked: DeliverySlipSuggestion[] = [];
    const seen = new Set<string>();

    const fuzzyHits = (rawFuzzyByLine.get(line.id) || [])
      .filter((hit) => suggestionAliasTrustworthy(desc, hit.aliasKey, hit.productId, multiVariant))
      .slice(0, 3);
    for (const hit of fuzzyHits) {
      if (picked.length >= 5) break;
      const cand = candidateById.get(hit.productId);
      if (!cand || seen.has(cand.productId)) continue;
      seen.add(cand.productId);
      picked.push(toSuggestion(cand));
    }

    const addRanked = (pool: CandidateItem[], minScore: number, allowClose: boolean) => {
      const scored = pool
        .filter((c) => !seen.has(c.productId))
        .map((c) => ({ c, score: scoreCandidate(lineInput, c, allowClose) }))
        .filter((x) => x.score >= minScore)
        .sort((a, b) => b.score - a.score || a.c.productName.localeCompare(b.c.productName));
      for (const { c } of scored) {
        if (picked.length >= 5) break;
        seen.add(c.productId);
        picked.push(toSuggestion(c));
      }
    };

    // Tier 1A: Procurement Sheet for this supplier (exact/word match, then close-unit)
    addRanked(tier1A, 0.05, true);
    // Tier 2: Supplier's full catalog
    if (picked.length < 5) addRanked(tier2, 0.05, true);
    // Cryptic-line fallback: show up to 5 Procurement Sheet items for this supplier
    if (picked.length === 0 && tier1A.length > 0) {
      const sorted = [...tier1A].sort((a, b) => a.productName.localeCompare(b.productName)).slice(0, 5);
      for (const c of sorted) {
        seen.add(c.productId);
        picked.push(toSuggestion(c));
      }
    }
    // Tier 1B: Other Procurement Sheet items with a solid match
    if (picked.length < 5) addRanked(tier1B, 0.3, false);

    // Tier 3: Broad catalog search fallback
    if (picked.length < 3) {
      const token = longestToken(expandText(desc));
      if (token) {
        const { data: broad } = await supabase
          .from('products')
          .select('id, name, variant_name, assembly_recipe')
          .ilike('name', `%${token}%`)
          .not('name', 'ilike', '[DELETED]%')
          .limit(8);
        for (const p of (broad || []) as unknown as RawProductRow[]) {
          if (picked.length >= 5) break;
          if (!isUsableProduct(p) || seen.has(p.id)) continue;
          seen.add(p.id);
          picked.push({
            productId: p.id,
            productName: displayNameOf(p),
            isParent: false,
            onBuyList: buyListIds.has(p.id),
          });
        }
      }
    }

    result[line.id] = picked;
  }

  return result;
}
