import type { SupabaseClient } from '@supabase/supabase-js';
import type { CustomerReturnAction } from '@/types/customer-returns.types';
import { CR_OUTCOME_LABELS, CR_OUTCOME_TODO, CR_SHIPPING_PAYER_LABELS } from '@/types/customer-returns.types';
import {
  computeStage,
  CustomerReturnError,
  logEvent,
  notifyNames,
  notifyOwners,
  outcomeCanRunNow,
  setOrderStatus,
  shortOrder,
} from './customer-return-service';
import { createReplacementOrder, giveStoreCredit, recordRefund } from './customer-return-money';
import { decideRts, prepareOrderForReship, waitForCustomer } from './customer-return-rts';
import { removeBoxFromOrder, resendBoxAsNewOrder } from './customer-return-split';
import { holdReturnCase, resumeHeldReturn } from './customer-return-hold';
import { loadBundleRecipes, pieceLabel, reshipDamageCleared } from './customer-return-parts';
import { expandBundles, swapDamagedPartFromShelf } from './customer-return-swap';

/*
 * Moving a customer return case along. See customer-return-service.ts for the
 * stock rules. Every update is conditional on the row's updated_at, so a
 * double-tap (or two people at once) applies once.
 */

const OWNER_ACTIONS = new Set(['decide', 'damaged_action', 'cancel_case', 'refund_sent', 'credit_given']);

async function loadCase(supabase: SupabaseClient, id: string) {
  const { data, error } = await supabase
    .from('customer_returns')
    .select('*, customer_return_items(*), orders!customer_returns_order_id_fkey(status, sales_person_name, balance_due, customers(full_name))')
    .eq('id', id)
    .single();
  if (error || !data) throw new CustomerReturnError('Return case not found.');
  return data as any;
}

async function guardedUpdate(supabase: SupabaseClient, r: any, patch: Record<string, unknown>) {
  const { data, error } = await supabase
    .from('customer_returns')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', r.id)
    .eq('updated_at', r.updated_at)
    .select('id');
  if (error) throw error;
  if (!data || data.length === 0) throw new CustomerReturnError('Someone else just changed this case. Refresh and try again.');
}

/** Puts good pieces back on the shelf (bundles go back as their parts). */
async function restockPiece(supabase: SupabaseClient, productId: string, qty: number, reason: string, actorName: string) {
  const { data: product } = await supabase.from('products').select('name, assembly_recipe').eq('id', productId).maybeSingle();
  const recipe: any[] = Array.isArray(product?.assembly_recipe) ? product!.assembly_recipe : [];
  const targets = recipe.length > 0
    ? recipe.map((c) => ({ id: c.productId || c.component_id, qty: qty * (Number(c.quantity) || 1) })).filter((t) => t.id)
    : [{ id: productId, qty }];
  for (const t of targets) {
    const { error } = await supabase.rpc('increment_stock', { p_product_id: t.id, qty: t.qty });
    if (error) throw error;
    const { error: mErr } = await supabase.from('inventory_movements').insert({
      product_id: t.id,
      quantity_change: t.qty,
      movement_type: 'return',
      timestamp: new Date().toISOString(),
      reason: recipe.length > 0 ? `${reason} (bundle: ${product?.name})` : reason,
      performed_by_name: actorName,
    });
    if (mErr) console.error('customer return movement insert failed:', mErr.message);
  }
}

/**
 * Staff tapped "Put back on shelf: done": the OK pieces are physically back, so
 * stock goes up now (owner rule 2026-11-03), not when the check is saved.
 * Only once the pieces are checked and decided, and never on a re-ship (the
 * pieces stay with the order). restocked_at is claimed first, so it runs once.
 */
async function shelveGoodPieces(supabase: SupabaseClient, id: string, actorName: string) {
  const r = await loadCase(supabase, id);
  if (!r.checked_at || !r.decided_at || r.restocked_at || r.outcome === 'reship') {
    throw new CustomerReturnError('Nothing to put back yet: the pieces need checking and a decision first.');
  }
  // One box of the order, cancelled: the box comes off the order (money and stock).
  if (r.partial && r.outcome === 'cancel_order') return removeBoxFromOrder(supabase, r, actorName);
  const items: any[] = (r.customer_return_items || []).filter((i: any) => i.good_qty > 0 && i.product_id);
  const { data: claimed } = await supabase
    .from('customer_returns')
    .update({ restocked_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', r.id)
    .is('restocked_at', null)
    .select('id');
  if (!claimed || claimed.length === 0) return;
  for (const i of items) {
    await restockPiece(supabase, i.product_id, i.good_qty,
      `Customer return #${r.case_no}: good piece back on shelf (order #${shortOrder(r.order_id)})`, actorName);
  }
  if (items.length > 0) {
    await logEvent(supabase, r.id, 'restocked', actorName,
      items.map((i) => `${i.good_qty}× ${pieceLabel(i)}`).join(', '));
  }
}

/** Closes the case when nothing is left to do. */
async function closeIfDone(supabase: SupabaseClient, id: string, actorName: string) {
  const r = await loadCase(supabase, id);
  if (r.status === 'closed') return;
  if (computeStage(r, r.customer_return_items || []) !== 'done') return;
  await supabase.from('customer_returns')
    .update({ status: 'closed', closed_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', r.id).eq('status', 'open');
  await logEvent(supabase, r.id, 'closed', actorName);
}

type CheckAction = Extract<CustomerReturnAction, { action: 'check' }>;

/**
 * Staff checked every returned piece Good or Damaged. Bundle rows can be split
 * into their parts first (only the lid damaged), single SKUs can say which part
 * is damaged, and on a re-ship a fresh part can go from the shelf into the parcel.
 */
async function checkPieces(supabase: SupabaseClient, r: any, a: CheckAction, actorName: string) {
  if (!r.ask_back) throw new CustomerReturnError('Nothing is coming back on this case.');
  if (r.checked_at) throw new CustomerReturnError('Already checked.');
  const items: any[] = r.customer_return_items || [];
  const splits = (a.splitBundles || []).filter((sb) => sb?.itemId);
  const splitIds = splits.map((sb) => sb.itemId);
  const byId = new Map((a.items || []).map((i) => [i.id, i]));
  const counts = (good: unknown, bad: unknown, qty: number, name: string) => {
    const g = Math.round(Number(good) || 0);
    const d = Math.round(Number(bad) || 0);
    if (g < 0 || d < 0 || g + d !== qty) throw new CustomerReturnError(`${name}: Good + Damaged must add up to ${qty}. Count each piece once.`);
    return { g, d };
  };
  for (const i of items) if (!splitIds.includes(i.id)) counts(byId.get(i.id)?.goodQty, byId.get(i.id)?.damagedQty, i.qty, i.product_name);
  const recipes = await loadBundleRecipes(supabase, items.filter((i) => splitIds.includes(i.id)).map((i) => i.product_id));
  for (const sb of splits) {
    const item = items.find((i) => i.id === sb.itemId);
    const recipe = item ? recipes.get(item.product_id) || [] : [];
    if (!item || item.parent_product_id || recipe.length === 0) throw new CustomerReturnError('Only an unsplit bundle can be split into parts.');
    for (const c of recipe) {
      const got = (sb.components || []).find((x) => x.productId === c.productId);
      counts(got?.goodQty, got?.damagedQty, item.qty * c.qtyPerBundle, c.productName);
    }
  }

  await guardedUpdate(supabase, r, {
    checked_at: new Date().toISOString(), checked_by_name: actorName,
    ...(r.arrived_at ? {} : { arrived_at: new Date().toISOString(), arrived_by_name: actorName }),
  });
  const rows = splits.length > 0 ? await expandBundles(supabase, r, splitIds) : items;
  const swaps: { itemId: string; qty: number; replacementProductId?: string | null }[] = [];
  const saved: { row: any; g: number; d: number }[] = [];
  for (const row of rows) {
    const sb = row.parent_product_id ? splits.find((x) => {
      const src = items.find((i) => i.id === x.itemId);
      return src?.product_id === row.parent_product_id && src?.order_item_id === row.order_item_id;
    }) : undefined;
    const comp = sb?.components.find((x) => x.productId === row.product_id);
    const c = comp || byId.get(row.id);
    const g = Math.round(Number(c?.goodQty) || 0);
    const d = Math.round(Number(c?.damagedQty) || 0);
    const part = !comp && d > 0 && !row.parent_product_id ? byId.get(row.id)?.partDescription?.trim().slice(0, 80) || null : null;
    await supabase.from('customer_return_items')
      .update({ good_qty: g, damaged_qty: d, ...(part ? { part_description: part } : {}) }).eq('id', row.id);
    saved.push({ row: { ...row, part_description: part || row.part_description }, g, d });
    const swapQty = Math.min(d, Math.round(Number(c?.swapFromShelfQty) || 0));
    if (swapQty > 0) swaps.push({ itemId: row.id, qty: swapQty, replacementProductId: comp ? undefined : byId.get(row.id)?.swapProductId });
  }
  const text = saved.map(({ row, g, d }) => `${pieceLabel(row)}: ${g} good${d ? `, ${d} damaged` : ''}`).join('; ');
  await logEvent(supabase, r.id, 'checked', actorName, [text, a.note?.trim()].filter(Boolean).join(' · '));
  const damaged = saved.filter((x) => x.d > 0);
  if (damaged.length > 0) {
    await notifyOwners(supabase, `Return #${r.case_no}: damaged pieces`,
      `#${shortOrder(r.order_id)}: ${damaged.map((x) => `${x.d}× ${pieceLabel(x.row)}`).join(', ')}. Throw away or sell as 2nd-hand?`, actorName);
  }
  // Re-ship: the fresh parts go in the parcel now (the check above is already saved).
  if (r.outcome !== 'reship' || swaps.length === 0) return;
  try {
    for (const sw of swaps) await swapDamagedPartFromShelf(supabase, await loadCase(supabase, r.id), sw, actorName);
  } catch (e) {
    throw new CustomerReturnError(`Check saved, but the shelf swap didn't go through: ${e instanceof Error ? e.message : e}. Use "Swap fresh part from shelf" on the case.`);
  }
}

export async function applyCustomerReturnAction(
  supabase: SupabaseClient,
  a: CustomerReturnAction,
  actorName: string,
  isManagement: boolean,
  isSales = false,
  isWarehouse = true
) {
  if (OWNER_ACTIONS.has(a.action) && !isManagement) throw new CustomerReturnError('Only the owners can do this.');
  const r = await loadCase(supabase, a.id);
  if (r.status === 'closed') throw new CustomerReturnError('This case is already closed.');
  const items: any[] = r.customer_return_items || [];
  const now = new Date().toISOString();

  switch (a.action) {
    case 'decide': {
      if (r.outcome_done_at || r.restocked_at || r.replacement_order_id) throw new CustomerReturnError('This case is already being carried out; the decision can no longer change.');
      if (!CR_OUTCOME_LABELS[a.outcome]) throw new CustomerReturnError('Pick what the customer gets.');
      // RTS parcels and shipped-back items come back anyway; a partial refund means the customer keeps it.
      const askBack = r.source !== 'damage_report' ? true : a.outcome === 'partial_refund' ? false : !!a.askBack;
      if (a.outcome === 'reship' && !askBack) throw new CustomerReturnError('Re-ship needs the parcel back first.');
      const amount = Math.max(0, Number(a.amount) || 0);
      if (['partial_refund', 'store_credit'].includes(a.outcome) && !(amount > 0)) throw new CustomerReturnError('Enter the amount.');
      const shippingPayer = a.outcome === 'replacement' || a.outcome === 'reship' ? a.shippingPayer || null : null;
      if (a.outcome === 'replacement' && !shippingPayer) throw new CustomerReturnError('Pick who pays shipping on the replacement.');
      await guardedUpdate(supabase, r, {
        outcome: a.outcome,
        ask_back: askBack,
        replacement_timing: askBack && a.outcome !== 'reship' && CR_OUTCOME_TODO[a.outcome] ? (a.replacementTiming || 'after_arrival') : null,
        amount,
        courier_claim: !!a.courierClaim,
        shipping_payer: shippingPayer,
        decision_note: a.note?.trim() || null,
        decided_at: now,
        decided_by_name: actorName,
      });
      if (!askBack) {
        // Not coming back: the customer keeps or throws the pieces.
        for (const i of items) {
          await supabase.from('customer_return_items')
            .update({ good_qty: 0, damaged_qty: i.qty, damaged_action: 'never_came_back' }).eq('id', i.id);
        }
      }
      // One box of the order: only that box comes off the order later (Put back on shelf), the order stays.
      if (a.outcome === 'cancel_order' && !r.partial && r.orders?.status !== 'Returned') await setOrderStatus(supabase, r.order_id, 'Returned', actorName);
      const summary = `${CR_OUTCOME_LABELS[a.outcome]}${amount ? ` ₱${amount.toLocaleString('en-PH')}` : ''}${askBack ? '' : ', not asking for it back'}${shippingPayer && a.outcome === 'replacement' ? `, ${CR_SHIPPING_PAYER_LABELS[shippingPayer].toLowerCase()}` : ''}`;
      await logEvent(supabase, r.id, 'decided', actorName, [summary, a.courierClaim ? 'claim from courier' : '', a.note?.trim()].filter(Boolean).join(' · '));
      const agent = r.orders?.sales_person_name;
      if (agent && agent.trim().toLowerCase() !== actorName.trim().toLowerCase()) {
        await notifyNames(supabase, [agent], `Return #${r.case_no}: owner decided`,
          `#${shortOrder(r.order_id)} ${r.orders?.customers?.full_name || 'Customer'}: ${summary}. Please tell the customer.`);
      }
      break;
    }
    case 'arrived': {
      if (!r.ask_back) throw new CustomerReturnError('The owners did not ask for this item back.');
      if (r.arrived_at) throw new CustomerReturnError('Already marked as arrived.');
      await guardedUpdate(supabase, r, { arrived_at: now, arrived_by_name: actorName });
      await logEvent(supabase, r.id, 'arrived', actorName);
      break;
    }
    case 'check': {
      await checkPieces(supabase, r, a, actorName);
      break;
    }
    case 'swap_from_shelf': {
      if (!isManagement && !isWarehouse) throw new CustomerReturnError('Only the warehouse and the owners can swap parts.');
      await swapDamagedPartFromShelf(supabase, r, a, actorName);
      break;
    }
    case 'damaged_action': {
      const item = items.find((i) => i.id === a.itemId);
      if (!item || !(item.damaged_qty > 0)) throw new CustomerReturnError('No damaged pieces on that line.');
      if (!['throw_away', 'second_hand'].includes(a.damagedAction)) throw new CustomerReturnError('Pick throw away or 2nd-hand.');
      await supabase.from('customer_return_items').update({ damaged_action: a.damagedAction }).eq('id', item.id);
      await guardedUpdate(supabase, r, {});
      await logEvent(supabase, r.id, a.damagedAction, actorName, `${item.damaged_qty}× ${item.product_name}`);
      break;
    }
    case 'outcome_done': {
      const todo = r.outcome ? CR_OUTCOME_TODO[r.outcome as keyof typeof CR_OUTCOME_TODO] : null;
      if (!r.decided_at || !todo) throw new CustomerReturnError('Nothing to carry out on this case.');
      // Replacements, refunds and credit have their own steps (they make an order or a money entry).
      if (r.outcome !== 'reship') throw new CustomerReturnError('Use the button for this step on the case.');
      if (r.partial) throw new CustomerReturnError('Only one box came back: use "Create re-send order" so the rest of the order stays delivered.');
      if (todo.ownerOnly && !isManagement) throw new CustomerReturnError('Only the owners can do this.');
      if (r.outcome_done_at) throw new CustomerReturnError('Already done.');
      if (!outcomeCanRunNow(r)) throw new CustomerReturnError('Wait for the item to arrive and be checked first.');
      if (!reshipDamageCleared(r, items)) {
        throw new CustomerReturnError('Some pieces are damaged: swap a fresh part from the shelf into the parcel first, or wait for the owners.');
      }
      const archivedTrackings = await prepareOrderForReship(supabase, r.order_id, actorName);
      await guardedUpdate(supabase, r, { outcome_done_at: now, outcome_done_by_name: actorName, outcome_done_note: a.note?.trim() || null });
      await logEvent(
        supabase,
        r.id,
        'outcome_done',
        actorName,
        [
          todo.label,
          archivedTrackings.length > 0 ? `cleared RTS tracking ${archivedTrackings.join(', ')}` : '',
          a.note?.trim(),
        ].filter(Boolean).join(' · ')
      );
      break;
    }
    case 'replacement_order': {
      await createReplacementOrder(supabase, r, a.items || [], actorName, a.note);
      break;
    }
    case 'refund_sent': {
      await recordRefund(supabase, r, a, actorName);
      break;
    }
    case 'credit_given': {
      await giveStoreCredit(supabase, r, a, actorName);
      break;
    }
    case 'add_photos': {
      const urls = (a.photoUrls || []).filter((u) => typeof u === 'string' && u.startsWith('http'));
      if (urls.length === 0) return;
      await guardedUpdate(supabase, r, { photo_urls: [...(r.photo_urls || []), ...urls].slice(0, 20) });
      await logEvent(supabase, r.id, 'photos', actorName, `${urls.length} photo(s)`);
      return;
    }
    case 'shelved': {
      await shelveGoodPieces(supabase, r.id, actorName);
      break;
    }
    case 'rts_decide': {
      await decideRts(supabase, r, a.choice, a.note, actorName, isManagement || isSales, a.shippingPayer);
      break;
    }
    case 'resend_box': {
      await resendBoxAsNewOrder(supabase, r, actorName);
      break;
    }
    case 'waiting_customer': {
      await waitForCustomer(supabase, r, a.note, actorName, isManagement || isSales);
      return;
    }
    case 'hold': {
      await holdReturnCase(supabase, r, a.holdUntil, a.note, actorName);
      return;
    }
    case 'resume_hold': {
      await resumeHeldReturn(supabase, r, actorName);
      break;
    }
    case 'cancel_case': {
      if (r.restocked_at || r.outcome_done_at || r.replacement_order_id) throw new CustomerReturnError('Already carried out; it can no longer be cancelled.');
      await guardedUpdate(supabase, r, { status: 'closed', closed_at: now, hold_until: null });
      await logEvent(supabase, r.id, 'cancelled', actorName, a.note?.trim());
      return;
    }
    default:
      throw new CustomerReturnError('Unknown action.');
  }

  await closeIfDone(supabase, r.id, actorName);
}
