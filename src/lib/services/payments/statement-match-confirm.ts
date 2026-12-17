import type { SupabaseClient } from '@supabase/supabase-js';
import { cleanNumericRef, isOwnPhoneNumberRef } from './payment-ref-utils';
import { statementRefHolders } from './statement-line-claims';
import {
  checkStatementAmountMatch,
  computeRecordedTotalForPayment,
} from './statement-match-guard';

export interface ConfirmStatementMatchInput {
  paymentId: string;
  statementRef: string | null;
  statementDate: string;
  statementDesc: string;
  statementTime?: string | null;
  statementAmount?: number | null;
}

interface LegRow {
  id: string;
  order_id: string | null;
  amount: number | string | null;
  status: string | null;
  reference_number: string | null;
  notes: string | null;
  transfer_id: string | null;
}

async function cancelledOrderIds(supabase: SupabaseClient, orderIds: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  const unique = Array.from(new Set(orderIds));
  for (let i = 0; i < unique.length; i += 200) {
    const { data, error } = await supabase
      .from('orders')
      .select('id, status')
      .in('id', unique.slice(i, i + 200));
    if (error) throw error;
    for (const o of (data || []) as { id: string; status: string | null }[]) {
      if (o.status === 'Cancelled') out.add(o.id);
    }
  }
  return out;
}

/**
 * Confirms manually reviewed statement matches. When a payment belongs to a multi-order
 * `transfer_id`, all live pending legs of that transfer are verified together.
 */
export async function confirmStatementMatches(
  supabase: SupabaseClient,
  matches: ConfirmStatementMatchInput[],
): Promise<{
  updatedCount: number;
  updatedIds: string[];
  skipped: { paymentId: string; reason: string }[];
}> {
  const ids = matches.map((m) => m.paymentId);
  const existingMap = new Map<string, LegRow>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await supabase
      .from('payments')
      .select('id, order_id, amount, status, reference_number, notes, transfer_id')
      .in('id', ids.slice(i, i + 200));
    if (error) throw error;
    for (const r of (data || []) as LegRow[]) existingMap.set(r.id, r);
  }

  const transferIds = Array.from(
    new Set(
      Array.from(existingMap.values())
        .map((r) => r.transfer_id)
        .filter((t): t is string => Boolean(t)),
    ),
  );
  const rawLegs: LegRow[] = [];
  for (let i = 0; i < transferIds.length; i += 200) {
    const { data, error } = await supabase
      .from('payments')
      .select('id, order_id, amount, status, reference_number, notes, transfer_id')
      .in('transfer_id', transferIds.slice(i, i + 200))
      .neq('status', 'Rejected');
    if (error) throw error;
    rawLegs.push(...((data || []) as LegRow[]));
  }

  const cancelled = await cancelledOrderIds(
    supabase,
    rawLegs.map((r) => r.order_id).filter((o): o is string => Boolean(o)),
  );
  const transferLegsMap = new Map<string, LegRow[]>();
  const transferTotals = new Map<string, number>();
  for (const r of rawLegs) {
    if (!r.transfer_id) continue;
    if (r.order_id && cancelled.has(r.order_id)) continue;
    const list = transferLegsMap.get(r.transfer_id) || [];
    list.push(r);
    transferLegsMap.set(r.transfer_id, list);
    transferTotals.set(
      r.transfer_id,
      (transferTotals.get(r.transfer_id) || 0) + Number(r.amount || 0),
    );
  }

  const holders = await statementRefHolders(
    supabase,
    matches.map((m) => cleanNumericRef(m.statementRef)).filter((r): r is string => Boolean(r)),
  );
  const usedLines = new Set<string>();
  const donePayments = new Set<string>();
  const skipped: { paymentId: string; reason: string }[] = [];
  const updatedIds: string[] = [];
  let updatedCount = 0;

  for (const m of matches) {
    const current = existingMap.get(m.paymentId);
    if (!current || donePayments.has(m.paymentId)) continue;

    const liveLegs = current.transfer_id
      ? transferLegsMap.get(current.transfer_id) || [current]
      : [current];
    const ownIds = new Set(liveLegs.map((l) => l.id));

    const recordedTotal = computeRecordedTotalForPayment(current, transferTotals);
    const amountCheck = checkStatementAmountMatch({
      statementAmount: m.statementAmount,
      recordedTotal,
    });
    if (!amountCheck.ok) {
      skipped.push({ paymentId: m.paymentId, reason: amountCheck.reason! });
      for (const id of ownIds) donePayments.add(id);
      continue;
    }

    const ref = cleanNumericRef(m.statementRef);
    const lineKey = ref || `${m.statementDate}|${m.statementTime || ''}|${m.statementAmount ?? ''}|${m.statementDesc}`;
    if (usedLines.has(lineKey)) {
      skipped.push({ paymentId: m.paymentId, reason: 'That statement line was already picked for another payment.' });
      continue;
    }
    const holder = ref ? (holders.get(ref) || []).find((h) => !ownIds.has(h.id)) : undefined;
    if (holder) {
      skipped.push({
        paymentId: m.paymentId,
        reason: `Statement Ref ${ref} already belongs to #${holder.orderShortId}.`,
      });
      continue;
    }
    usedLines.add(lineKey);
    for (const id of ownIds) donePayments.add(id);

    const descSnippet = m.statementDesc ? `: ${m.statementDesc.slice(0, 60).trim()}` : '';
    const refPart = m.statementRef ? `, Ref ${m.statementRef}` : '';
    const tag = `[Verified via GCash statement (${m.statementDate}${refPart}${descSnippet})]`;

    const legsToUpdate = current.transfer_id
      ? liveLegs.filter((l) => l.status !== 'Verified')
      : [current];

    for (const leg of legsToUpdate) {
      const notes = leg.notes || '';
      const nextNotes = notes.includes('[Verified via GCash statement')
        ? notes
        : `${notes.trim()} ${tag}`.trim();

      const updatePayload: Record<string, unknown> = {
        status: 'Verified',
        notes: nextNotes,
      };
      if (
        (!leg.reference_number || !leg.reference_number.trim()) &&
        m.statementRef &&
        !isOwnPhoneNumberRef(m.statementRef)
      ) {
        updatePayload.reference_number = m.statementRef;
      }

      const { error: updErr } = await supabase
        .from('payments')
        .update(updatePayload)
        .eq('id', leg.id);
      if (updErr) throw updErr;
      updatedCount++;
      updatedIds.push(leg.id);
    }
  }

  return { updatedCount, updatedIds, skipped };
}
