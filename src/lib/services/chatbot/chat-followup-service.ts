import type { SupabaseClient } from '@supabase/supabase-js';
import type { ChatFollowup, ChatFollowupAnswer, ChatFollowupReason, ChatFollowupStage } from '@/types/chat-followups.types';
import { closeStaleFollowups, runFollowupScan } from './chat-followup-scan';

/** Follow-up pop-up for sales (owner, 2026-12-01): list what's due, and record the answer. */

export interface FollowupCaller {
  id: string;
  name: string;
  isSales: boolean;
}

/** Due follow-ups for this person: their own chats (Meta assigned them) + unassigned ones. */
export async function listDueFollowups(supabase: SupabaseClient, caller: FollowupCaller): Promise<ChatFollowup[]> {
  await closeStaleFollowups(supabase);
  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from('chat_followups')
    .select('id, customer_psid, customer_name, stage, customer_last_at, window_closes_at, due_at, meta_agent_name, assigned_user_ids, reason, customer_said, draft')
    .eq('status', 'open')
    .lte('due_at', nowIso)
    .gt('window_closes_at', nowIso)
    .order('window_closes_at', { ascending: true })
    .limit(30);
  if (error) throw error;
  return (data ?? [])
    .filter((r) => {
      const ids = (r.assigned_user_ids as string[] | null) ?? [];
      return ids.includes(caller.id) || (ids.length === 0 && caller.isSales);
    })
    .map((r) => ({
      id: String(r.id),
      customerPsid: String(r.customer_psid),
      customerName: r.customer_name ? String(r.customer_name) : null,
      stage: Number(r.stage) as ChatFollowupStage,
      customerLastAt: String(r.customer_last_at),
      windowClosesAt: String(r.window_closes_at),
      dueAt: String(r.due_at),
      metaAgentName: r.meta_agent_name ? String(r.meta_agent_name) : null,
      assignedToMe: ((r.assigned_user_ids as string[] | null) ?? []).includes(caller.id),
      reason: String(r.reason) as ChatFollowupReason,
      customerSaid: String(r.customer_said || ''),
      draft: String(r.draft || ''),
    }));
}

/** Sent / Not needed / Customer ordered. Not needed or ordered also stops the next-day nudge. */
export async function answerFollowup(
  supabase: SupabaseClient,
  caller: FollowupCaller,
  id: string,
  answer: ChatFollowupAnswer
): Promise<void> {
  const { data, error } = await supabase
    .from('chat_followups')
    .update({ status: answer, answered_by: caller.id, answered_by_name: caller.name, answered_at: new Date().toISOString() })
    .eq('id', id)
    .eq('status', 'open')
    .select('id');
  if (error) throw error;
  if (!data?.length) throw new Error('This follow-up was already answered or closed.');
}

const FOLLOWUP_SCAN_INTERVAL_MS = 5 * 60_000;

/** At most one follow-up scan every 5 minutes, however many dashboards are open. */
export async function runThrottledFollowupScan(supabase: SupabaseClient) {
  const now = new Date();
  const cutoff = new Date(now.getTime() - FOLLOWUP_SCAN_INTERVAL_MS).toISOString();
  const { data, error } = await supabase
    .from('chatbot_settings')
    .update({ last_followup_scan_at: now.toISOString() })
    .eq('id', 1)
    .or(`last_followup_scan_at.is.null,last_followup_scan_at.lt."${cutoff}"`)
    .select('id');
  if (error || !(data || []).length) return { ran: false as const };
  return { ran: true as const, ...(await runFollowupScan(supabase, { maxDrafts: 5, timeBudgetMs: 30_000 })) };
}
