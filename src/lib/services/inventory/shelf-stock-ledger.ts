import { SupabaseClient } from '@supabase/supabase-js';
import { getUnpickedQtyForProduct, shelfNumberOf } from './shelf-stock-service';

/*
 * STORED SHELF STOCK (planned, step 1 of the rollout — not used by any screen yet)
 * See architecture.md → "Planned: Stored Shelf Stock and Physical Stock" and
 * docs/BUSINESS_WORKFLOW.md → "Planned: unallocated stock is kept and counted".
 *
 * products.shelf_stock is unallocated stock kept as a number:
 *   + when goods are received or a return arrives back
 *   − only when a picker picks the item (taps Found)
 *   + when picked pieces go back on the shelf (picked order cancelled, picked line removed)
 *   = a shelf count sets it
 * Orders, edits and cancellations of UNPICKED items never change it.
 *
 * Every change goes through the database functions in
 * scripts/migrations/2026-10-30_shelf_stock.sql, which log one
 * shelf_stock_movements row each. Pass a sourceRef that is unique per real-world
 * event (e.g. `pick:<order_item_id>:<log id>`) so a double-tap or retry is applied once.
 * Server only: the functions need the service role.
 */

export type ShelfStockEvent =
  | 'receive'
  | 'return'
  | 'pick'
  | 'put_back'
  | 'correction'
  | 'borrow'
  | 'other';

export interface ShelfStockChange {
  productId: string;
  qty: number; // + adds to the shelf, − takes off
  event: ShelfStockEvent;
  sourceRef?: string;
  orderId?: string;
  orderItemId?: string;
  reason?: string;
  actorName?: string;
}

/** Adds or takes off pieces. Returns the new shelf stock. */
export async function changeShelfStock(supabase: SupabaseClient, c: ShelfStockChange): Promise<number | null> {
  if (!c.qty) return null;
  const { data, error } = await supabase.rpc('change_shelf_stock', {
    p_product_id: c.productId,
    p_qty: Math.round(c.qty),
    p_event: c.event,
    p_source_ref: c.sourceRef ?? null,
    p_order_id: c.orderId ?? null,
    p_order_item_id: c.orderItemId ?? null,
    p_reason: c.reason ?? null,
    p_actor: c.actorName ?? null,
  });
  if (error) throw error;
  return data as number | null;
}

/** Sets shelf stock to a count. Returns the change applied. */
export async function setShelfStock(
  supabase: SupabaseClient,
  productId: string,
  count: number,
  opts: { sourceRef?: string; reason?: string; actorName?: string } = {}
): Promise<number> {
  const { data, error } = await supabase.rpc('set_shelf_stock', {
    p_product_id: productId,
    p_count: Math.round(count),
    p_event: 'count',
    p_source_ref: opts.sourceRef ?? null,
    p_reason: opts.reason ?? null,
    p_actor: opts.actorName ?? null,
  });
  if (error) throw error;
  return Number(data) || 0;
}

/**
 * Records the starting shelf_stock as a logged 'start' movement for newly created
 * products/variations that have no stored shelf_stock yet (shelf_stock IS NULL).
 * Bundles hold no stock and are skipped.
 */
export async function startShelfStockForNewProducts(
  supabase: SupabaseClient,
  productIds: string[],
  opts: { actorName?: string; reason?: string } = {}
): Promise<number> {
  const uniqueIds = Array.from(new Set(productIds.filter((id) => typeof id === 'string' && id.trim().length > 0)));
  if (uniqueIds.length === 0) return 0;

  const { data: products, error } = await supabase
    .from('products')
    .select('id, stock_level, shelf_stock, assembly_recipe')
    .in('id', uniqueIds)
    .is('shelf_stock', null);

  if (error) throw error;

  let started = 0;
  for (const p of products || []) {
    if (Array.isArray(p.assembly_recipe) && p.assembly_recipe.length > 0) continue;
    const unpicked = await getUnpickedQtyForProduct(supabase, p.id);
    const startValue = shelfNumberOf(p, unpicked.qty);

    const { error: rpcErr } = await supabase.rpc('set_shelf_stock', {
      p_product_id: p.id,
      p_count: Math.round(startValue),
      p_event: 'start',
      p_source_ref: `start:${p.id}`,
      p_reason: opts.reason ?? 'Initial shelf stock for new product',
      p_actor: opts.actorName ?? null,
    });
    if (rpcErr) throw rpcErr;
    started += 1;
  }

  return started;
}
