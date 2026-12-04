import type { SupabaseClient } from '@supabase/supabase-js';
import type { OwnerTodoItem } from '@/types/owner-todo.types';

const peso = (n: number) => `₱${Math.round(n || 0).toLocaleString('en-PH')}`;

/**
 * Surfaces pending Office Cash Box turnovers, unposted cash-out expenses,
 * disputed walk-in cash payments, and unacknowledged drawer count variances.
 */
export async function cashBoxTodoRow(supabase: SupabaseClient): Promise<OwnerTodoItem | null> {
  const [turnoversRes, expensesRes, disputedRes, countsRes] = await Promise.all([
    supabase
      .from('office_cash_turnovers')
      .select('id, amount')
      .eq('status', 'pending_owner'),
    supabase
      .from('office_cash_ledger')
      .select('id, amount')
      .eq('entry_type', 'cash_expense')
      .eq('status', 'confirmed')
      .eq('owner_expense_status', 'pending'),
    supabase
      .from('payments')
      .select('id, amount')
      .eq('payment_method', 'Cash')
      .eq('cashier_status', 'disputed')
      .neq('status', 'Rejected'),
    supabase
      .from('office_cash_counts')
      .select('id, variance')
      .is('owner_acknowledged_at', null),
  ]);

  const turnovers = (turnoversRes.data || []) as { id: string; amount: number }[];
  const expenses = (expensesRes.data || []) as { id: string; amount: number }[];
  const disputed = (disputedRes.data || []) as { id: string; amount: number }[];
  const varianceCounts = ((countsRes.data || []) as { id: string; variance: number }[]).filter(
    (c) => Math.abs(Number(c.variance || 0)) >= 1,
  );

  const count = turnovers.length + expenses.length + disputed.length + varianceCounts.length;
  if (count === 0) return null;

  const parts = [
    turnovers.length ? `${turnovers.length} turnover (${peso(turnovers.reduce((s, r) => s + Number(r.amount), 0))})` : '',
    expenses.length ? `${expenses.length} cash expense to post` : '',
    disputed.length ? `${disputed.length} disputed cash` : '',
    varianceCounts.length ? `${varianceCounts.length} cash count variance` : '',
  ].filter(Boolean);

  const turnoverSum = turnovers.reduce((s, r) => s + Number(r.amount || 0), 0);

  return {
    key: 'cash_box',
    title: 'Review Office Cash Box',
    detail: `${parts.join(', ')}.`,
    count,
    amount: turnoverSum > 0 ? turnoverSum : null,
    level: disputed.length > 0 || varianceCounts.length > 0 ? 'red' : 'amber',
    href: '/dashboard/cash-box',
    actionLabel: 'Open Cash Box',
  };
}
