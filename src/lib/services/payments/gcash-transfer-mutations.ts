import { randomUUID } from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { paymentEffect, round2 } from './order-payment-rules';
import { adjustCustomerStoreCredit } from './store-credit-service';
import { paidChange } from './payment-reject-money';
import { TransferError } from './gcash-transfer-service';
import type { TransferShare } from '@/types/gcash-transfer.types';

const CLOSED_STATUSES = ['Cancelled', 'Returned'];
const ORDER_COLS = 'id, customer_id, status, total_amount, amount_paid, balance_due, payment_method';
const shortId = (id: string) => id.slice(0, 7).toUpperCase();
const peso = (n: number) => `₱${n.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

interface OrderRow {
  id: string;
  customer_id: string | null;
  status: string;
  total_amount: number | string | null;
  amount_paid: number | string | null;
  balance_due: number | string | null;
  payment_method: string | null;
}

export interface AppendTransferShareInput {
  existingPaymentId: string;
  existingTransferId?: string | null;
  targetOrderId: string;
  amount: number;
  transferAmount: number;
  paymentDate?: string;
  paymentMethod?: string;
  referenceNumber?: string | null;
  proofUrl?: string | null;
  notes?: string;
  actorName: string;
}

export async function appendTransferShare(
  supabase: SupabaseClient,
  input: AppendTransferShareInput
): Promise<{ transferId: string; paymentId: string; fullyPaidOrderIds: string[]; storeCredit: number }> {
  const shareAmt = round2(Number(input.amount));
  const transferAmount = round2(Number(input.transferAmount));
  if (!(shareAmt > 0)) throw new TransferError('Amount must be greater than ₱0.');

  const { data: seedPay, error: seedErr } = await supabase
    .from('payments')
    .select('id, order_id, amount, transfer_id, transfer_amount, ocr_amount, payment_method, payment_date, reference_number, proof_url, status')
    .eq('id', input.existingPaymentId)
    .single();
  if (seedErr || !seedPay) throw new TransferError('Existing payment not found.', 404);
  if (seedPay.status === 'Rejected') throw new TransferError('Cannot add a share to a rejected payment.', 400);

  const transferId = (input.existingTransferId || seedPay.transfer_id || randomUUID()) as string;
  const existingRowsQuery = seedPay.transfer_id
    ? supabase.from('payments').select('id, order_id, amount, status').eq('transfer_id', seedPay.transfer_id).neq('status', 'Rejected')
    : Promise.resolve({ data: [seedPay], error: null });
  const { data: existingRows, error: exErr } = await existingRowsQuery;
  if (exErr) throw exErr;
  const activeExisting = (existingRows ?? []) as Array<{ id: string; order_id: string; amount: number | string }>;
  if (activeExisting.some((r) => r.order_id === input.targetOrderId)) {
    throw new TransferError(`#${shortId(input.targetOrderId)} already has a share of this payment.`);
  }

  const existingTotal = round2(activeExisting.reduce((s, r) => s + Number(r.amount || 0), 0));
  if (existingTotal + shareAmt > transferAmount + 0.01) {
    throw new TransferError(`Adding ${peso(shareAmt)} exceeds the ${peso(transferAmount)} transfer.`);
  }

  const { data: ordRows, error: ordErr } = await supabase
    .from('orders')
    .select(ORDER_COLS)
    .in('id', [seedPay.order_id, input.targetOrderId]);
  if (ordErr) throw ordErr;
  const byId = new Map(((ordRows ?? []) as OrderRow[]).map((o) => [o.id, o]));
  const origOrder = byId.get(String(seedPay.order_id));
  const targetOrder = byId.get(input.targetOrderId);
  if (!origOrder || !targetOrder) throw new TransferError('Order not found.', 404);
  if (!origOrder.customer_id || origOrder.customer_id !== targetOrder.customer_id) {
    throw new TransferError('One GCash can only pay orders of the same customer.');
  }
  if (CLOSED_STATUSES.includes(targetOrder.status)) {
    throw new TransferError(`#${shortId(targetOrder.id)} is ${targetOrder.status}.`);
  }

  let linkedSeedTransfer = false;
  if (!seedPay.transfer_id) {
    const { error: seedUpdErr } = await supabase
      .from('payments')
      .update({ transfer_id: transferId, transfer_amount: transferAmount })
      .eq('id', seedPay.id);
    if (seedUpdErr) throw seedUpdErr;
    linkedSeedTransfer = true;
  }

  const revertSeedTransfer = async () => {
    if (!linkedSeedTransfer) return;
    await supabase.from('payments').update({ transfer_id: null, transfer_amount: null }).eq('id', seedPay.id);
  };

  const method = input.paymentMethod || String(seedPay.payment_method || 'GCash');
  const note = `${(input.notes || '').trim()} [Added share of ${peso(transferAmount)} transfer]`.trim();
  const { data: inserted, error: insErr } = await supabase
    .from('payments')
    .insert({
      order_id: input.targetOrderId,
      payment_date: input.paymentDate || String(seedPay.payment_date || new Date().toISOString()),
      amount: shareAmt,
      payment_method: method,
      notes: note,
      proof_url: input.proofUrl || seedPay.proof_url || 'messenger-chat-no-photo',
      reference_number: input.referenceNumber || seedPay.reference_number || null,
      ocr_amount: seedPay.ocr_amount ?? null,
      transfer_id: transferId,
      transfer_amount: transferAmount,
      status: 'Pending',
    })
    .select('id')
    .single();
  if (insErr || !inserted) {
    await revertSeedTransfer();
    throw insErr || new TransferError('Failed to insert share.');
  }

  const effect = paymentEffect(targetOrder, shareAmt, method);
  const { error: updErr } = await supabase
    .from('orders')
    .update({ amount_paid: effect.newAmountPaid, balance_due: effect.newBalanceDue, status: effect.newStatus })
    .eq('id', targetOrder.id);
  if (updErr) {
    await supabase.from('payments').delete().eq('id', inserted.id);
    await revertSeedTransfer();
    throw updErr;
  }

  if (effect.overpayment > 0.009 && targetOrder.customer_id) {
    await adjustCustomerStoreCredit(supabase, {
      customerId: targetOrder.customer_id,
      delta: effect.overpayment,
      reason: 'overpayment',
      orderId: targetOrder.id,
      paymentId: String(inserted.id),
      createdByName: input.actorName,
    });
  }

  await supabase.from('order_logs').insert({
    order_id: targetOrder.id,
    status: 'Payment Logged',
    user_name: input.actorName,
    snapshot_data: { amount: shareAmt, method, transferId, via: 'append_share' },
  });

  return {
    transferId,
    paymentId: String(inserted.id),
    fullyPaidOrderIds: effect.newBalanceDue <= 0.009 ? [targetOrder.id] : [],
    storeCredit: round2(effect.overpayment),
  };
}

export interface ConvertPaymentToTransferInput {
  existingPaymentId: string;
  transferAmount: number;
  shares: TransferShare[];
  referenceNumber?: string | null;
  proofUrl?: string | null;
  notes?: string;
  isManagement: boolean;
  actorName: string;
}

export async function convertPaymentToTransfer(
  supabase: SupabaseClient,
  input: ConvertPaymentToTransferInput
): Promise<{ transferId: string; paymentIds: string[]; fullyPaidOrderIds: string[] }> {
  const transferAmount = round2(Number(input.transferAmount));
  const shares = input.shares.map((s) => ({ orderId: String(s.orderId), amount: round2(Number(s.amount)) }));
  if (!(transferAmount > 0)) throw new TransferError('Enter the GCash amount.');
  if (shares.length < 2) throw new TransferError('Pick at least two orders to split this payment.');
  if (new Set(shares.map((s) => s.orderId)).size !== shares.length) throw new TransferError('An order is listed twice.');
  if (shares.some((s) => !(s.amount > 0))) throw new TransferError('Every picked order needs an amount above ₱0.');
  const sharesTotal = round2(shares.reduce((s, x) => s + x.amount, 0));
  if (sharesTotal > transferAmount + 0.01) {
    throw new TransferError(`Shares add up to ${peso(sharesTotal)}, more than ${peso(transferAmount)}.`);
  }
  if (sharesTotal < transferAmount - 0.01) {
    throw new TransferError(`Shares add up to ${peso(sharesTotal)}, less than ${peso(transferAmount)}. Allocate the full transfer across the orders.`);
  }

  const { data: existingPay, error: payErr } = await supabase
    .from('payments')
    .select('id, order_id, amount, payment_date, payment_method, notes, proof_url, reference_number, ocr_amount, status, transfer_id, transfer_amount')
    .eq('id', input.existingPaymentId)
    .single();
  if (payErr || !existingPay) throw new TransferError('Existing payment not found.', 404);
  if (existingPay.status === 'Rejected') throw new TransferError('Cannot split a rejected payment.', 400);
  if (existingPay.status === 'Verified' && !input.isManagement) {
    throw new TransferError('Only owners can split a Verified payment.', 403);
  }
  if (existingPay.transfer_id) {
    const { data: siblings, error: sibErr } = await supabase
      .from('payments')
      .select('id')
      .eq('transfer_id', existingPay.transfer_id)
      .neq('status', 'Rejected');
    if (sibErr) throw sibErr;
    if ((siblings ?? []).length > 1) {
      throw new TransferError('This payment is already split across multiple orders.', 400);
    }
  }
  const existingOrderId = String(existingPay.order_id);
  const existingShare = shares.find((s) => s.orderId === existingOrderId);
  if (!existingShare) {
    throw new TransferError(`Original order #${shortId(existingOrderId)} must be included in the split.`);
  }

  const { data: ordRows, error: ordErr } = await supabase
    .from('orders')
    .select(ORDER_COLS)
    .in('id', shares.map((s) => s.orderId));
  if (ordErr) throw ordErr;
  const orders = new Map(((ordRows ?? []) as OrderRow[]).map((o) => [o.id, o]));
  if (orders.size !== shares.length) throw new TransferError('One of the orders was not found.', 404);

  const customerId = orders.get(existingOrderId)!.customer_id;
  if (!customerId || [...orders.values()].some((o) => o.customer_id !== customerId)) {
    throw new TransferError('One GCash can only pay orders of the same customer.');
  }
  for (const s of shares) {
    const o = orders.get(s.orderId)!;
    if (CLOSED_STATUSES.includes(o.status)) throw new TransferError(`#${shortId(o.id)} is ${o.status}.`);
  }

  const origOrder = orders.get(existingOrderId)!;
  const oldAmount = round2(Number(existingPay.amount || 0));
  const delta = round2(existingShare.amount - oldAmount);
  const madeCredit = !/\[Tip \/ keep the change/i.test(String(existingPay.notes || ''));
  const change = paidChange(origOrder, delta, madeCredit);

  const transferId = (existingPay.transfer_id || randomUUID()) as string;
  const summary = shares.map((s) => `#${shortId(s.orderId)} ${peso(s.amount)}`).join(', ');
  const splitTag = `[Split ${peso(transferAmount)}: ${summary}]`;
  const otherShares = shares.filter((s) => s.orderId !== existingOrderId);
  const method = String(existingPay.payment_method || 'GCash');

  let origOrderUpdated = false;
  let origCreditDelta = 0;
  let existingPayUpdated = false;
  let insertedRows: Array<{ id: string; order_id: string }> = [];
  const updatedOtherOrders: OrderRow[] = [];
  const otherCreditDeltas: Array<{ orderId: string; paymentId: string | null; delta: number }> = [];

  const rollback = async () => {
    for (const c of otherCreditDeltas.reverse()) {
      await adjustCustomerStoreCredit(supabase, {
        customerId,
        delta: -c.delta,
        reason: 'payment_split_adjusted',
        orderId: c.orderId,
        paymentId: c.paymentId,
        createdByName: input.actorName,
      }).catch(() => undefined);
    }
    for (const o of updatedOtherOrders.reverse()) {
      await supabase
        .from('orders')
        .update({ amount_paid: o.amount_paid, balance_due: o.balance_due, status: o.status })
        .eq('id', o.id);
    }
    if (insertedRows.length > 0) {
      await supabase.from('payments').delete().in('id', insertedRows.map((r) => r.id));
    }
    if (existingPayUpdated) {
      await supabase
        .from('payments')
        .update({
          amount: existingPay.amount,
          transfer_id: existingPay.transfer_id ?? null,
          transfer_amount: existingPay.transfer_amount ?? null,
          reference_number: existingPay.reference_number ?? null,
          notes: existingPay.notes ?? null,
        })
        .eq('id', existingPay.id);
    }
    if (origCreditDelta !== 0 && customerId) {
      await adjustCustomerStoreCredit(supabase, {
        customerId,
        delta: -origCreditDelta,
        reason: 'payment_split_adjusted',
        orderId: existingOrderId,
        paymentId: String(existingPay.id),
        createdByName: input.actorName,
      }).catch(() => undefined);
    }
    if (origOrderUpdated) {
      await supabase
        .from('orders')
        .update({ amount_paid: origOrder.amount_paid, balance_due: origOrder.balance_due })
        .eq('id', existingOrderId);
    }
  };

  const fullyPaidOrderIds: string[] = [];
  const pendingLogs: Array<{ order_id: string; status: string; user_name: string; snapshot_data: Record<string, unknown> }> = [];

  try {
    const { error: origOrdErr } = await supabase
      .from('orders')
      .update({ amount_paid: change.newPaid, balance_due: change.newBalance })
      .eq('id', existingOrderId);
    if (origOrdErr) throw origOrdErr;
    origOrderUpdated = true;

    if (change.creditChange !== 0 && customerId) {
      // Atomic; a take-back larger than the balance only takes what is there (never below 0).
      await adjustCustomerStoreCredit(supabase, {
        customerId,
        delta: change.creditChange,
        reason: 'payment_split_adjusted',
        orderId: existingOrderId,
        paymentId: String(existingPay.id),
        createdByName: input.actorName,
      });
      origCreditDelta = change.creditChange;
    }

    const { error: payUpdErr } = await supabase
      .from('payments')
      .update({
        amount: existingShare.amount,
        transfer_id: transferId,
        transfer_amount: transferAmount,
        reference_number: input.referenceNumber || existingPay.reference_number || null,
        notes: `${String(existingPay.notes || '').trim()} ${splitTag}`.trim(),
      })
      .eq('id', existingPay.id);
    if (payUpdErr) throw payUpdErr;
    existingPayUpdated = true;

    const newRows = otherShares.map((s) => ({
      order_id: s.orderId,
      payment_date: String(existingPay.payment_date || new Date().toISOString()),
      amount: s.amount,
      payment_method: method,
      notes: `${(input.notes || '').trim()} ${splitTag}`.trim(),
      proof_url: input.proofUrl || existingPay.proof_url || 'messenger-chat-no-photo',
      reference_number: input.referenceNumber || existingPay.reference_number || null,
      ocr_amount: existingPay.ocr_amount ?? null,
      transfer_id: transferId,
      transfer_amount: transferAmount,
      status: String(existingPay.status || 'Pending'),
    }));

    const { data: inserted, error: insErr } = await supabase.from('payments').insert(newRows).select('id, order_id');
    if (insErr) throw insErr;
    insertedRows = (inserted ?? []) as Array<{ id: string; order_id: string }>;

    const insertedByOrder = new Map(insertedRows.map((r) => [String(r.order_id), String(r.id)]));
    if (change.newBalance <= 0.009) fullyPaidOrderIds.push(existingOrderId);
    pendingLogs.push({
      order_id: existingOrderId,
      status: 'Payment Split',
      user_name: input.actorName,
      snapshot_data: { oldAmount, newAmount: existingShare.amount, transferId, via: 'convert_to_transfer' },
    });

    for (const s of otherShares) {
      const o = orders.get(s.orderId)!;
      const effect = paymentEffect(o, s.amount, method);
      const { error: otherOrdErr } = await supabase
        .from('orders')
        .update({ amount_paid: effect.newAmountPaid, balance_due: effect.newBalanceDue, status: effect.newStatus })
        .eq('id', o.id);
      if (otherOrdErr) throw otherOrdErr;
      updatedOtherOrders.push(o);

      if (effect.overpayment > 0.009 && customerId) {
        const payId = insertedByOrder.get(o.id) ?? null;
        await adjustCustomerStoreCredit(supabase, {
          customerId,
          delta: effect.overpayment,
          reason: 'overpayment',
          orderId: o.id,
          paymentId: payId,
          createdByName: input.actorName,
        });
        otherCreditDeltas.push({ orderId: o.id, paymentId: payId, delta: effect.overpayment });
      }
      if (effect.newBalanceDue <= 0.009) fullyPaidOrderIds.push(o.id);
      pendingLogs.push({
        order_id: o.id,
        status: 'Payment Logged',
        user_name: input.actorName,
        snapshot_data: { amount: s.amount, method, transferId, via: 'convert_to_transfer' },
      });
    }
  } catch (err) {
    await rollback();
    throw err;
  }

  if (pendingLogs.length > 0) {
    await supabase.from('order_logs').insert(pendingLogs);
  }

  return {
    transferId,
    paymentIds: [String(existingPay.id), ...insertedRows.map((r) => String(r.id))],
    fullyPaidOrderIds,
  };
}
