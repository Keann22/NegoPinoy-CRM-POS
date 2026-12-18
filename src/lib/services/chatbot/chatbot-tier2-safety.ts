import type { SupabaseClient } from '@supabase/supabase-js';
import { sendTelegramMessage } from '@/lib/services/inventory/inventory-guardian-telegram-service';
import { isRealAgentReply } from '@/lib/services/messenger-ai/escalation-card-state';
import { people } from '@/lib/services/staff-tasks/task-people';
import type { PendingHandoff } from '@/types';
import {
  isSensitiveCardType,
  isSensitiveEscalationCardReasoning,
  SENSITIVE_CARD_TYPES,
} from './chatbot-handback';
import {
  PENDING_HANDOFF_TTL_MS,
  prunePendingHandoff,
  shouldClearPendingHandoff,
} from './chatbot-pending-handoff';

export const ESCALATION_FANOUT_MINUTES = 30;
export const STUCK_HARD_CARD_HOURS = 4;
export const HARD_CARD_MAX_AGE_HOURS = 72;
export const FANOUT_NOTE_TAG = '[Escalated to all sales: no reply in 30m]';
export const OWNER_ALERT_NOTE_TAG = '[Owner alerted: unanswered hard case]';

const CRM_BASE_URL =
  (process.env.NEXT_PUBLIC_APP_URL || '').trim().replace(/\/+$/, '') || 'https://nego-pinoy-crm-pos.vercel.app';

/** Pure rule: fan out an assigned `chatbot_escalation` card to all Sales after 30 min with no human reply. */
export function shouldFanOutEscalationCard(params: {
  createdAt: string;
  assigneeIds: string[];
  hasRealHumanReplyAfter: boolean;
  isOwnerOnlyAssignee: boolean;
  aiReasoning: string | null;
  staffNote: string | null;
  nowMs?: number;
}): boolean {
  if (params.assigneeIds.length === 0) return false;
  if (params.isOwnerOnlyAssignee) return false;
  if (params.aiReasoning?.includes('[Owner Test]')) return false;
  if (params.staffNote?.includes(FANOUT_NOTE_TAG)) return false;
  if (params.hasRealHumanReplyAfter) return false;
  const createdMs = Date.parse(params.createdAt);
  if (!Number.isFinite(createdMs)) return false;
  return (params.nowMs ?? Date.now()) - createdMs >= ESCALATION_FANOUT_MINUTES * 60_000;
}

/** Pure rule: alert owners when a sensitive/hard card sits unanswered for 4h–72h. */
export function shouldAlertOwnerForStuckHardCard(params: {
  actionType: string;
  aiReasoning: string | null;
  createdAt: string;
  hasRealHumanReplyAfter: boolean;
  staffNote: string | null;
  nowMs?: number;
}): boolean {
  const isSensitive =
    isSensitiveCardType(params.actionType) ||
    (params.actionType === 'chatbot_escalation' && isSensitiveEscalationCardReasoning(params.aiReasoning));
  if (!isSensitive) return false;
  if (params.hasRealHumanReplyAfter) return false;
  if (params.staffNote?.includes(OWNER_ALERT_NOTE_TAG)) return false;
  const createdMs = Date.parse(params.createdAt);
  if (!Number.isFinite(createdMs)) return false;
  const ageMs = (params.nowMs ?? Date.now()) - createdMs;
  return ageMs >= STUCK_HARD_CARD_HOURS * 3_600_000 && ageMs <= HARD_CARD_MAX_AGE_HOURS * 3_600_000;
}

/** Combines an unanswered sales question/reason with an existing Copilot card summary into 1 line (<= 160 chars). */
export function buildMergedCardSummary(
  originalSummary: string,
  pendingQuestions: string[],
  escalationReason: string | null
): string {
  const base = originalSummary.trim();
  if (/^Needs reply:/i.test(base)) return base.slice(0, 160);
  const q = (pendingQuestions[0] || escalationReason || 'Sales follow-up').trim().replace(/\s+/g, ' ');
  if (!base) return `Needs reply: ${q}`.slice(0, 160);
  return `Needs reply: ${q.slice(0, 60)} · ${base}`.slice(0, 160);
}

function escapeHtml(raw: string): string {
  return raw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function appendStaffNoteTag(prevNote: string | null, tag: string): string {
  return [prevNote?.trim(), tag].filter(Boolean).join(' ').slice(0, 500);
}

/**
 * Periodic Tier-2 safety sweep (piggybacked on 5-min handover watch scan):
 * 1) Fans out unanswered `chatbot_escalation` cards to all Sales after 30 min.
 * 2) Alerts owners via bell notification (+ optional Telegram) on 4h+ unanswered sensitive/hard cards.
 */
export async function runTier2SafetySweep(
  supabase: SupabaseClient
): Promise<{ fannedOut: number; ownerAlerted: number }> {
  const nowMs = Date.now();
  const sinceIso = new Date(nowMs - HARD_CARD_MAX_AGE_HOURS * 3_600_000).toISOString();
  const targetTypes = ['chatbot_escalation', ...SENSITIVE_CARD_TYPES];

  const { data: rows, error } = await supabase
    .from('messenger_ai_actions')
    .select('id, psid, customer_name, action_type, created_at, assignee_ids, assignee_name, ai_reasoning, summary_taglish, staff_note')
    .eq('status', 'pending_confirm')
    .in('action_type', targetTypes)
    .gte('created_at', sinceIso)
    .order('created_at', { ascending: true })
    .limit(100);

  if (error || !rows || rows.length === 0) {
    return { fannedOut: 0, ownerAlerted: 0 };
  }

  const psids = Array.from(new Set(rows.map((r) => String(r.psid || '')).filter(Boolean)));
  const earliestIso = String(rows[0].created_at);

  const [{ data: logRows }, staffPeople, { data: settingsRow }] = await Promise.all([
    psids.length
      ? supabase
          .from('conversation_logs')
          .select('customer_psid, message_text, metadata, created_at')
          .in('customer_psid', psids)
          .eq('sender_type', 'agent')
          .gt('created_at', earliestIso)
          .order('created_at', { ascending: false })
          .limit(500)
      : Promise.resolve({ data: [] }),
    people(supabase).catch(() => []),
    supabase.from('chatbot_settings').select('escalation_telegram_enabled').eq('id', 1).maybeSingle(),
  ]);

  const latestReplyMsByPsid = new Map<string, number>();
  for (const log of logRows ?? []) {
    if (!isRealAgentReply(log)) continue;
    const p = String(log.customer_psid || '');
    const ms = Date.parse(String(log.created_at || ''));
    if (!p || !Number.isFinite(ms)) continue;
    const prev = latestReplyMsByPsid.get(p) ?? 0;
    if (ms > prev) latestReplyMsByPsid.set(p, ms);
  }

  const ownerPersons = staffPeople.filter((p) =>
    p.roles.some((r) => r.toLowerCase() === 'owner' || r.toLowerCase() === 'admin')
  );
  const ownerIdSet = new Set(ownerPersons.flatMap((p) => p.ids));
  const ownerDisplayNames = Array.from(
    new Set(
      staffPeople
        .filter((p) => p.roles.some((r) => r.toLowerCase() === 'owner'))
        .map((p) => p.name)
        .filter(Boolean)
    )
  );
  const telegramEnabled = Boolean(settingsRow?.escalation_telegram_enabled);

  let fannedOut = 0;
  let ownerAlerted = 0;

  for (const r of rows) {
    const id = String(r.id);
    const psid = String(r.psid || '');
    const actionType = String(r.action_type || '');
    const createdAt = String(r.created_at || '');
    const createdMs = Date.parse(createdAt);
    const hasHumanAfter = (latestReplyMsByPsid.get(psid) ?? 0) > createdMs;
    const assigneeIds = Array.isArray(r.assignee_ids) ? r.assignee_ids.map(String).filter(Boolean) : [];
    const aiReasoning = r.ai_reasoning ? String(r.ai_reasoning) : null;
    let staffNote = r.staff_note ? String(r.staff_note) : null;

    const isOwnerOnly = assigneeIds.length > 0 && assigneeIds.every((aid) => ownerIdSet.has(aid));
    if (
      actionType === 'chatbot_escalation' &&
      shouldFanOutEscalationCard({
        createdAt,
        assigneeIds,
        hasRealHumanReplyAfter: hasHumanAfter,
        isOwnerOnlyAssignee: isOwnerOnly,
        aiReasoning,
        staffNote,
        nowMs,
      })
    ) {
      const prevName = r.assignee_name ? String(r.assignee_name) : '';
      const nextNote = appendStaffNoteTag(staffNote, FANOUT_NOTE_TAG);
      const { error: upErr } = await supabase
        .from('messenger_ai_actions')
        .update({
          assignee_ids: [],
          assignee_name: prevName ? `${prevName} → All Sales`.slice(0, 120) : 'All Sales',
          staff_note: nextNote,
        })
        .eq('id', id);
      if (!upErr) {
        staffNote = nextNote;
        fannedOut++;
      }
    }

    if (
      shouldAlertOwnerForStuckHardCard({
        actionType,
        aiReasoning,
        createdAt,
        hasRealHumanReplyAfter: hasHumanAfter,
        staffNote,
        nowMs,
      })
    ) {
      const custLabel = r.customer_name ? String(r.customer_name) : `Chat ${psid.slice(-4)}`;
      const summary = r.summary_taglish ? String(r.summary_taglish) : actionType;
      const msg = `${custLabel}: ${summary} — unanswered for 4h+.`.slice(0, 240);

      if (ownerDisplayNames.length > 0) {
        await supabase
          .from('notifications')
          .insert(
            ownerDisplayNames.map((name) => ({
              sales_person_name: name,
              title: 'Unanswered urgent chat (4h+)',
              message: msg,
              link: '/dashboard/approval-queue',
              is_read: false,
            }))
          )
          .then(undefined, () => undefined);
      }

      if (telegramEnabled) {
        const tgMsg = [
          `🚨 <b>Unanswered Urgent Chat (4h+)</b>`,
          `<b>Customer:</b> ${escapeHtml(custLabel)}`,
          `<b>Card:</b> ${escapeHtml(summary)}`,
          `👉 <a href="${CRM_BASE_URL}/dashboard/approval-queue">Open AI Checks</a>`,
        ].join('\n');
        await sendTelegramMessage(tgMsg).catch(() => undefined);
      }

      const nextNote = appendStaffNoteTag(staffNote, OWNER_ALERT_NOTE_TAG);
      await supabase.from('messenger_ai_actions').update({ staff_note: nextNote }).eq('id', id);
      ownerAlerted++;
    }
  }

  return { fannedOut, ownerAlerted };
}

/**
 * Merges an unanswered sales question/reason directly onto an existing staged Copilot card
 * so Sales sees 1 combined card instead of a separate `chatbot_escalation` card.
 */
export async function attachEscalationNoteToCopilotCard(
  supabase: SupabaseClient,
  params: { actionId: string; escalationReason: string; pendingQuestions: string[] }
): Promise<boolean> {
  const { data: row, error } = await supabase
    .from('messenger_ai_actions')
    .select('id, summary_taglish, ai_reasoning')
    .eq('id', params.actionId)
    .maybeSingle();
  if (error || !row?.id) return false;

  const prevSummary = row.summary_taglish ? String(row.summary_taglish) : '';
  const prevReasoning = row.ai_reasoning ? String(row.ai_reasoning) : '';
  const nextSummary = buildMergedCardSummary(prevSummary, params.pendingQuestions, params.escalationReason);
  const noteTag = `[Also needs sales reply: ${params.escalationReason.trim()}]`;
  const nextReasoning = prevReasoning.includes('[Also needs sales reply:')
    ? prevReasoning
    : [prevReasoning, noteTag].filter(Boolean).join(' ').slice(0, 500);

  const { error: upErr } = await supabase
    .from('messenger_ai_actions')
    .update({ summary_taglish: nextSummary, ai_reasoning: nextReasoning })
    .eq('id', params.actionId);
  return !upErr;
}

/**
 * Prunes `pending_handoff_json` for the burst worker, extending the TTL to 72h
 * while an open `chatbot_escalation` card still exists in `messenger_ai_actions`.
 */
export async function prunePendingForOpenCard(
  supabase: SupabaseClient,
  psid: string,
  rawPending: PendingHandoff | null,
  latestHumanReplyAt: string | null
): Promise<{ activePending: PendingHandoff | null; pendingCleared: boolean }> {
  const hasAged = Boolean(
    rawPending?.items.some((it) => Date.now() - Date.parse(it.passedAt) >= PENDING_HANDOFF_TTL_MS)
  );
  let hasOpenCard = false;
  if (hasAged) {
    const { data } = await supabase
      .from('messenger_ai_actions')
      .select('id, staff_note')
      .eq('psid', psid)
      .eq('status', 'pending_confirm')
      .or('action_type.eq.chatbot_escalation,ai_reasoning.ilike.%[Also needs sales reply:%')
      .limit(10);
    hasOpenCard = (data ?? []).some((r) => !String(r.staff_note || '').includes('[Merged reply handled]'));
  }
  return {
    activePending: prunePendingHandoff(rawPending, { latestAgentReplyAt: latestHumanReplyAt, hasOpenCard }),
    pendingCleared: shouldClearPendingHandoff(rawPending, { latestAgentReplyAt: latestHumanReplyAt, hasOpenCard }),
  };
}
