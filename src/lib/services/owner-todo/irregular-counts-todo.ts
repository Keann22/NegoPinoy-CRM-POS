import type { SupabaseClient } from '@supabase/supabase-js';
import type { OwnerTodoItem } from '@/types/owner-todo.types';
import { getIrregularCountMonitorReport } from '@/lib/services/inventory/irregular-count-monitor-service';

/**
 * Surfaces rapid-fire Guardian sessions, <=48h count conflicts the shelf log
 * doesn't explain, and zeroed positive shelf stocks / extreme spikes on Owner
 * To-Do. Only flags not yet marked Reviewed or sent to Recount count, so the
 * line clears by itself once the owners handle them.
 */
export async function irregularCountsTodoRow(supabase: SupabaseClient): Promise<OwnerTodoItem | null> {
  const report = await getIrregularCountMonitorReport(supabase, 7);
  if (report.totals.totalFlags === 0) return null;

  const parts = [
    report.totals.rapidSessions
      ? `${report.totals.rapidSessions} rapid-fire Guardian session${report.totals.rapidSessions === 1 ? '' : 's'}`
      : '',
    report.totals.conflicts
      ? `${report.totals.conflicts} count conflict${report.totals.conflicts === 1 ? '' : 's'}`
      : '',
    report.totals.suspiciousSingles
      ? `${report.totals.suspiciousSingles} zeroed shelf / spike${report.totals.suspiciousSingles === 1 ? '' : 's'}`
      : '',
  ].filter(Boolean);

  return {
    key: 'irregular_counts',
    title: 'Review irregular stock counts',
    detail: `${parts.join(', ')} to review (last 7 days).`,
    count: report.totals.totalFlags,
    amount: null,
    level: report.totals.recent48hFlags > 0 || report.totals.suspiciousSingles > 0 ? 'red' : 'amber',
    href: '/dashboard/inventory/recount?tab=irregular',
    actionLabel: 'Open Monitor',
  };
}
