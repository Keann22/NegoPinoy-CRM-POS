import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  CashBoxCount,
  CashBoxLedgerEntry,
  CashBoxOverview,
  CashBoxTurnover,
  CashBoxWalkInPayment,
  CashExpenseOwnerStatus,
  CashLedgerEntryType,
  CashTurnoverStatus,
} from '@/types/cash-box.types';

const round2 = (n: number) => Math.round(n * 100) / 100;

function todayPhDate(): string {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function toPhDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Date(d.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

interface RawPay {
  id: string;
  order_id: string | null;
  amount: number | string;
  payment_date: string;
  notes: string | null;
  proof_url: string | null;
  cashier_status: string | null;
  cashier_confirmed_by_name: string | null;
  cashier_confirmed_at: string | null;
  status: string | null;
}

interface RawOrder {
  id: string;
  sales_person_name: string | null;
  customers: { full_name?: string | null } | Array<{ full_name?: string | null }> | null;
}

async function hydrateWalkInPayments(
  supabase: SupabaseClient,
  rows: RawPay[],
): Promise<CashBoxWalkInPayment[]> {
  const orderIds = Array.from(new Set(rows.map((r) => r.order_id).filter((id): id is string => Boolean(id))));
  const orderMap = new Map<string, { customerName: string; salesPersonName: string }>();

  for (let i = 0; i < orderIds.length; i += 200) {
    const { data } = await supabase
      .from('orders')
      .select('id, sales_person_name, customers(full_name)')
      .in('id', orderIds.slice(i, i + 200));
    for (const o of (data || []) as RawOrder[]) {
      const cust = Array.isArray(o.customers) ? o.customers[0] : o.customers;
      orderMap.set(o.id, {
        customerName: cust?.full_name || 'Walk-In Customer',
        salesPersonName: o.sales_person_name || 'Sales',
      });
    }
  }

  return rows.map((r) => {
    const info = r.order_id ? orderMap.get(r.order_id) : undefined;
    return {
      id: r.id,
      orderId: r.order_id,
      orderShortId: (r.order_id || '').slice(0, 7).toUpperCase(),
      customerName: info?.customerName || 'Walk-In Customer',
      salesPersonName: info?.salesPersonName || 'Sales',
      amount: round2(Number(r.amount) || 0),
      paymentDate: r.payment_date,
      notes: r.notes,
      proofUrl: r.proof_url,
      cashierStatus: (r.cashier_status as CashBoxWalkInPayment['cashierStatus']) || 'pending_cashier',
      cashierConfirmedByName: r.cashier_confirmed_by_name,
      cashierConfirmedAt: r.cashier_confirmed_at,
    };
  });
}

export async function getExpectedCashOnHand(supabase: SupabaseClient): Promise<number> {
  const { data, error } = await supabase
    .from('office_cash_ledger')
    .select('direction, amount')
    .eq('status', 'confirmed');
  if (error) throw error;
  let balance = 0;
  for (const row of (data || []) as { direction: string; amount: number | string }[]) {
    const amt = Number(row.amount) || 0;
    balance += row.direction === 'in' ? amt : -amt;
  }
  return round2(balance);
}

export async function getCashBoxOverview(supabase: SupabaseClient): Promise<CashBoxOverview> {
  const [ledgerRes, pendingPayRes, heldPayRes, turnoversRes, countsRes] = await Promise.all([
    supabase
      .from('office_cash_ledger')
      .select('*')
      .order('entry_date', { ascending: true })
      .order('created_at', { ascending: true }),
    supabase
      .from('payments')
      .select('id, order_id, amount, payment_date, notes, proof_url, cashier_status, cashier_confirmed_by_name, cashier_confirmed_at, status')
      .eq('payment_method', 'Cash')
      .neq('status', 'Rejected')
      .in('cashier_status', ['pending_cashier', 'disputed'])
      .order('payment_date', { ascending: false })
      .limit(200),
    supabase
      .from('payments')
      .select('id, order_id, amount, payment_date, notes, proof_url, cashier_status, cashier_confirmed_by_name, cashier_confirmed_at, status')
      .eq('payment_method', 'Cash')
      .neq('status', 'Rejected')
      .eq('cashier_status', 'held_by_cashier')
      .order('payment_date', { ascending: true })
      .limit(300),
    supabase
      .from('office_cash_turnovers')
      .select('*')
      .order('submitted_at', { ascending: false })
      .limit(100),
    supabase
      .from('office_cash_counts')
      .select('*')
      .order('counted_at', { ascending: false })
      .limit(50),
  ]);

  if (ledgerRes.error) throw ledgerRes.error;
  if (pendingPayRes.error) throw pendingPayRes.error;
  if (heldPayRes.error) throw heldPayRes.error;
  if (turnoversRes.error) throw turnoversRes.error;
  if (countsRes.error) throw countsRes.error;

  const today = todayPhDate();
  let running = 0;
  let todayCashIn = 0;
  let todayCashOut = 0;
  let pendingExpenseApprovalCount = 0;

  const ledgerAsc: CashBoxLedgerEntry[] = ((ledgerRes.data || []) as Record<string, unknown>[]).map((r) => {
    const amt = round2(Number(r.amount) || 0);
    const dir = r.direction === 'out' ? 'out' : 'in';
    const status = r.status === 'voided' ? 'voided' : 'confirmed';
    if (status === 'confirmed') {
      running = round2(running + (dir === 'in' ? amt : -amt));
      if (toPhDate(String(r.entry_date)) === today) {
        if (dir === 'in') todayCashIn = round2(todayCashIn + amt);
        else todayCashOut = round2(todayCashOut + amt);
      }
      if (r.entry_type === 'cash_expense' && r.owner_expense_status === 'pending') {
        pendingExpenseApprovalCount += 1;
      }
    }
    return {
      id: String(r.id),
      entryDate: String(r.entry_date),
      entryType: r.entry_type as CashLedgerEntryType,
      direction: dir,
      amount: amt,
      runningBalance: running,
      category: r.category ? String(r.category) : null,
      description: r.description ? String(r.description) : null,
      proofUrl: r.proof_url ? String(r.proof_url) : null,
      paymentId: r.payment_id ? String(r.payment_id) : null,
      orderId: r.order_id ? String(r.order_id) : null,
      turnoverId: r.turnover_id ? String(r.turnover_id) : null,
      expenseId: r.expense_id ? String(r.expense_id) : null,
      ownerExpenseStatus: (r.owner_expense_status as CashExpenseOwnerStatus | null) ?? null,
      status,
      recordedByName: String(r.recorded_by_name || 'Staff'),
      verifiedByName: r.verified_by_name ? String(r.verified_by_name) : null,
      verifiedAt: r.verified_at ? String(r.verified_at) : null,
    };
  });

  const [pendingWalkInPayments, heldPayments] = await Promise.all([
    hydrateWalkInPayments(supabase, (pendingPayRes.data || []) as RawPay[]),
    hydrateWalkInPayments(supabase, (heldPayRes.data || []) as RawPay[]),
  ]);

  const turnovers: CashBoxTurnover[] = ((turnoversRes.data || []) as Record<string, unknown>[]).map((t) => ({
    id: String(t.id),
    amount: round2(Number(t.amount) || 0),
    destination: String(t.destination || ''),
    proofUrl: t.proof_url ? String(t.proof_url) : null,
    notes: t.notes ? String(t.notes) : null,
    coveredPaymentIds: Array.isArray(t.covered_payment_ids) ? t.covered_payment_ids.map(String) : [],
    status: (t.status as CashTurnoverStatus) || 'pending_owner',
    submittedByName: String(t.submitted_by_name || 'Cashier'),
    submittedAt: String(t.submitted_at),
    confirmedByName: t.confirmed_by_name ? String(t.confirmed_by_name) : null,
    confirmedAt: t.confirmed_at ? String(t.confirmed_at) : null,
    rejectionReason: t.rejection_reason ? String(t.rejection_reason) : null,
  }));

  const counts: CashBoxCount[] = ((countsRes.data || []) as Record<string, unknown>[]).map((c) => ({
    id: String(c.id),
    countedAt: String(c.counted_at),
    expectedBalance: round2(Number(c.expected_balance) || 0),
    actualBalance: round2(Number(c.actual_balance) || 0),
    variance: round2(Number(c.variance) || 0),
    notes: c.notes ? String(c.notes) : null,
    countedByName: String(c.counted_by_name || 'Cashier'),
    ownerAcknowledgedByName: c.owner_acknowledged_by_name ? String(c.owner_acknowledged_by_name) : null,
    ownerAcknowledgedAt: c.owner_acknowledged_at ? String(c.owner_acknowledged_at) : null,
  }));

  const pendingTurnovers = turnovers.filter((t) => t.status === 'pending_owner');
  const pendingIntakeOnly = pendingWalkInPayments.filter((p) => p.cashierStatus === 'pending_cashier');

  return {
    cashOnHand: running,
    todayCashIn,
    todayCashOut,
    pendingWalkInCount: pendingIntakeOnly.length,
    pendingWalkInTotal: round2(pendingIntakeOnly.reduce((s, p) => s + p.amount, 0)),
    heldPaymentsCount: heldPayments.length,
    heldPaymentsTotal: round2(heldPayments.reduce((s, p) => s + p.amount, 0)),
    pendingTurnoverCount: pendingTurnovers.length,
    pendingTurnoverTotal: round2(pendingTurnovers.reduce((s, t) => s + t.amount, 0)),
    pendingExpenseApprovalCount,
    pendingWalkInPayments,
    heldPayments,
    ledgerEntries: ledgerAsc.reverse().slice(0, 200),
    turnovers,
    counts,
    lastCount: counts[0] ?? null,
  };
}
