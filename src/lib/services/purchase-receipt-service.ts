import type { SupabaseClient } from '@supabase/supabase-js';
import { validateReceiptImageBase64 } from '@/lib/receipt-image-validation';
import {
  readReceiptImage,
  buildCandidates,
  matchLineByCode,
  matchLineByName,
  type LineMatch,
} from '@/lib/receipt-matching';
import { isBareVariantText } from '@/lib/receipt-ocr';
import { type ReceiptOcrHints } from '@/lib/receipt-ocr-hints';
import {
  textKey,
  aliasKey,
  collectFuzzyAliasCandidateIds,
  findFuzzyAliasMatch,
} from '@/lib/receipt-alias-fuzzy';
import { processProcurementPurchases, setSupplierProductCode } from '@/lib/services/procurement-purchase-service';
import {
  aliasTrustworthy,
  loadMultiVariantInfo,
  loadSupplierAliases,
  rememberReceiptMatch,
} from '@/lib/services/receipt-alias-rules';

export { textKey };

/**
 * Snap receipt. The owners photograph a receipt at the store and are done.
 * Each photo is stored privately, read, and every line we're sure about is
 * recorded as a purchase straight away (so Jas can receive it). Lines we're
 * not sure about wait on Receiving for staff to match while unpacking; staff
 * only ever see the receipt's item text, never prices or the supplier.
 * Staff matches are remembered per supplier, so the same line matches by
 * itself next time.
 */

export const RECEIPT_BUCKET = 'purchase-receipts';
// Stricter than the Scan Receipt shortlist threshold: these get recorded
// without anyone looking, so only near-certain name matches qualify.
const AUTO_NAME_THRESHOLD = 0.6;

export type ReceiptEditor = { id: string; name: string; isManagement: boolean };
export type LineAction = 'product' | 'not_product' | 'not_in_list';
export type ReceiptLineSplitInput = { productId: string; qty: number };

/** Only save printed supplier codes that aren't bare sizes/colors ("32", "RED"). */
export function safeSupplierCode(code: string | null | undefined): string | null {
  const trimmed = String(code || '').trim();
  if (trimmed.length < 2 || isBareVariantText(trimmed)) return null;
  return trimmed.toUpperCase();
}

const wholeQty = (q: unknown) => Math.max(1, Math.round(Number(q) || 1));

/** Open staff requests (to-buy list) for these products, so a purchase takes them over. */
async function draftItemIds(supabase: SupabaseClient, productIds: string[]) {
  if (productIds.length === 0) return new Map<string, string>();
  const { data } = await supabase
    .from('purchase_order_items')
    .select('id, product_id, purchase_orders!inner(notes)')
    .eq('purchase_orders.notes', 'STAFF_DRAFT')
    .eq('status', 'pending_receipt')
    .in('product_id', productIds);
  return new Map(
    ((data || []) as { id: string; product_id: string }[]).map((d) => [d.product_id, d.id]),
  );
}

/** Bundles hold no stock; procurement tracks their parts. */
async function bundleIds(supabase: SupabaseClient, productIds: string[]) {
  if (productIds.length === 0) return new Set<string>();
  const { data } = await supabase.from('products').select('id, assembly_recipe').in('id', productIds);
  return new Set(
    ((data || []) as { id: string; assembly_recipe: unknown[] | null }[])
      .filter((p) => Array.isArray(p.assembly_recipe) && p.assembly_recipe.length > 0)
      .map((p) => p.id),
  );
}

/** Record purchases exactly like Buy on the Procurement Sheet. Returns the new PO id. */
async function recordPurchases(
  supabase: SupabaseClient,
  lines: { productId: string; qty: number; cost: number }[],
  supplierId: string | null,
  actorName: string
) {
  const drafts = await draftItemIds(supabase, lines.map((l) => l.productId));
  return processProcurementPurchases(
    supabase,
    lines.map((l) => ({ ...l, supplierId, draftItemId: drafts.get(l.productId) || null })),
    null,
    actorName
  );
}

/**
 * Claims a receipt line before its purchase is recorded: the update only goes
 * through while the line still has the status we read. Two people (or two of
 * Jas's accounts) tapping the same line can't record the purchase twice.
 */
export async function claimReceiptLine(
  supabase: SupabaseClient,
  lineId: string,
  fromStatus: string,
  patch: Record<string, unknown>
) {
  const { data, error } = await supabase
    .from('purchase_receipt_lines')
    .update(patch)
    .eq('id', lineId)
    .eq('status', fromStatus)
    .select('id');
  if (error) throw error;
  if (!data || data.length === 0) throw new Error('Someone already handled this line. Refresh the page.');
}

/** Puts a claimed line back the way it was when recording its purchase failed. */
export async function releaseReceiptLine(supabase: SupabaseClient, lineId: string, original: Record<string, unknown>) {
  await supabase
    .from('purchase_receipt_lines')
    .update({ product_id: null, po_id: null, matched_by: null, resolved_by_name: null, resolved_at: null, ...original })
    .eq('id', lineId);
}

export async function createReceipt(supabase: SupabaseClient, supplierId: string | null, editor: ReceiptEditor) {
  const { data, error } = await supabase
    .from('purchase_receipts')
    .insert({ supplier_id: supplierId || null, created_by_id: editor.id, created_by_name: editor.name })
    .select('id')
    .single();
  if (error) throw error;
  return data.id as string;
}

export async function processReceiptPhoto(
  supabase: SupabaseClient,
  { receiptId, imageBase64, editor }: { receiptId: string; imageBase64: string; editor: ReceiptEditor }
) {
  const validated = validateReceiptImageBase64(imageBase64);
  if (!validated.ok) throw new Error(validated.error);

  const { data: receipt, error: rErr } = await supabase
    .from('purchase_receipts').select('id, supplier_id').eq('id', receiptId).single();
  if (rErr || !receipt) throw new Error('Receipt not found');
  const supplierId: string | null = receipt.supplier_id;

  // 1. Keep the photo, privately.
  const photoId = crypto.randomUUID();
  const path = `${receiptId}/${photoId}.${validated.ext}`;
  const { error: upErr } = await supabase.storage
    .from(RECEIPT_BUCKET)
    .upload(path, validated.bytes, { contentType: validated.mimeType });
  if (upErr) throw new Error(`Could not save the photo: ${upErr.message}`);
  const { error: phErr } = await supabase
    .from('purchase_receipt_photos').insert({ id: photoId, receipt_id: receiptId, storage_path: path });
  if (phErr) throw phErr;

  try {
    // 2. Load supplier aliases + known products as disambiguation hints, then read it.
    const [supplierAliases, { candidates }] = await Promise.all([
      loadSupplierAliases(supabase, supplierId),
      buildCandidates(supabase, supplierId),
    ]);
    const ocrHints: ReceiptOcrHints = {
      aliases: supplierAliases.map((a) => a.textKey),
      products: supplierId
        ? candidates.map((c) => ({ code: c.existingCode, sku: c.sku, name: c.productName }))
        : [],
    };
    const { engine, lines } = await readReceiptImage(validated.normalizedDataUri, ocrHints);
    if (lines.length === 0) {
      await supabase.from('purchase_receipt_photos')
        .update({ status: 'failed', engine, error: "Couldn't read any items" }).eq('id', photoId);
      return { photoId, lines: 0, recorded: 0, toMatch: 0, engine };
    }

    // 3. Match: exact alias -> exact code/SKU -> safe fuzzy alias -> strong name match.
    const aliasByKey = new Map<string, string>();
    for (const a of supplierAliases) {
      if (!aliasByKey.has(a.textKey)) aliasByKey.set(a.textKey, a.productId);
    }
    const lineKeys = lines.map((l) => aliasKey(l.description || l.code || l.rawText)).filter(Boolean);
    const candidateAliasIds = collectFuzzyAliasCandidateIds(lineKeys, supplierAliases);
    // Old matches of plain text onto one of several variants ("fruit try" -> GREEN) are not trusted.
    const multiVariant = await loadMultiVariantInfo(supabase, candidateAliasIds);

    const matched = lines.map((line) => {
      const lineText = line.description || line.code || line.rawText;
      const lineKey = aliasKey(lineText);
      const exactId = lineKey ? aliasByKey.get(lineKey) : undefined;
      const exactProduct = exactId && aliasTrustworthy(lineText, exactId, multiVariant) ? exactId : undefined;
      let m: Pick<LineMatch, 'productId' | 'matchedBy'> | null = exactProduct
        ? { productId: exactProduct, matchedBy: 'alias' }
        : null;
      if (!m) m = matchLineByCode(line, candidates);
      if (!m && lineKey) {
        const fuzzy = findFuzzyAliasMatch(lineKey, supplierAliases, (pid) =>
          aliasTrustworthy(lineText, pid, multiVariant),
        );
        if (fuzzy) m = { productId: fuzzy.productId, matchedBy: 'alias_fuzzy' };
      }
      if (!m) m = matchLineByName(line, candidates, AUTO_NAME_THRESHOLD);
      return { line, match: m };
    });
    const bundles = await bundleIds(supabase, matched.filter((x) => x.match).map((x) => x.match!.productId));
    matched.forEach((x) => { if (x.match && bundles.has(x.match.productId)) x.match = null; });

    // 4. Record the sure ones as one purchase (same product on several lines adds up).
    const byProduct = new Map<string, { productId: string; qty: number; cost: number }>();
    matched.forEach(({ line, match }) => {
      if (!match) return;
      const agg = byProduct.get(match.productId) || { productId: match.productId, qty: 0, cost: 0 };
      agg.qty += wholeQty(line.qty);
      if (Number(line.unitCost) > 0) agg.cost = Number(line.unitCost);
      byProduct.set(match.productId, agg);
    });
    const poId = byProduct.size > 0
      ? await recordPurchases(supabase, Array.from(byProduct.values()), supplierId, editor.name)
      : null;

    // 5. Keep every line, so the receipt can be checked later.
    const rows = matched.map(({ line, match }) => ({
      receipt_id: receiptId,
      photo_id: photoId,
      raw_text: line.rawText,
      description: line.description || line.rawText,
      code: line.code,
      qty: wholeQty(line.qty),
      unit_cost: Number(line.unitCost) || 0,
      status: match ? 'recorded' : 'unmatched',
      product_id: match?.productId || null,
      po_id: match ? poId : null,
      matched_by: match?.matchedBy || null,
    }));
    const { error: lnErr } = await supabase.from('purchase_receipt_lines').insert(rows);
    if (lnErr) throw lnErr;

    await supabase.from('purchase_receipt_photos').update({ status: 'read', engine }).eq('id', photoId);
    const recorded = rows.filter((r) => r.status === 'recorded').length;
    return { photoId, lines: rows.length, recorded, toMatch: rows.length - recorded, engine };
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    await supabase.from('purchase_receipt_photos')
      .update({ status: 'failed', error: msg.slice(0, 300) }).eq('id', photoId);
    const err = e instanceof Error ? e : new Error(msg);
    (err as Error & { photoId?: string }).photoId = photoId;
    throw err;
  }
}

/** Staff view: the receipt's item text only. No prices, quantities or supplier. */
export async function listLinesToMatch(supabase: SupabaseClient) {
  const { data, error } = await supabase
    .from('purchase_receipt_lines')
    .select('id, description, created_at')
    .eq('status', 'unmatched')
    .order('created_at', { ascending: true })
    .limit(200);
  if (error) throw error;
  return ((data || []) as { id: string; description: string | null; created_at: string }[]).map((l) => ({
    id: l.id,
    description: l.description,
    createdAt: l.created_at,
  }));
}

export async function resolveLine(
  supabase: SupabaseClient,
  { lineId, action, productId, editor }: { lineId: string; action: LineAction; productId?: string; editor: ReceiptEditor }
) {
  const { data: line, error } = await supabase
    .from('purchase_receipt_lines')
    .select('id, status, description, code, qty, unit_cost, purchase_receipts!inner(supplier_id)')
    .eq('id', lineId).single();
  if (error || !line) throw new Error('Receipt line not found');
  if (line.status !== 'unmatched') throw new Error('Someone already handled this line. Refresh the page.');

  const done = { resolved_by_name: editor.name, resolved_at: new Date().toISOString() };
  if (action !== 'product') {
    await claimReceiptLine(supabase, lineId, 'unmatched', { status: action, ...done });
    return;
  }

  if (!productId) throw new Error('Pick the product first.');
  if ((await bundleIds(supabase, [productId])).size > 0) {
    throw new Error('That is a bundle. Pick the actual item that arrived.');
  }
  const rec = line as unknown as { purchase_receipts?: { supplier_id?: string | null } };
  const supplierId: string | null = rec.purchase_receipts?.supplier_id || null;
  await claimReceiptLine(supabase, lineId, 'unmatched', {
    status: 'recorded', product_id: productId, matched_by: 'staff', ...done,
  });
  let poId: string;
  try {
    poId = await recordPurchases(
      supabase,
      [{ productId, qty: wholeQty(line.qty), cost: Number(line.unit_cost) || 0 }],
      supplierId,
      editor.name
    );
  } catch (e) {
    await releaseReceiptLine(supabase, lineId, { status: 'unmatched' });
    throw e;
  }
  const { error: uErr } = await supabase.from('purchase_receipt_lines').update({ po_id: poId }).eq('id', lineId);
  if (uErr) throw uErr;

  // Remember it for next time (not when the text doesn't say which variant).
  await rememberReceiptMatch(supabase, {
    key: aliasKey(line.description), text: line.description, productId, supplierId, editorName: editor.name,
  });
  const code = safeSupplierCode(line.code);
  if (supplierId && code) {
    try {
      await setSupplierProductCode(supabase, productId, supplierId, code);
    } catch (codeErr) {
      console.warn('Could not save supplier product code (non-fatal):', codeErr);
    }
  }
}

/**
 * Split one receipt line (e.g. "5x flower fruit tray 4blue 1green") into
 * multiple products/variants at the same unit cost, sharing one PO.
 * Deliberately does NOT save an alias so mixed lines don't pollute future reads.
 */
export async function splitReceiptLine(
  supabase: SupabaseClient,
  {
    lineId,
    splits,
    editor,
    allowNotInList = false,
  }: {
    lineId: string;
    splits: ReceiptLineSplitInput[];
    editor: ReceiptEditor;
    allowNotInList?: boolean;
  },
) {
  const { data: line, error } = await supabase
    .from('purchase_receipt_lines')
    .select('id, receipt_id, photo_id, raw_text, description, code, qty, unit_cost, status, resolved_by_name, resolved_at, purchase_receipts!inner(supplier_id)')
    .eq('id', lineId)
    .single();
  if (error || !line) throw new Error('Receipt line not found');
  const allowedStatuses = allowNotInList ? ['unmatched', 'not_in_list'] : ['unmatched'];
  if (!allowedStatuses.includes(line.status)) {
    throw new Error('Someone already handled this line. Refresh the page.');
  }

  const expectedTotal = wholeQty(line.qty);
  const byProduct = new Map<string, number>();
  for (const s of splits || []) {
    const pid = typeof s.productId === 'string' ? s.productId.trim() : '';
    const q = Math.round(Number(s.qty) || 0);
    if (!pid) throw new Error('Pick a product for every split row.');
    if (q < 1) throw new Error('Each split quantity must be at least 1.');
    byProduct.set(pid, (byProduct.get(pid) || 0) + q);
  }
  const aggregated = Array.from(byProduct, ([productId, qty]) => ({ productId, qty }));
  if (aggregated.length < 2) throw new Error('Pick at least 2 different products to split.');
  const sumQty = aggregated.reduce((s, x) => s + x.qty, 0);
  if (sumQty !== expectedTotal) {
    throw new Error(`Split quantities must add up to ${expectedTotal} (got ${sumQty}).`);
  }

  const bundles = await bundleIds(supabase, aggregated.map((x) => x.productId));
  if (bundles.size > 0) {
    throw new Error('Bundles cannot be received directly. Pick the actual items that arrived.');
  }

  const supplierId: string | null =
    ((line as unknown as { purchase_receipts?: { supplier_id?: string | null } }).purchase_receipts?.supplier_id) || null;
  const unitCost = Number(line.unit_cost) || 0;

  const now = new Date().toISOString();
  const [first, ...rest] = aggregated;
  await claimReceiptLine(supabase, lineId, line.status, {
    qty: first.qty,
    status: 'recorded',
    product_id: first.productId,
    matched_by: 'staff',
    resolved_by_name: editor.name,
    resolved_at: now,
  });
  let poId: string;
  try {
    poId = await recordPurchases(
      supabase,
      aggregated.map((x) => ({ productId: x.productId, qty: x.qty, cost: unitCost })),
      supplierId,
      editor.name,
    );
  } catch (e) {
    await releaseReceiptLine(supabase, lineId, {
      status: line.status,
      qty: line.qty,
      resolved_by_name: line.resolved_by_name,
      resolved_at: line.resolved_at,
    });
    throw e;
  }
  const { error: uErr } = await supabase.from('purchase_receipt_lines').update({ po_id: poId }).eq('id', lineId);
  if (uErr) throw uErr;

  if (rest.length > 0) {
    const { error: insErr } = await supabase.from('purchase_receipt_lines').insert(
      rest.map((item) => ({
        receipt_id: line.receipt_id,
        photo_id: line.photo_id,
        raw_text: line.raw_text,
        description: line.description,
        code: line.code,
        qty: item.qty,
        unit_cost: unitCost,
        status: 'recorded',
        product_id: item.productId,
        po_id: poId,
        matched_by: 'staff',
        resolved_by_name: editor.name,
        resolved_at: now,
      })),
    );
    if (insErr) throw insErr;
  }
}

/** Admin view of recent receipts: who snapped, supplier, and what happened to each line. */
export async function listRecentReceipts(supabase: SupabaseClient, days = 3) {
  const since = new Date(Date.now() - days * 86400000).toISOString();
  const { data, error } = await supabase
    .from('purchase_receipts')
    .select('id, created_at, created_by_name, supplier_id, suppliers(name), purchase_receipt_photos(id, status, error), purchase_receipt_lines(id, status, description, qty, unit_cost)')
    .gte('created_at', since)
    .order('created_at', { ascending: false });
  if (error) throw error;
  type RecentRow = {
    id: string;
    created_at: string;
    created_by_name: string | null;
    suppliers: { name: string | null } | { name: string | null }[] | null;
    purchase_receipt_photos: { id: string; status: string; error: string | null }[] | null;
    purchase_receipt_lines: { id: string; status: string; description: string | null; qty: number | string; unit_cost: number | string }[] | null;
  };
  return ((data || []) as unknown as RecentRow[]).map((r) => {
    const lines = r.purchase_receipt_lines || [];
    const count = (s: string) => lines.filter((l) => l.status === s).length;
    const sup = Array.isArray(r.suppliers) ? r.suppliers[0] : r.suppliers;
    return {
      id: r.id,
      createdAt: r.created_at,
      createdBy: r.created_by_name,
      supplierName: sup?.name || null,
      photos: (r.purchase_receipt_photos || []).map((p) => ({ id: p.id, status: p.status, error: p.error })),
      recorded: count('recorded'),
      toMatch: count('unmatched'),
      notProduct: count('not_product'),
      notInList: lines.filter((l) => l.status === 'not_in_list')
        .map((l) => ({ id: l.id, description: l.description, qty: Number(l.qty), unitCost: Number(l.unit_cost) })),
    };
  });
}
