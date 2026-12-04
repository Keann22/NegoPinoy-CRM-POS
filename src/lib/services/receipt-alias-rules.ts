import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * When a remembered receipt match may be trusted.
 *
 * Found 2026-12-04: "fruit try" was remembered as FLOWER FRUIT TRAY - GREEN,
 * so the 5 and the 2 on the next receipt were both recorded as green. Text
 * that doesn't say which color/size can't pick one of several variants. Such
 * text is not remembered onto a variant (match the main product instead: it
 * is remembered, and Receiving splits it), and old matches like that are
 * ignored, so the line goes to staff to match.
 *
 * Supplier shorthand still works: "oil pot big", "chopping b", "green puto
 * molder" and codes like "CYG-2-24" all carry a size, color or number.
 */

const HINT_WORDS = new Set([
  // colors
  'red', 'blue', 'green', 'pink', 'black', 'white', 'gray', 'grey', 'yellow', 'orange',
  'purple', 'violet', 'brown', 'beige', 'cream', 'gold', 'silver', 'mocha', 'maroon',
  'navy', 'peach', 'mint', 'rose', 'aqua', 'teal', 'clear', 'transparent', 'ube', 'lavender',
  'blk', 'wht', 'grn', 'blu', 'pnk', 'ylw', 'yel', 'gry', 'brwn', 'brn', 'slv', 'gld', 'rd',
  // sizes and kinds
  'xs', 's', 'm', 'l', 'xl', 'xxl', 'xxxl', 'b', 'sm', 'sml', 'small', 'md', 'med', 'medium',
  'big', 'bg', 'lg', 'lrg', 'large', 'jumbo', 'mini', 'single', 'double', 'triple', 'twin',
  'queen', 'king', 'regular', 'reg', 'tall', 'short', 'long', 'wide', 'round', 'square', 'oval',
]);

const words = (s: string | null | undefined) =>
  String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);

/** The text names a variant: a number, a color/size word, or a word of the variant's own name. */
export function textNamesVariant(text: string | null | undefined, variantName: string | null | undefined): boolean {
  const own = new Set(words(variantName));
  return words(text).some((w) => /\d/.test(w) || HINT_WORDS.has(w) || own.has(w));
}

type VariantInfo = { variantName: string | null; hasSiblings: boolean };

/** Variant facts for products that are one of several variants (others are left out). */
export async function loadMultiVariantInfo(
  supabase: SupabaseClient,
  productIds: string[],
): Promise<Map<string, VariantInfo>> {
  const out = new Map<string, VariantInfo>();
  const ids = Array.from(new Set(productIds.filter(Boolean)));
  if (ids.length === 0) return out;
  const { data: prods } = await supabase.from('products').select('id, parent_id, variant_name').in('id', ids);
  const rows = ((prods || []) as { id: string; parent_id: string | null; variant_name: string | null }[]).filter(
    (p) => p.parent_id,
  );
  const parentIds = Array.from(new Set(rows.map((p) => p.parent_id as string)));
  if (parentIds.length === 0) return out;
  const { data: siblings } = await supabase
    .from('products')
    .select('parent_id')
    .in('parent_id', parentIds)
    .not('name', 'ilike', '[DELETED]%');
  const count = new Map<string, number>();
  for (const s of (siblings || []) as { parent_id: string }[]) count.set(s.parent_id, (count.get(s.parent_id) || 0) + 1);
  for (const p of rows) {
    const hasSiblings = (count.get(p.parent_id as string) || 0) > 1;
    if (hasSiblings) out.set(p.id, { variantName: p.variant_name, hasSiblings });
  }
  return out;
}

/** False when the text can't tell which of several variants it is. */
export function aliasTrustworthy(
  text: string | null | undefined,
  productId: string,
  multiVariant: Map<string, VariantInfo>,
): boolean {
  const info = multiVariant.get(productId);
  return !info || textNamesVariant(text, info.variantName);
}

/**
 * Remember a staff/owner match for this supplier, so the same text matches by
 * itself next time. Skipped for bare sizes and for text that doesn't say which
 * variant it is.
 */
export async function rememberReceiptMatch(
  supabase: SupabaseClient,
  {
    key,
    text,
    productId,
    supplierId,
    editorName,
  }: { key: string; text: string | null | undefined; productId: string; supplierId: string | null; editorName: string },
) {
  if (!key) return;
  const multi = await loadMultiVariantInfo(supabase, [productId]);
  if (!aliasTrustworthy(text, productId, multi)) return;
  await supabase.from('receipt_line_aliases').upsert(
    { supplier_key: supplierId || '', text_key: key, product_id: productId, created_by_name: editorName },
    { onConflict: 'supplier_key,text_key' },
  );
}
