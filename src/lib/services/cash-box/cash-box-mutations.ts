import type { SupabaseClient } from '@supabase/supabase-js';
import { staffRolesOf } from '@/lib/auth/staff-roles';
import { getExpectedCashOnHand } from './cash-box-service';

export interface CashActor {
  id: string;
  name: string;
}

const peso = (n: number) => `₱${Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const shortId = (id: string | null) => (id || '').slice(0, 7).toUpperCase();
const round2 = (n: number) => Math.round(n * 100) / 100;

async function notifyRoles(
  supabase: SupabaseClient,
  targetRoles: ('owner' | 'admin' | 'cashier')[],
  title: string,
  message: string,
  link = '/dashboard/cash-box',
) {
  const { data } = await supabase.auth.admin.listUsers({ perPage: 1000 });
  const names = Array.from(new Set(
    (data?.users || [])
      .filter((u) => {
        const roles = staffRolesOf(u);
        return targetRoles.some((r) => roles.includes(r));
      })
      .map((u) => `${u.user_metadata?.first_name || ''} ${u.user_metadata?.last_name || ''}`.trim())
      .filter(Boolean),
  ));
  if (names.length === 0) return;
  await supabase.from('notifications').insert(
    names.map((name) => ({
      sales_person_name: name,
      title,
      message: message.length > 240 ? `${message.slice(0, 237)}...` : message,
      link,
      is_read: false,
    })),
  );
}

export async function notifyCashierIntake(supabase: SupabaseClient, paymentId: string): Promise<void> {
  const { data: pay } = await supabase
    .from('payments')
    .select('id, order_id, amount, payment_method')
    .eq('id', paymentId)
    .maybeSingle();
  if (!pay || pay.payment_method !== 'Cash') return;
  await notifyRoles(
    supabase,
    ['cashier'],
    'New walk-in Cash payment to confirm',
    `Order #${shortId(pay.order_id)}: ${peso(Number(pay.amount))} logged as Cash. Confirm in Office Cash Box once received.`,
  );
}

export async function confirmWalkInCash(
  supabase: SupabaseClient,
  paymentId: string,
  actor: CashActor,
): Promise<void> {
  const { data: pay, error } = await supabase
    .from('payments')
    .select('id, order_id, amount, payment_method, cashier_status, status')
    .eq('id', paymentId)
    .single();
  if (error || !pay) throw new Error('Payment not found.');
  if (pay.payment_method !== 'Cash') throw new Error('Only Cash payments can be confirmed in the Cash Box.');
  if (pay.status === 'Rejected') throw new Error('Cannot confirm a rejected payment.');
  if (pay.cashier_status === 'held_by_cashier' || pay.cashier_status === 'remitted') return;

  const now = new Date().toISOString();
  const { error: updErr } = await supabase
    .from('payments')
    .update({
      cashier_status: 'held_by_cashier',
      cashier_confirmed_by: actor.id,
      cashier_confirmed_by_name: actor.name,
      cashier_confirmed_at: now,
    })
    .eq('id', paymentId);
  if (updErr) throw updErr;

  const { error: insErr } = await supabase.from('office_cash_ledger').insert({
    entry_date: now,
    entry_type: 'walkin_cash_in',
    direction: 'in',
    amount: round2(Number(pay.amount)),
    category: 'Walk-In Sale',
    description: `Order #${shortId(pay.order_id)} walk-in cash received`,
    payment_id: pay.id,
    order_id: pay.order_id,
    recorded_by: actor.id,
    recorded_by_name: actor.name,
    verified_by: actor.id,
    verified_by_name: actor.name,
    verified_at: now,
  });
  if (insErr && !insErr.message.includes('duplicate')) throw insErr;
}

export async function disputeWalkInCash(
  supabase: SupabaseClient,
  paymentId: string,
  reason: string,
  actor: CashActor,
): Promise<void> {
  const cleanReason = (reason || 'Cash not received').trim().slice(0, 160);
  const { data: pay, error } = await supabase
    .from('payments')
    .select('id, order_id, amount, notes')
    .eq('id', paymentId)
    .single();
  if (error || !pay) throw new Error('Payment not found.');

  const tag = `[Cash disputed by ${actor.name}: ${cleanReason}]`;
  const notes = pay.notes ? `${pay.notes.trim()} ${tag}` : tag;

  const { error: updErr } = await supabase
    .from('payments')
    .update({ cashier_status: 'disputed', notes })
    .eq('id', paymentId);
  if (updErr) throw updErr;

  await notifyRoles(
    supabase,
    ['owner', 'admin'],
    'Walk-in Cash disputed by cashier',
    `Order #${shortId(pay.order_id)} (${peso(Number(pay.amount))}): ${actor.name} marked "${cleanReason}".`,
  );
}

export async function recordCashExpense(
  supabase: SupabaseClient,
  input: { amount: number; category: string; description: string; proofUrl?: string | null },
  actor: CashActor,
): Promise<void> {
  const amount = round2(Number(input.amount));
  if (!(amount > 0)) throw new Error('Amount must be greater than 0.');
  const category = (input.category || 'Other').trim();
  const description = (input.description || '').trim();
  if (!description) throw new Error('Please enter a short description.');

  const isVale = /cash\s*advance|vale/i.test(category);
  const now = new Date().toISOString();
  const { error } = await supabase.from('office_cash_ledger').insert({
    entry_date: now,
    entry_type: 'cash_expense',
    direction: 'out',
    amount,
    category,
    description,
    proof_url: input.proofUrl || null,
    owner_expense_status: isVale ? 'cash_box_only' : 'pending',
    recorded_by: actor.id,
    recorded_by_name: actor.name,
  });
  if (error) throw error;

  await notifyRoles(
    supabase,
    ['owner', 'admin'],
    isVale ? 'Staff Cash Advance (Vale) logged' : 'Office Cash Out logged',
    isVale
      ? `${actor.name} released ${peso(amount)} (${description}) from the Cash Box for salary deduction.`
      : `${actor.name} paid ${peso(amount)} (${category}: ${description}) from the Cash Box. Review & post to Expenses.`,
  );
}

export async function reviewCashExpense(
  supabase: SupabaseClient,
  ledgerId: string,
  decision: 'post_to_expenses' | 'cash_box_only',
  owner: CashActor,
): Promise<void> {
  const { data: row, error } = await supabase
    .from('office_cash_ledger')
    .select('id, entry_date, entry_type, amount, category, description, recorded_by_name, expense_id, owner_expense_status')
    .eq('id', ledgerId)
    .single();
  if (error || !row) throw new Error('Cash expense entry not found.');
  if (row.entry_type !== 'cash_expense') throw new Error('Not a cash expense entry.');

  const now = new Date().toISOString();
  if (decision === 'cash_box_only') {
    const { error: updErr } = await supabase
      .from('office_cash_ledger')
      .update({
        owner_expense_status: 'cash_box_only',
        verified_by: owner.id,
        verified_by_name: owner.name,
        verified_at: now,
      })
      .eq('id', ledgerId);
    if (updErr) throw updErr;
    return;
  }

  let expenseId = row.expense_id as string | null;
  if (!expenseId) {
    const { data: exp, error: expErr } = await supabase
      .from('expenses')
      .insert({
        expense_date: row.entry_date,
        amount: row.amount,
        category: row.category || 'Other',
        description: `[Office Cash Box — ${row.recorded_by_name}] ${row.description || ''}`.trim(),
      })
      .select('id')
      .single();
    if (expErr) throw expErr;
    expenseId = String(exp.id);
  }

  const { error: updErr } = await supabase
    .from('office_cash_ledger')
    .update({
      expense_id: expenseId,
      owner_expense_status: 'posted',
      verified_by: owner.id,
      verified_by_name: owner.name,
      verified_at: now,
    })
    .eq('id', ledgerId);
  if (updErr) throw updErr;
}

export async function recordCashTopUp(
  supabase: SupabaseClient,
  input: { entryType: 'opening_balance' | 'cash_topup'; amount: number; description?: string },
  owner: CashActor,
): Promise<void> {
  const amount = round2(Number(input.amount));
  if (!(amount > 0)) throw new Error('Amount must be greater than 0.');
  const now = new Date().toISOString();
  const label = input.entryType === 'opening_balance' ? 'Opening Cash Float' : 'Cash Top-Up';
  const { error } = await supabase.from('office_cash_ledger').insert({
    entry_date: now,
    entry_type: input.entryType,
    direction: 'in',
    amount,
    category: label,
    description: (input.description || label).trim(),
    recorded_by: owner.id,
    recorded_by_name: owner.name,
    verified_by: owner.id,
    verified_by_name: owner.name,
    verified_at: now,
  });
  if (error) throw error;
}

export async function submitCashTurnover(
  supabase: SupabaseClient,
  input: {
    amount: number;
    destination: string;
    proofUrl?: string | null;
    notes?: string;
    coveredPaymentIds?: string[];
  },
  actor: CashActor,
): Promise<void> {
  const amount = round2(Number(input.amount));
  if (!(amount > 0)) throw new Error('Turnover amount must be greater than 0.');
  const destination = (input.destination || '').trim();
  if (!destination) throw new Error('Please choose where the cash was turned over or deposited.');

  const { error } = await supabase.from('office_cash_turnovers').insert({
    amount,
    destination,
    proof_url: input.proofUrl || null,
    notes: input.notes?.trim() || null,
    covered_payment_ids: input.coveredPaymentIds || [],
    status: 'pending_owner',
    submitted_by: actor.id,
    submitted_by_name: actor.name,
  });
  if (error) throw error;

  await notifyRoles(
    supabase,
    ['owner', 'admin'],
    'Cash Turnover awaiting confirmation',
    `${actor.name} submitted a ${peso(amount)} turnover (${destination}). Confirm receipt in Office Cash Box.`,
  );
}

export async function reviewCashTurnover(
  supabase: SupabaseClient,
  turnoverId: string,
  decision: 'confirm' | 'reject',
  rejectionReason: string | undefined,
  owner: CashActor,
): Promise<void> {
  const now = new Date().toISOString();
  if (decision === 'reject') {
    const { error } = await supabase
      .from('office_cash_turnovers')
      .update({
        status: 'rejected',
        confirmed_by: owner.id,
        confirmed_by_name: owner.name,
        confirmed_at: now,
        rejection_reason: rejectionReason?.trim() || 'Not received',
      })
      .eq('id', turnoverId)
      .eq('status', 'pending_owner');
    if (error) throw error;
    return;
  }

  const { data: claimed, error: claimErr } = await supabase
    .from('office_cash_turnovers')
    .update({
      status: 'confirmed',
      confirmed_by: owner.id,
      confirmed_by_name: owner.name,
      confirmed_at: now,
    })
    .eq('id', turnoverId)
    .eq('status', 'pending_owner')
    .select('*')
    .single();
  if (claimErr || !claimed) throw new Error('Turnover already processed or not found.');

  const amount = round2(Number(claimed.amount));
  const { error: ledErr } = await supabase.from('office_cash_ledger').insert({
    entry_date: now,
    entry_type: 'owner_turnover',
    direction: 'out',
    amount,
    category: 'Turnover / Deposit',
    description: `${claimed.destination}${claimed.notes ? ` — ${claimed.notes}` : ''}`,
    proof_url: claimed.proof_url || null,
    turnover_id: turnoverId,
    recorded_by: claimed.submitted_by,
    recorded_by_name: claimed.submitted_by_name,
    verified_by: owner.id,
    verified_by_name: owner.name,
    verified_at: now,
  });
  if (ledErr && !ledErr.message.includes('duplicate')) throw ledErr;

  // Option A: mark covered held Cash payments as Verified + remitted
  let paymentIds: string[] = Array.isArray(claimed.covered_payment_ids) ? claimed.covered_payment_ids : [];
  if (paymentIds.length === 0) {
    const { data: held } = await supabase
      .from('payments')
      .select('id, amount')
      .eq('payment_method', 'Cash')
      .eq('cashier_status', 'held_by_cashier')
      .neq('status', 'Rejected')
      .order('payment_date', { ascending: true });
    let rem = amount;
    for (const h of (held || []) as { id: string; amount: number }[]) {
      if (Number(h.amount) <= rem + 0.01) {
        paymentIds.push(h.id);
        rem = round2(rem - Number(h.amount));
      }
    }
  }

  if (paymentIds.length > 0) {
    const tag = `[Cash remitted via ${claimed.submitted_by_name} — ${claimed.destination}]`;
    const { data: payRows } = await supabase.from('payments').select('id, notes').in('id', paymentIds);
    for (const pr of (payRows || []) as { id: string; notes: string | null }[]) {
      const prev = pr.notes || '';
      const nextNotes = prev.includes(tag) ? prev : `${prev.trim()} ${tag}`.trim();
      await supabase
        .from('payments')
        .update({
          status: 'Verified',
          cashier_status: 'remitted',
          cash_turnover_id: turnoverId,
          notes: nextNotes,
        })
        .eq('id', pr.id);
    }
  }
}

export async function recordCashCount(
  supabase: SupabaseClient,
  actualBalance: number,
  notes: string | undefined,
  actor: CashActor,
): Promise<{ expected: number; actual: number; variance: number }> {
  const expected = await getExpectedCashOnHand(supabase);
  const actual = round2(Number(actualBalance));
  if (actual < 0 || !Number.isFinite(actual)) throw new Error('Invalid cash count amount.');
  const variance = round2(actual - expected);

  const { error } = await supabase.from('office_cash_counts').insert({
    expected_balance: expected,
    actual_balance: actual,
    variance,
    notes: notes?.trim() || null,
    counted_by: actor.id,
    counted_by_name: actor.name,
  });
  if (error) throw error;

  if (Math.abs(variance) >= 1) {
    const label = variance < 0 ? `Short ${peso(Math.abs(variance))}` : `Over ${peso(variance)}`;
    await notifyRoles(
      supabase,
      ['owner', 'admin'],
      `Cash Box variance (${label})`,
      `${actor.name} counted ${peso(actual)} vs expected ${peso(expected)} (${label}).`,
    );
  }
  return { expected, actual, variance };
}

export async function acknowledgeCashCount(
  supabase: SupabaseClient,
  countId: string,
  owner: CashActor,
): Promise<void> {
  const { error } = await supabase
    .from('office_cash_counts')
    .update({
      owner_acknowledged_by: owner.id,
      owner_acknowledged_by_name: owner.name,
      owner_acknowledged_at: new Date().toISOString(),
    })
    .eq('id', countId);
  if (error) throw error;
}
