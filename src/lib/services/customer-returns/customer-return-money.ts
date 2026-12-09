import type { SupabaseClient } from '@supabase/supabase-js';
import type { ReplacementLineInput } from '@/types/customer-returns.types';
import {
  CR_CREDIT_METHOD,
  CR_REFUND_METHODS,
  CR_WAIVE_METHOD,
  REFUND_EXPENSE_CATEGORY,
  REFUND_STORE_CREDIT_EXPENSE_CATEGORY,
  REFUND_VOIDED_SALE_EXPENSE_CATEGORY,
} from '@/types/customer-returns.types';
import { CustomerReturnError, logEvent, notifyNames, outcomeCanRunNow, setOrderStatus, shortOrder } from './customer-return-service';
import { adjustCustomerStoreCredit } from '@/lib/services/payments/store-credit-service';

/*
 * Customer Returns phase 2: the steps that touch orders and money.
 *   replacement order -> a ₱0 order made with process_order_transaction (same
 *                        function as New Order), so stock, picker and the
 *                        Priority List treat it like any order. Per line: the
 *                        same product, a loose part from the catalog (only that
 *                        part's stock goes down), or a part-only note line
 *                        ("[PART ONLY] ...", no product, no stock taken)
 *   refund sent       -> an expenses row ('Customer Refund'; a full refund uses
 *                        its own category that P&L skips, because the sale of a
 *                        Returned order is already out of P&L)
 *   credit given      -> added to customers.store_credit (New Order offers it) +
 *                        a 'Customer Refund (store credit)' expense: P&L only, Cash Flow skips it
 *
 * Each one first "claims" the case with an update guarded on updated_at, so a
 * double tap can't make two orders or two expenses.
 */

const SHIPPING_TYPE = { us: 'free shipping', customer: 'sf only' } as const;

async function claim(supabase: SupabaseClient, r: any, patch: Record<string, unknown> = {}): Promise<string> {
  const stamp = new Date().toISOString();
  const { data, error } = await supabase
    .from('customer_returns')
    .update({ ...patch, updated_at: stamp })
    .eq('id', r.id)
    .eq('updated_at', r.updated_at)
    .select('id');
  if (error) throw error;
  if (!data || data.length === 0) throw new CustomerReturnError('Someone else just changed this case. Refresh and try again.');
  return stamp;
}

/** Makes the ₱0 replacement order and links it to the case. */
export async function createReplacementOrder(
  supabase: SupabaseClient,
  r: any,
  wanted: ReplacementLineInput[],
  actorName: string,
  note?: string
): Promise<string> {
  if (r.replacement_order_id) throw new CustomerReturnError('A replacement order was already made for this case.');
  const items: any[] = r.customer_return_items || [];
  if (r.outcome === 'replacement') {
    if (r.outcome_done_at) throw new CustomerReturnError('Already done.');
    if (!outcomeCanRunNow(r)) throw new CustomerReturnError('Wait for the item to arrive and be checked first.');
  } else if (r.outcome === 'reship') {
    // A re-ship can't send the damaged pieces; they get a replacement order of their own.
    if (!r.checked_at || !items.some((i) => i.damaged_qty > 0)) throw new CustomerReturnError('Nothing damaged to replace on this re-ship.');
  } else {
    throw new CustomerReturnError('The owners did not decide on a replacement for this case.');
  }

  const lines = await replacementLines(supabase, items, wanted);

  const { data: orig, error: oErr } = await supabase
    .from('orders')
    .select('customer_id, sales_person_id, sales_person_name, shipping_name, shipping_phone, shipping_address, delivery_instructions')
    .eq('id', r.order_id)
    .single();
  if (oErr || !orig) throw new CustomerReturnError('Original order not found.');

  await claim(supabase, r);

  const payer = r.shipping_payer as 'us' | 'customer' | null;
  const notes = [
    `Replacement for return #${r.case_no} (order #${shortOrder(r.order_id)}).`,
    payer === 'us' ? 'Shipping: FREE, we pay.' : payer === 'customer' ? 'Shipping: customer pays (SF only).' : '',
    note?.trim() || '',
  ].filter(Boolean).join(' ');

  const payload = {
    isEdit: false,
    customerId: orig.customer_id,
    orderStatus: 'Processing',
    totalAmount: 0,
    paymentType: 'Full Payment',
    shippingDetails: notes,
    installmentMonths: null,
    monthlyPayment: null,
    orderDate: new Date().toISOString(),
    subtotal: 0,
    totalDiscount: 0,
    insuranceFee: 0,
    balanceDue: 0,
    salesPersonId: orig.sales_person_id,
    salesPersonName: orig.sales_person_name,
    platformFees: 0,
    trackingNumber: null,
    amountPaid: 0,
    proofUrl: null,
    orderItems: lines.map((l) => ({
      productId: l.productId,
      productName: l.productName,
      quantity: l.qty,
      costPriceAtSale: 0,
      sellingPriceAtSale: 0,
      discount: 0,
    })),
    overpayment: 0,
  };
  const { data: newOrderId, error } = await supabase.rpc('process_order_transaction', { payload });
  if (error) throw error;
  const orderId = String(newOrderId);

  // Same address as the original; the shipping dialog starts from this payer.
  await supabase.from('orders').update({
    shipping_name: orig.shipping_name,
    shipping_phone: orig.shipping_phone,
    shipping_address: orig.shipping_address,
    delivery_instructions: orig.delivery_instructions,
    shipping_payment_type: payer ? SHIPPING_TYPE[payer] : null,
  }).eq('id', orderId);
  await supabase.from('order_items').update({
    price_type: 'custom',
    price_override_reason: `Replacement for return #${r.case_no}`,
    price_override_by: actorName,
  }).eq('order_id', orderId);
  await supabase.from('order_logs').insert({ order_id: orderId, status: 'Processing', user_name: actorName });

  const now = new Date().toISOString();
  await supabase.from('customer_returns').update({
    replacement_order_id: orderId,
    ...(r.outcome === 'replacement'
      ? { outcome_done_at: now, outcome_done_by_name: actorName, outcome_done_note: `Replacement order #${shortOrder(orderId)}` }
      : {}),
    updated_at: now,
  }).eq('id', r.id);

  const pieces = lines.map((l) => `${l.qty}× ${l.productName}`).join(', ');
  await logEvent(supabase, r.id, 'replacement_order', actorName, `#${shortOrder(orderId)}: ${pieces}`);
  const agent = orig.sales_person_name;
  if (agent && agent.trim().toLowerCase() !== actorName.trim().toLowerCase()) {
    await notifyNames(supabase, [agent], `Return #${r.case_no}: replacement order made`,
      `Order #${shortOrder(orderId)} (₱0) for ${pieces}. It goes to the picker like any order.`);
  }
  return orderId;
}

/** What each replacement line sends: the same product, a loose catalog part, or a part-only note (no stock). */
async function replacementLines(supabase: SupabaseClient, items: any[], wanted: ReplacementLineInput[]) {
  const out: { productId: string | null; productName: string; qty: number }[] = [];
  for (const w of wanted || []) {
    const item = items.find((i) => i.id === w.id);
    const qty = Math.round(Number(w.qty) || 0);
    if (!item || !(qty > 0)) continue;
    if (qty > item.qty) throw new CustomerReturnError(`${item.product_name}: at most ${item.qty}.`);
    const mode = w.mode || 'same';
    if (mode === 'note_only') {
      const part = (w.partDescription || item.part_description || '').trim().slice(0, 80);
      if (!part) throw new CustomerReturnError(`${item.product_name}: say which part to send.`);
      out.push({ productId: null, productName: `[PART ONLY] ${part} — ${item.product_name}`, qty });
    } else if (mode === 'catalog_part') {
      if (!w.replacementProductId) throw new CustomerReturnError(`${item.product_name}: pick the part to send.`);
      const { data: p } = await supabase.from('products').select('id, name, assembly_recipe').eq('id', w.replacementProductId).maybeSingle();
      if (!p || String(p.name || '').startsWith('[DELETED]')) throw new CustomerReturnError('That part was not found.');
      if (Array.isArray(p.assembly_recipe) && p.assembly_recipe.length > 0) throw new CustomerReturnError(`${p.name} is a bundle: pick the loose part.`);
      out.push({ productId: p.id, productName: p.name, qty });
    } else {
      if (!item.product_id) continue;
      out.push({ productId: item.product_id, productName: item.product_name, qty });
    }
  }
  if (out.length === 0) throw new CustomerReturnError('Enter how many pieces to send.');
  return out;
}

/** Owners: the refund was paid. Logged as an expense so Cash Flow and P&L see it. */
export async function recordRefund(
  supabase: SupabaseClient,
  r: any,
  input: { amount: number; method: string; reference?: string; note?: string },
  actorName: string
) {
  if (!['full_refund', 'partial_refund'].includes(r.outcome)) throw new CustomerReturnError('The owners did not decide on a refund for this case.');
  if (r.outcome_done_at) throw new CustomerReturnError('Already done.');
  if (!outcomeCanRunNow(r)) throw new CustomerReturnError('Wait for the item to arrive and be checked first.');
  const amount = Math.round((Number(input.amount) || 0) * 100) / 100;
  if (!(amount > 0)) throw new CustomerReturnError('Enter the amount refunded.');
  if (input.method === CR_WAIVE_METHOD) return waiveBalance(supabase, r, amount, input.note, actorName);
  if (input.method === CR_CREDIT_METHOD) {
    if (r.outcome !== 'partial_refund') throw new CustomerReturnError('For a full refund as store credit, decide "Store credit" instead.');
    return addReturnCredit(supabase, r, amount, input.note, actorName, { refund_method: CR_CREDIT_METHOD });
  }
  if (!(CR_REFUND_METHODS as readonly string[]).includes(input.method)) throw new CustomerReturnError('Pick how it was paid.');

  const now = new Date().toISOString();
  const reference = input.reference?.trim() || null;
  await claim(supabase, r, {
    outcome_done_at: now, outcome_done_by_name: actorName, outcome_done_note: input.note?.trim() || null,
    refund_method: input.method, refund_reference: reference, amount,
  });

  const customer = r.orders?.customers?.full_name || 'Customer';
  const { data: expense, error } = await supabase.from('expenses').insert({
    expense_date: now,
    category: r.outcome === 'full_refund' ? REFUND_VOIDED_SALE_EXPENSE_CATEGORY : REFUND_EXPENSE_CATEGORY,
    amount,
    description: `Return #${r.case_no} · order #${shortOrder(r.order_id)} · ${customer} · ${input.method}${reference ? ` ref ${reference}` : ''}`,
  }).select('id').single();
  if (error) {
    // Undo the claim so it can be tried again.
    await supabase.from('customer_returns').update({ outcome_done_at: null, outcome_done_by_name: null, updated_at: new Date().toISOString() }).eq('id', r.id);
    throw error;
  }
  await supabase.from('customer_returns').update({ refund_expense_id: expense.id }).eq('id', r.id);
  if (r.outcome === 'full_refund' && r.orders?.status !== 'Returned') await setOrderStatus(supabase, r.order_id, 'Returned', actorName);
  await logEvent(supabase, r.id, 'refund_sent', actorName,
    [`₱${amount.toLocaleString('en-PH')} by ${input.method}`, reference ? `ref ${reference}` : '', input.note?.trim()].filter(Boolean).join(' · '));
}

/**
 * Owners: the customer keeps the damaged item and stops paying the rest (owner,
 * 2026-11-05: #D4CEF54, an installment whose last ₱973 was forgiven). No money
 * moves, so no expense: the amount comes off the order as a discount (net sales
 * drop) and the balance goes down, so it leaves collections and receivables.
 */
async function waiveBalance(supabase: SupabaseClient, r: any, amount: number, note: string | undefined, actorName: string) {
  if (r.outcome !== 'partial_refund') throw new CustomerReturnError('Waiving the balance is for "Partial refund / discount (customer keeps it)".');
  const { data: order, error: oErr } = await supabase.from('orders')
    .select('id, total_amount, total_discount, balance_due, payment_method').eq('id', r.order_id).single();
  if (oErr || !order) throw new CustomerReturnError('Order not found.');
  const owed = Math.round((Number(order.balance_due) || 0) * 100) / 100;
  if (!(owed > 0)) throw new CustomerReturnError("The customer doesn't owe anything on this order. Record money sent back instead.");
  if (amount > owed) throw new CustomerReturnError(`The customer only owes ₱${owed.toLocaleString('en-PH')}. Waive at most that.`);

  const now = new Date().toISOString();
  await claim(supabase, r, {
    outcome_done_at: now, outcome_done_by_name: actorName, outcome_done_note: note?.trim() || null,
    refund_method: CR_WAIVE_METHOD, refund_reference: null, amount,
  });
  const newBalance = Math.round((owed - amount) * 100) / 100;
  const { error } = await supabase.from('orders').update({
    total_discount: Math.round(((Number(order.total_discount) || 0) + amount) * 100) / 100,
    total_amount: Math.round(((Number(order.total_amount) || 0) - amount) * 100) / 100,
    balance_due: newBalance,
    ...(newBalance <= 0 ? { next_due_date: null } : {}),
  }).eq('id', order.id);
  if (error) {
    await supabase.from('customer_returns').update({ outcome_done_at: null, outcome_done_by_name: null, refund_method: null, updated_at: new Date().toISOString() }).eq('id', r.id);
    throw error;
  }
  await supabase.from('order_logs').insert({
    order_id: order.id, status: 'Balance waived', user_name: actorName,
    snapshot_data: { amount, returnNo: r.case_no, note: note?.trim() || null },
  });
  await logEvent(supabase, r.id, 'refund_sent', actorName,
    [`₱${amount.toLocaleString('en-PH')} waived (taken off what the customer still owes)`, note?.trim()].filter(Boolean).join(' · '));
}

/** Owners: store credit for the customer, used on their next order. */
export async function giveStoreCredit(
  supabase: SupabaseClient,
  r: any,
  input: { amount: number; note?: string },
  actorName: string
) {
  if (r.outcome !== 'store_credit') throw new CustomerReturnError('The owners did not decide on store credit for this case.');
  if (r.outcome_done_at) throw new CustomerReturnError('Already done.');
  if (!outcomeCanRunNow(r)) throw new CustomerReturnError('Wait for the item to arrive and be checked first.');
  const amount = Math.round((Number(input.amount) || 0) * 100) / 100;
  if (!(amount > 0)) throw new CustomerReturnError('Enter the credit amount.');
  await addReturnCredit(supabase, r, amount, input.note, actorName, {});
}

/**
 * Store credit from a return case (a "Store credit" decision, or a partial refund
 * given as credit): added to customers.store_credit, used on the next order.
 * Also one 'Customer Refund (store credit)' expense, so P&L shows what it cost
 * (Cash Flow skips that category: no cash went out).
 */
async function addReturnCredit(
  supabase: SupabaseClient, r: any, amount: number, note: string | undefined, actorName: string,
  extra: Record<string, unknown>
) {
  const { data: order } = await supabase.from('orders').select('customer_id').eq('id', r.order_id).single();
  if (!order?.customer_id) throw new CustomerReturnError('This order has no customer to give credit to.');

  const now = new Date().toISOString();
  await claim(supabase, r, {
    outcome_done_at: now, outcome_done_by_name: actorName, outcome_done_note: note?.trim() || null,
    credit_given: amount, amount, ...extra,
  });
  const undo = () => supabase.from('customer_returns').update({
    outcome_done_at: null, outcome_done_by_name: null, credit_given: 0, refund_method: null, updated_at: new Date().toISOString(),
  }).eq('id', r.id);

  try {
    await adjustCustomerStoreCredit(supabase, {
      customerId: order.customer_id,
      delta: amount,
      reason: 'return_refund',
      orderId: r.order_id,
      createdByName: actorName,
    });
  } catch (error) {
    await undo();
    throw error;
  }

  const customer = r.orders?.customers?.full_name || 'Customer';
  const { data: expense, error: exErr } = await supabase.from('expenses').insert({
    expense_date: now,
    category: REFUND_STORE_CREDIT_EXPENSE_CATEGORY,
    amount,
    description: `Return #${r.case_no} · order #${shortOrder(r.order_id)} · ${customer} · store credit (no cash out)`,
  }).select('id').single();
  if (exErr) {
    await adjustCustomerStoreCredit(supabase, {
      customerId: order.customer_id,
      delta: -amount,
      reason: 'return_refund_rollback',
      orderId: r.order_id,
      createdByName: actorName,
    }).catch(() => {});
    await undo();
    throw exErr;
  }
  await supabase.from('customer_returns').update({ refund_expense_id: expense.id }).eq('id', r.id);
  await logEvent(supabase, r.id, 'credit_given', actorName, [`₱${amount.toLocaleString('en-PH')} store credit`, note?.trim()].filter(Boolean).join(' · '));
}
