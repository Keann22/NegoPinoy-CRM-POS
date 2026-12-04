import type { SupabaseClient } from '@supabase/supabase-js';
import type { BundleComponentOption } from '@/types/customer-returns.types';

/*
 * Part-only returns (owner, 2026-12-04; docs/BUSINESS_WORKFLOW.md "Part-only returns").
 * Often only one part of a product comes back damaged ("takip lang"):
 *   bundle (assembly_recipe)  -> the case row can be split into its parts
 *                                (one row per part, parent_product_id = the bundle)
 *   single SKU                -> part_description says which part ("Takip / lid")
 * On a re-ship, a fresh part can be swapped in from the shelf
 * (swapped_from_shelf_qty), so the order goes out again without waiting.
 *
 * This file only reads (recipes, counts). The writes are in customer-return-swap.ts.
 */

/** Parts of each bundle among these products (products without a recipe are left out). */
export async function loadBundleRecipes(
  supabase: SupabaseClient, productIds: (string | null | undefined)[]
): Promise<Map<string, BundleComponentOption[]>> {
  const out = new Map<string, BundleComponentOption[]>();
  const ids = Array.from(new Set(productIds.filter((id): id is string => !!id)));
  if (ids.length === 0) return out;
  const { data: rows, error } = await supabase.from('products').select('id, assembly_recipe').in('id', ids);
  if (error) throw error;
  const recipes = new Map<string, { id: string; qty: number }[]>();
  for (const p of rows || []) {
    const recipe: any[] = Array.isArray(p.assembly_recipe) ? p.assembly_recipe : [];
    const parts = recipe
      .map((c) => ({ id: String(c.productId || c.component_id || ''), qty: Number(c.quantity) || 1 }))
      .filter((c) => c.id);
    if (parts.length > 0) recipes.set(p.id, parts);
  }
  const partIds = Array.from(new Set(Array.from(recipes.values()).flat().map((c) => c.id)));
  if (partIds.length === 0) return out;
  const { data: names } = await supabase.from('products').select('id, name').in('id', partIds);
  const nameOf = new Map((names || []).map((n: any) => [n.id, n.name as string]));
  for (const [bundleId, parts] of recipes) {
    out.set(bundleId, parts.map((c) => ({ productId: c.id, productName: nameOf.get(c.id) || 'Unknown part', qtyPerBundle: c.qty })));
  }
  return out;
}

interface DamageRow {
  damaged_qty?: number | null;
  damaged_action?: string | null;
  swapped_from_shelf_qty?: number | null;
}

/** Damaged pieces still without a fresh part in the parcel. */
export const unswappedDamaged = (i: DamageRow) =>
  Math.max(0, (Number(i.damaged_qty) || 0) - (Number(i.swapped_from_shelf_qty) || 0));

/**
 * Re-ship: every damaged piece has a fresh part from the shelf in the parcel, or
 * the damaged pieces got a replacement order of their own. The order can then go
 * back out even while the owners still have to say what happens to the broken
 * piece (owner decision D2, 2026-12-04).
 */
export function allDamagedResolvedForReship(r: { replacement_order_id?: string | null }, items: DamageRow[]): boolean {
  if (r.replacement_order_id) return true;
  return items.every((i) => unswappedDamaged(i) === 0);
}

/** Re-ship may run: damaged pieces are swapped / replaced, or the owners already decided on all of them. */
export function reshipDamageCleared(r: { replacement_order_id?: string | null }, items: DamageRow[]): boolean {
  return allDamagedResolvedForReship(r, items)
    || items.every((i) => !((Number(i.damaged_qty) || 0) > 0) || !!i.damaged_action);
}

interface CaseRow {
  order_item_id?: string | null;
  parent_product_id?: string | null;
  product_id?: string | null;
  qty?: number | null;
  good_qty?: number | null;
  swapped_from_shelf_qty?: number | null;
}

const qtyPerBundle = (recipe: BundleComponentOption[], productId: string | null | undefined) =>
  recipe.find((c) => c.productId === productId)?.qtyPerBundle || 1;

/**
 * How many units of the order line some case rows stand for. Rows of a split
 * bundle share the line's order_item_id: they are one bundle unit per
 * qtyPerBundle pieces, never one unit per part.
 *   'all'    -> every unit the rows cover (a part counts its whole bundle)
 *   'intact' -> units that can go out again: good + swapped pieces, and a
 *               bundle only when every one of its parts is there
 */
export function lineUnits(rows: CaseRow[], recipe: BundleComponentOption[], mode: 'all' | 'intact'): number {
  const piece = (r: CaseRow) => mode === 'intact'
    ? Math.min((Number(r.good_qty) || 0) + (Number(r.swapped_from_shelf_qty) || 0), Number(r.qty) || 0)
    : Number(r.qty) || 0;
  const whole = rows.filter((r) => !r.parent_product_id).reduce((s, r) => s + piece(r), 0);
  const parts = rows.filter((r) => r.parent_product_id);
  if (parts.length === 0) return whole;
  if (mode === 'all') return whole + Math.max(...parts.map((r) => Math.ceil(piece(r) / qtyPerBundle(recipe, r.product_id))));
  const present = new Set(parts.map((r) => r.product_id));
  if (recipe.length === 0 || recipe.some((c) => !present.has(c.productId))) return whole;
  return whole + Math.min(...recipe.map((c) => Math.floor(
    parts.filter((r) => r.product_id === c.productId).reduce((s, r) => s + piece(r), 0) / c.qtyPerBundle
  )));
}

/** Case rows grouped by order line, with the bundle each split group came from. */
export function groupByOrderLine<T extends CaseRow>(rows: T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of rows) {
    if (!r.order_item_id) continue;
    out.set(r.order_item_id, [...(out.get(r.order_item_id) || []), r]);
  }
  return out;
}

/** "Takip / lid of Product" or "Part (from Bundle)": how a case row reads in notes and pop-ups. */
export function pieceLabel(i: { product_name?: string | null; part_description?: string | null; parent_product_name?: string | null }): string {
  const name = i.product_name || 'item';
  if (i.part_description) return `${i.part_description} of ${name}`;
  if (i.parent_product_name) return `${name} (from ${i.parent_product_name})`;
  return name;
}
