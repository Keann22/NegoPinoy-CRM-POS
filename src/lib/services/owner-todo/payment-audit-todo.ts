import type { SupabaseClient } from '@supabase/supabase-js';
import type { OwnerTodoItem } from '@/types/owner-todo.types';
import { getPaymentAuditData } from '@/lib/services/payments/payment-audit-service';

/**
 * Surfaces duplicate tracking conflicts, recent (60d) SF-only/zero-payment
 * anomalies, overdue (>10d) unremitted SPX COD shipments, and walk-in / Lalamove / bus orders
 * released in the last 60 days still unpaid (a pick-up released on "rider collected COD") on Owner To-Do.
 */
export async function paymentAuditTodoRow(supabase: SupabaseClient, now: number): Promise<OwnerTodoItem | null> {
  const audit = await getPaymentAuditData(supabase);
  const cutoff60 = now - 60 * 86400000;

  const spxOverdue = audit.unremittedCod.filter((o) => o.channel === 'spx').length;
  const recentAnomalies = audit.zeroPaymentAnomalies.filter(
    (o) => new Date(o.orderDate).getTime() >= cutoff60,
  ).length;
  const dupCount = audit.duplicateTracking.length;
  const handOverUnpaid = audit.unremittedCod.filter(
    (o) => o.channel === 'walkin_bus_lalamove' && new Date(o.shippedAt).getTime() >= cutoff60,
  ).length;

  const total = spxOverdue + recentAnomalies + dupCount + handOverUnpaid;
  if (total === 0) return null;

  const parts = [
    dupCount ? `${dupCount} duplicate tracking` : '',
    recentAnomalies ? `${recentAnomalies} unlogged paid / SF-only (60d)` : '',
    spxOverdue ? `${spxOverdue} SPX shipped >10d unpaid` : '',
    handOverUnpaid ? `${handOverUnpaid} walk-in / Lalamove / bus released but unpaid (60d)` : '',
  ].filter(Boolean);

  return {
    key: 'payment_audit',
    title: 'Review payment & tracking audit',
    detail: `${parts.join(', ')}.`,
    count: total,
    amount: null,
    level: dupCount > 0 ? 'red' : 'amber',
    href: '/dashboard/accounting/unpaid-shipped',
    actionLabel: 'Open Payment Audit',
  };
}
