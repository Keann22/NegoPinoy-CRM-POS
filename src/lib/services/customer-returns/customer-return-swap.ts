import type { SupabaseClient } from '@supabase/supabase-js';
import type { BundleComponentOption } from '@/types/customer-returns.types';
import { CustomerReturnError, logEvent, shortOrder } from './customer-return-service';
import { loadBundleRecipes, pieceLabel, unswappedDamaged } from './customer-return-parts';

/*
 * Part-only returns: the writes (see customer-return-parts.ts).
 *   split a bundle row -> one case row per part (same order line, parent = the bundle)
 *   swap from shelf    -> a fresh part leaves the shelf for the re-ship parcel:
 *                         increment_stock(-qty) + movement 'return' (the database
 *                         mirrors it to shelf_stock), swapped_from_shelf_qty + qty
 */

/** Claims the case (guarded on updated_at), so a double tap applies once. */
async function claimCase(supabase: SupabaseClient, r: any) {
  const { data, error } = await supabase.from('customer_returns')
    .update({ updated_at: new Date().toISOString() })
    .eq('id', r.id).eq('updated_at', r.updated_at).select('id, updated_at');
  if (error) throw error;
  if (!data || data.length === 0) throw new CustomerReturnError('Someone else just changed this case. Refresh and try again.');
  r.updated_at = data[0].updated_at;
}

/**
 * Replaces one bundle row with a row per part (qty = bundle qty × parts per bundle).
 * Only before the pieces are checked. Returns the new rows.
 */
export async function expandBundleReturnItem(
  supabase: SupabaseClient, returnId: string, item: any, components: BundleComponentOption[]
): Promise<any[]> {
  if (item.parent_product_id) throw new CustomerReturnError(`${item.product_name}: already split into parts.`);
  if (components.length === 0) throw new CustomerReturnError(`${item.product_name} is not a bundle.`);
  const { data: rows, error } = await supabase.from('customer_return_items').insert(components.map((c) => ({
    return_id: returnId,
    order_item_id: item.order_item_id,
    product_id: c.productId,
    product_name: c.productName,
    qty: item.qty * c.qtyPerBundle,
    parent_product_id: item.product_id,
    parent_product_name: item.product_name,
  }))).select('*');
  if (error) throw error;
  const { error: dErr } = await supabase.from('customer_return_items').delete().eq('id', item.id);
  if (dErr) {
    await supabase.from('customer_return_items').delete().in('id', (rows || []).map((x: any) => x.id));
    throw dErr;
  }
  return rows || [];
}

/** Splits the bundle rows named in `itemIds` (the parts come from each bundle's recipe). */
export async function expandBundles(supabase: SupabaseClient, r: any, itemIds: string[]): Promise<any[]> {
  const items: any[] = r.customer_return_items || [];
  const targets = items.filter((i) => itemIds.includes(i.id));
  if (targets.length !== itemIds.length) throw new CustomerReturnError('An item to split is not on this case anymore. Refresh and try again.');
  const recipes = await loadBundleRecipes(supabase, targets.map((i) => i.product_id));
  let next = items.filter((i) => !itemIds.includes(i.id));
  for (const t of targets) {
    next = next.concat(await expandBundleReturnItem(supabase, r.id, t, recipes.get(t.product_id) || []));
  }
  return next;
}

export interface SwapInput {
  itemId: string;
  qty: number;
  /** Single SKU: the loose part's product (null = a spare part not in stock; omitted = the same product). */
  replacementProductId?: string | null;
  note?: string;
}

/**
 * Re-ship with a damaged part: a fresh one from the shelf goes in the parcel
 * (owner decision D2). The broken piece stays on the case for the owners
 * (throw away / 2nd-hand). Needs the pieces checked and the parcel not sent yet.
 */
export async function swapDamagedPartFromShelf(supabase: SupabaseClient, r: any, input: SwapInput, actorName: string) {
  if (r.outcome !== 'reship') throw new CustomerReturnError('Swapping a part from the shelf is for re-shipped orders.');
  if (!r.checked_at) throw new CustomerReturnError('Check the pieces first.');
  if (r.outcome_done_at || r.replacement_order_id) throw new CustomerReturnError('This parcel was already sent out again.');
  const item = (r.customer_return_items || []).find((i: any) => i.id === input.itemId);
  if (!item || !(item.damaged_qty > 0)) throw new CustomerReturnError('No damaged pieces on that line.');
  const left = unswappedDamaged(item);
  const qty = Math.round(Number(input.qty) || 0);
  if (!(qty > 0) || qty > left) throw new CustomerReturnError(left > 0 ? `Swap 1 to ${left}.` : 'Every damaged piece here was already swapped.');

  // Bundle part: always that part. Single SKU: the loose part chosen, a spare (null), or the same product.
  let product: { id: string; name: string } | null = null;
  const wanted = item.parent_product_id ? item.product_id : input.replacementProductId === undefined ? item.product_id : input.replacementProductId;
  if (wanted) {
    const { data: p } = await supabase.from('products').select('id, name, assembly_recipe').eq('id', wanted).maybeSingle();
    if (!p || String(p.name || '').startsWith('[DELETED]')) throw new CustomerReturnError('That product was not found.');
    if (Array.isArray(p.assembly_recipe) && p.assembly_recipe.length > 0) throw new CustomerReturnError('Pick the loose part, not a bundle.');
    product = { id: p.id, name: p.name };
  }

  await claimCase(supabase, r);
  const before = Number(item.swapped_from_shelf_qty) || 0;
  const { data: updated, error: uErr } = await supabase.from('customer_return_items')
    .update({ swapped_from_shelf_qty: before + qty })
    .eq('id', item.id).eq('swapped_from_shelf_qty', before).select('id');
  if (uErr) throw uErr;
  if (!updated || updated.length === 0) throw new CustomerReturnError('Someone else just swapped this part. Refresh and try again.');

  if (product) {
    const { error } = await supabase.rpc('increment_stock', { p_product_id: product.id, qty: -qty });
    if (error) {
      await supabase.from('customer_return_items').update({ swapped_from_shelf_qty: before }).eq('id', item.id);
      throw error;
    }
    const { error: mErr } = await supabase.from('inventory_movements').insert({
      product_id: product.id,
      quantity_change: -qty,
      movement_type: 'return',
      timestamp: new Date().toISOString(),
      reason: `Customer return #${r.case_no}: fresh part swapped into the re-ship parcel (order #${shortOrder(r.order_id)})`,
      performed_by_name: actorName,
    });
    if (mErr) console.error('swap movement insert failed:', mErr.message);
  }
  const what = product ? `${qty}× ${product.name} from the shelf` : `${qty}× spare part (not from stock)`;
  await logEvent(supabase, r.id, 'swapped_from_shelf', actorName,
    [`${what} for ${pieceLabel(item)}`, input.note?.trim()].filter(Boolean).join(' · '));
}
