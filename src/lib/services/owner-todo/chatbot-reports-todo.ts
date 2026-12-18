import type { SupabaseClient } from '@supabase/supabase-js';
import type { OwnerTodoItem } from '@/types/owner-todo.types';
import type { ChatbotReportCategory } from '@/types/chatbot-reports.types';
import { categoryLabel, summarizeReportCategories } from '@/lib/chatbot/chatbot-report-rules';

/**
 * Surfaces open Sales/Owner chatbot issue reports on Owner To-Do.
 * Clears automatically once marked Fixed or Dismissed in Simulator > Bot Reports.
 */
export async function chatbotReportsTodoRow(supabase: SupabaseClient): Promise<OwnerTodoItem | null> {
  const { data, error } = await supabase
    .from('chatbot_issue_reports')
    .select('id, category')
    .in('status', ['open', 'in_progress']);
  if (error) throw error;

  const rows = (data || []) as Array<{ id: string; category: ChatbotReportCategory }>;
  if (rows.length === 0) return null;

  const top = summarizeReportCategories(rows)
    .slice(0, 2)
    .map((c) => `${c.count} ${categoryLabel(c.category).toLowerCase()}`)
    .join(', ');
  const hasUrgentFact = rows.some((r) => r.category === 'wrong_price' || r.category === 'wrong_policy');

  return {
    key: 'chatbot_reports',
    title: 'Review chatbot reports',
    detail: `${rows.length} open report${rows.length === 1 ? '' : 's'} from staff${top ? ` (${top})` : ''}.`,
    count: rows.length,
    amount: null,
    level: hasUrgentFact || rows.length >= 3 ? 'amber' : 'plain',
    href: '/dashboard/simulator?tab=reports',
    actionLabel: 'Open Reports',
  };
}
