import type { SupabaseClient } from '@supabase/supabase-js';
import { shiftMinutesBetween } from '@/lib/chatbot/handover-watch-clock';
import {
  getStaffScheduleFromSettings,
  isStaffOffAt,
  normalizeStaffNonWorkingDays,
  type StaffScheduleConfig,
} from '@/lib/chatbot/staff-schedule';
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

export const STUCK_HARD_CARD_HOURS = 4;
export const HARD_CARD_MAX_AGE_HOURS = 72;
export const HARD_CARD_SCHEDULE_MAX_AGE_HOURS = 168;
export const OWNER_ALERT_NOTE_TAG = '[Owner alerted: unanswered hard case]';

const CRM_BASE_URL =
  (process.env.NEXT_PUBLIC_APP_URL || '').trim().replace(/\/+$/, '') || 'https://nego-pinoy-crm-pos.vercel.app';

/** Pure rule: alert owners when a sensitive/hard card sits unanswered for 4h+ (4 working shift hours when schedule is provided). */
export function shouldAlertOwnerForStuckHardCard(params: {
  actionType: string;
  aiReasoning: string | null;
  createdAt: string;
  hasRealHumanReplyAfter: boolean;
  staffNote: string | null;
  nowMs?: number;
  staffSchedule?: StaffScheduleConfig;
}): boolean {
  const isSensitive =
    isSensitiveCardType(params.actionType) ||
    (params.actionType === 'chatbot_escalation' && isSensitiveEscalationCardReasoning(params.aiReasoning));
  if (!isSensitive) return false;
  if (params.hasRealHumanReplyAfter) return false;
  if (params.staffNote?.includes(OWNER_ALERT_NOTE_TAG)) return false;
  const createdMs = Date.parse(params.createdAt);
  if (!Number.isFinite(createdMs)) return false;
  const nowMs = params.nowMs ?? Date.now();
  const ageMs = nowMs - createdMs;
  if (params.staffSchedule) {
    if (isStaffOffAt(nowMs, params.staffSchedule)) return false;
    if (ageMs < 0 || ageMs > HARD_CARD_SCHEDULE_MAX_AGE_HOURS * 3_600_000) return false;
    return (
      shiftMinutesBetween(params.createdAt, new Date(nowMs).toISOString(), params.staffSchedule) >=
      STUCK_HARD_CARD_HOURS * 60
    );
  }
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
 * Alerts owners via bell notification (+ optional Telegram) on 4h+ unanswered sensitive/hard cards.
 */
export async function runTier2SafetySweep(
  supabase: SupabaseClient,
  opts?: { staffSchedule?: StaffScheduleConfig }
): Promise<{ fannedOut: number; ownerAlerted: number }> {
  const nowMs = Date.now();
  const maxAgeHours = opts?.staffSchedule ? HARD_CARD_SCHEDULE_MAX_AGE_HOURS : HARD_CARD_MAX_AGE_HOURS;
  const sinceIso = new Date(nowMs - maxAgeHours * 3_600_000).toISOString();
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
    supabase
      .from('chatbot_settings')
      .select('escalation_telegram_enabled, staff_off_sundays, staff_non_working_days_json')
      .eq('id', 1)
      .maybeSingle(),
  ]);
  const staffSchedule =
    opts?.staffSchedule ??
    getStaffScheduleFromSettings({
      staffOffSundays: settingsRow?.staff_off_sundays !== false,
      staffNonWorkingDays: normalizeStaffNonWorkingDays(settingsRow?.staff_non_working_days_json),
    });

  const latestReplyMsByPsid = new Map<string, number>();
  for (const log of logRows ?? []) {
    if (!isRealAgentReply(log)) continue;
    const p = String(log.customer_psid || '');
    const ms = Date.parse(String(log.created_at || ''));
    if (!p || !Number.isFinite(ms)) continue;
    const prev = latestReplyMsByPsid.get(p) ?? 0;
    if (ms > prev) latestReplyMsByPsid.set(p, ms);
  }

  const ownerDisplayNames = Array.from(
    new Set(
      staffPeople
        .filter((p) => p.roles.some((r) => r.toLowerCase() === 'owner'))
        .map((p) => p.name)
        .filter(Boolean)
    )
  );
  const telegramEnabled = Boolean(settingsRow?.escalation_telegram_enabled);

  let ownerAlerted = 0;

  for (const r of rows) {
    const id = String(r.id);
    const psid = String(r.psid || '');
    const actionType = String(r.action_type || '');
    const createdAt = String(r.created_at || '');
    const createdMs = Date.parse(createdAt);
    const hasHumanAfter = (latestReplyMsByPsid.get(psid) ?? 0) > createdMs;
    const aiReasoning = r.ai_reasoning ? String(r.ai_reasoning) : null;
    const staffNote = r.staff_note ? String(r.staff_note) : null;

    if (
      shouldAlertOwnerForStuckHardCard({
        actionType,
        aiReasoning,
        createdAt,
        hasRealHumanReplyAfter: hasHumanAfter,
        staffNote,
        nowMs,
        staffSchedule,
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

  return { fannedOut: 0, ownerAlerted };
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
