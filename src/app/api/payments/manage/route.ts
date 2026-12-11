import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getTaskCaller } from '@/lib/services/staff-tasks/task-caller';
import { fetchAllProofPayments } from '@/lib/services/payments/payment-log-queries';
import { cleanNumericRef, isOwnPhoneNumberRef } from '@/lib/services/payments/payment-ref-utils';
import { statementRefHolders } from '@/lib/services/payments/statement-line-claims';
import {
  checkStatementAmountMatch,
  computeRecordedTotalForPayment,
} from '@/lib/services/payments/statement-match-guard';
import { MismatchSettleError, settleStatementMismatch } from '@/lib/services/payments/statement-mismatch-settle';
import { changePaymentMethod, FIXABLE_METHODS } from '@/lib/services/payments/payment-method-fix';
import { acceptPaymentReceiver } from '@/lib/services/payments/payment-receiver-accept';
import { applyPaymentRejectionMoney, type PaymentBefore } from '@/lib/services/payments/payment-reject-money';
import { PAYMENT_REVIEW_START_UTC } from '@/lib/services/payments/payment-review-cutoff';
import type {
  PaymentLogCounts,
  PaymentStatus,
  SettleStatementMismatchInput,
} from '@/types/payment-log.types';

function serviceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );
}

async function countByStatus(
  supabase: ReturnType<typeof serviceClient>,
  status: PaymentStatus,
): Promise<number> {
  let query = supabase
    .from('payments')
    .select('id', { count: 'exact', head: true })
    .eq('status', status)
    .or('and(proof_url.not.is.null,proof_url.neq.),payment_method.eq.Cash')
    .neq('payment_method', 'SPX COD Remittance');
  if (status === 'Pending') query = query.gte('payment_date', PAYMENT_REVIEW_START_UTC);
  const { count, error } = await query;
  if (error) throw error;
  return count || 0;
}

export async function GET(request: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller?.isManagement) {
      return NextResponse.json({ error: 'Only the owners can view payment logs.' }, { status: 403 });
    }

    const url = new URL(request.url);
    const statusParam = url.searchParams.get('status');
    const status: PaymentStatus =
      statusParam === 'Verified' || statusParam === 'Rejected' ? statusParam : 'Pending';

    const supabase = serviceClient();
    const [payments, pendingCount, verifiedCount, rejectedCount] = await Promise.all([
      fetchAllProofPayments(supabase, { status }),
      countByStatus(supabase, 'Pending'),
      countByStatus(supabase, 'Verified'),
      countByStatus(supabase, 'Rejected'),
    ]);

    const counts: PaymentLogCounts = {
      Pending: pendingCount,
      Verified: verifiedCount,
      Rejected: rejectedCount,
    };

    return NextResponse.json({ payments, counts });
  } catch (err: unknown) {
    console.error('Error loading payment logs:', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load payments' },
      { status: 500 },
    );
  }
}

type ManageBody =
  | { action: 'bulk_status'; paymentIds: string[]; status: PaymentStatus; note?: string }
  | { action: 'update_reference'; paymentId: string; referenceNumber: string | null }
  | { action: 'update_method'; paymentId: string; method: string }
  | { action: 'accept_receiver'; paymentId: string; verify?: boolean }
  | ({ action: 'settle_statement_mismatch' } & SettleStatementMismatchInput)
  | {
      action: 'confirm_statement_matches';
      matches: {
        paymentId: string;
        statementRef: string | null;
        statementDate: string;
        statementDesc: string;
        statementTime?: string | null;
        statementAmount?: number | null;
      }[];
    };

export async function POST(request: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller?.isManagement) {
      return NextResponse.json({ error: 'Only the owners can update payment logs.' }, { status: 403 });
    }

    const body = (await request.json()) as ManageBody;
    const supabase = serviceClient();

    if (body.action === 'bulk_status') {
      const ids = Array.from(new Set(body.paymentIds || [])).filter(Boolean);
      if (ids.length === 0) {
        return NextResponse.json({ error: 'No payments selected.' }, { status: 400 });
      }
      if (!['Pending', 'Verified', 'Rejected'].includes(body.status)) {
        return NextResponse.json({ error: 'Invalid payment status.' }, { status: 400 });
      }

      // Statuses before the change: rejecting / un-rejecting moves money on the order.
      const before: PaymentBefore[] = [];
      for (let i = 0; i < ids.length; i += 200) {
        const { data, error: beforeErr } = await supabase
          .from('payments')
          .select('id, order_id, amount, status, notes, payment_method, fee_type, fee_amount')
          .in('id', ids.slice(i, i + 200));
        if (beforeErr) throw beforeErr;
        before.push(...((data || []) as PaymentBefore[]));
      }

      if (body.note && body.note.trim()) {
        const tag = body.note.trim();
        for (let i = 0; i < ids.length; i += 200) {
          const chunk = ids.slice(i, i + 200);
          const { data: existing, error: readErr } = await supabase
            .from('payments')
            .select('id, notes')
            .in('id', chunk);
          if (readErr) throw readErr;

          for (const row of (existing || []) as { id: string; notes: string | null }[]) {
            const notes = row.notes || '';
            const nextNotes = notes.includes(tag) ? notes : `${notes.trim()} ${tag}`.trim();
            const { error: updErr } = await supabase
              .from('payments')
              .update({ status: body.status, notes: nextNotes })
              .eq('id', row.id);
            if (updErr) throw updErr;
          }
        }
      } else {
        for (let i = 0; i < ids.length; i += 100) {
          const chunk = ids.slice(i, i + 100);
          const { error: updErr } = await supabase
            .from('payments')
            .update({ status: body.status })
            .in('id', chunk);
          if (updErr) throw updErr;
        }
      }

      const money = await applyPaymentRejectionMoney(supabase, before, body.status, caller.name);
      return NextResponse.json({ success: true, updatedCount: ids.length, ...money });
    }

    if (body.action === 'update_reference') {
      const cleaned = body.referenceNumber ? body.referenceNumber.trim() : null;
      if (cleaned && isOwnPhoneNumberRef(cleaned)) {
        return NextResponse.json(
          { error: 'That looks like our own GCash phone number, not the payment reference number.' },
          { status: 400 },
        );
      }

      const { error } = await supabase
        .from('payments')
        .update({ reference_number: cleaned || null })
        .eq('id', body.paymentId);
      if (error) throw error;

      return NextResponse.json({ success: true, referenceNumber: cleaned || null });
    }

    if (body.action === 'update_method') {
      if (!(FIXABLE_METHODS as readonly string[]).includes(body.method)) {
        return NextResponse.json({ error: 'Pick GCash, Maya, Bank Transfer or Other.' }, { status: 400 });
      }
      const result = await changePaymentMethod(supabase, body.paymentId, body.method, caller.name);
      if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
      return NextResponse.json({ success: true, ...result });
    }

    if (body.action === 'accept_receiver') {
      const result = await acceptPaymentReceiver(supabase, body.paymentId, caller.name, Boolean(body.verify));
      if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
      return NextResponse.json({ success: true, ...result });
    }

    if (body.action === 'settle_statement_mismatch') {
      try {
        const result = await settleStatementMismatch(supabase, body, caller.name);
        return NextResponse.json({ success: true, ...result });
      } catch (err: unknown) {
        if (err instanceof MismatchSettleError) {
          return NextResponse.json({ error: err.message }, { status: 400 });
        }
        throw err;
      }
    }

    if (body.action === 'confirm_statement_matches') {
      const matches = body.matches || [];
      if (matches.length === 0) {
        return NextResponse.json({ error: 'No matches selected.' }, { status: 400 });
      }

      const ids = matches.map((m) => m.paymentId);
      const existingMap = new Map<
        string,
        {
          amount: number | string | null;
          reference_number: string | null;
          notes: string | null;
          transfer_id: string | null;
        }
      >();
      for (let i = 0; i < ids.length; i += 200) {
        const { data, error } = await supabase
          .from('payments')
          .select('id, amount, reference_number, notes, transfer_id')
          .in('id', ids.slice(i, i + 200));
        if (error) throw error;
        for (const r of (data || []) as {
          id: string;
          amount: number | string | null;
          reference_number: string | null;
          notes: string | null;
          transfer_id: string | null;
        }[]) {
          existingMap.set(r.id, r);
        }
      }

      const transferIds = Array.from(
        new Set(
          Array.from(existingMap.values())
            .map((r) => r.transfer_id)
            .filter((t): t is string => Boolean(t)),
        ),
      );
      const transferTotals = new Map<string, number>();
      for (let i = 0; i < transferIds.length; i += 200) {
        const { data, error } = await supabase
          .from('payments')
          .select('transfer_id, amount')
          .in('transfer_id', transferIds.slice(i, i + 200))
          .neq('status', 'Rejected');
        if (error) throw error;
        for (const r of (data || []) as { transfer_id: string | null; amount: number | string | null }[]) {
          if (!r.transfer_id) continue;
          transferTotals.set(
            r.transfer_id,
            (transferTotals.get(r.transfer_id) || 0) + Number(r.amount || 0),
          );
        }
      }

      // One statement line pays one payment: refuse a line another payment already holds,
      // and a second payment for the same line in this request (found 2026-12-05).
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
        if (!current) continue;
        if (donePayments.has(m.paymentId)) continue;

        const recordedTotal = computeRecordedTotalForPayment(current, transferTotals);
        const amountCheck = checkStatementAmountMatch({
          statementAmount: m.statementAmount,
          recordedTotal,
        });
        if (!amountCheck.ok) {
          skipped.push({ paymentId: m.paymentId, reason: amountCheck.reason! });
          donePayments.add(m.paymentId);
          continue;
        }

        const ref = cleanNumericRef(m.statementRef);
        const lineKey = ref || `${m.statementDate}|${m.statementTime || ''}|${m.statementAmount ?? ''}|${m.statementDesc}`;
        if (usedLines.has(lineKey)) {
          skipped.push({ paymentId: m.paymentId, reason: 'That statement line was already picked for another payment.' });
          continue;
        }
        const holder = ref ? (holders.get(ref) || []).find((h) => h.id !== m.paymentId) : undefined;
        if (holder) {
          skipped.push({
            paymentId: m.paymentId,
            reason: `Statement Ref ${ref} already belongs to #${holder.orderShortId}.`,
          });
          continue;
        }
        usedLines.add(lineKey);
        donePayments.add(m.paymentId);

        const descSnippet = m.statementDesc ? `: ${m.statementDesc.slice(0, 60).trim()}` : '';
        const refPart = m.statementRef ? `, Ref ${m.statementRef}` : '';
        const tag = `[Verified via GCash statement (${m.statementDate}${refPart}${descSnippet})]`;
        const notes = current.notes || '';
        const nextNotes = notes.includes('[Verified via GCash statement')
          ? notes
          : `${notes.trim()} ${tag}`.trim();

        const updatePayload: Record<string, unknown> = {
          status: 'Verified',
          notes: nextNotes,
        };
        if (
          (!current.reference_number || !current.reference_number.trim()) &&
          m.statementRef &&
          !isOwnPhoneNumberRef(m.statementRef)
        ) {
          updatePayload.reference_number = m.statementRef;
        }

        const { error: updErr } = await supabase
          .from('payments')
          .update(updatePayload)
          .eq('id', m.paymentId);
        if (updErr) throw updErr;
        updatedCount++;
        updatedIds.push(m.paymentId);
      }

      return NextResponse.json({ success: true, updatedCount, updatedIds, skipped });
    }

    return NextResponse.json({ error: 'Unsupported action.' }, { status: 400 });
  } catch (err: unknown) {
    console.error('Error updating payment logs:', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to update payments' },
      { status: 500 },
    );
  }
}
