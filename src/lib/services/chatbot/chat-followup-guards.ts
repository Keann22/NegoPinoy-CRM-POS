import type { SupabaseClient } from '@supabase/supabase-js';
import {
  isBotHoldingOrReassuranceMessage,
  isExplicitSessionPause,
  isMetaHandoffMessage,
  isMetaSystemOrNoise,
  type ThreadLogRow,
} from './meta-thread-state';

export const BLOCKING_FOLLOWUP_ACTION_TYPES = [
  'chatbot_escalation',
  'damage_or_complaint',
  'order_cancel',
  'payment_proof',
  'order_create',
  'order_edit_items',
] as const;

const BLOCKING_ACTION_TYPE_SET = new Set<string>(BLOCKING_FOLLOWUP_ACTION_TYPES);
const OPEN_CARD_LOOKBACK_MS = 72 * 3600_000;
const MANUAL_FOLLOWUP_MIN_GAP_MS = 60 * 60_000;
const RECENT_HUMAN_FOLLOWUP_MS = 2 * 3600_000;

export function isBlockingFollowupActionType(actionType: string | null | undefined): boolean {
  return Boolean(actionType && BLOCKING_ACTION_TYPE_SET.has(actionType));
}

/**
 * Verifies the customer actually received a real reply after `lastCustomerMs`
 * (ignoring Meta noise, failed deliveries, handoff/holding lines, and prior CRM follow-ups),
 * and checks whether a human agent already sent a manual follow-up recently.
 */
export function hasRealPageReplyAfter(
  logsChron: ThreadLogRow[],
  lastCustomerMs: number,
  nowMs = Date.now()
): { ok: boolean; reason?: 'no_real_reply' | 'recent_human_followup' } {
  let hasRealReply = false;
  for (const row of logsChron) {
    if (row.sender_type === 'customer') continue;
    const rowMs = Date.parse(row.created_at);
    if (!Number.isFinite(rowMs) || rowMs <= lastCustomerMs) continue;
    const meta = row.metadata || {};
    if (meta.source === 'crm_followup' || meta.delivery === 'failed') continue;
    const text = row.message_text || '';
    if (isMetaSystemOrNoise(text) || isMetaHandoffMessage(text) || isBotHoldingOrReassuranceMessage(text)) {
      continue;
    }
    hasRealReply = true;
    const isHuman = meta.sent_by_bot !== true;
    if (isHuman && rowMs - lastCustomerMs >= MANUAL_FOLLOWUP_MIN_GAP_MS && nowMs - rowMs <= RECENT_HUMAN_FOLLOWUP_MS) {
      return { ok: false, reason: 'recent_human_followup' };
    }
  }
  return hasRealReply ? { ok: true } : { ok: false, reason: 'no_real_reply' };
}

/**
 * Strips "(nasa taas po yung photo)" / "(nasa baba po yung photo)" / "(ito po yung photo)"
 * when a Stage 2 photo was not actually sent.
 */
export function stripMissingPhotoNote(text: string, photoSent: boolean): string {
  if (photoSent) return text;
  return text
    .replace(/\s*\((?:nasa\s+(?:taas|baba)\s+po\s+(?:yung|ang)\s+photo|ito\s+po\s+(?:yung|ang)\s+photo)\)/gi, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .trim();
}

/**
 * Checks whether an active session pause (manual pause, "Agent keeps chat", or hard escalation)
 * or an open sales/Copilot card within 72h should block automated follow-up.
 */
export async function checkFollowupSafetyBlock(
  supabase: SupabaseClient,
  psid: string
): Promise<
  | { blocked: false }
  | { blocked: true; reason: 'session_paused' | 'open_card'; detail: string }
> {
  const cardSinceIso = new Date(Date.now() - OPEN_CARD_LOOKBACK_MS).toISOString();
  const [sessRes, cardRes] = await Promise.all([
    supabase
      .from('chatbot_sessions')
      .select('bot_paused, paused_until, paused_reason')
      .eq('psid', psid)
      .maybeSingle(),
    supabase
      .from('messenger_ai_actions')
      .select('id, action_type')
      .eq('psid', psid)
      .eq('status', 'pending')
      .gte('created_at', cardSinceIso)
      .in('action_type', [...BLOCKING_FOLLOWUP_ACTION_TYPES])
      .limit(1)
      .maybeSingle(),
  ]);

  const sess = sessRes.data as { bot_paused?: unknown; paused_until?: unknown; paused_reason?: string | null } | null;
  if (
    sess &&
    isExplicitSessionPause({
      botPaused: sess.bot_paused,
      pausedUntil: sess.paused_until,
      pausedReason: sess.paused_reason,
    })
  ) {
    return {
      blocked: true,
      reason: 'session_paused',
      detail: 'Chatbot is paused for this chat.',
    };
  }

  const card = cardRes.data as { id?: string; action_type?: string } | null;
  if (card && isBlockingFollowupActionType(card.action_type)) {
    return {
      blocked: true,
      reason: 'open_card',
      detail: `Open ${card.action_type} card waiting on sales.`,
    };
  }

  return { blocked: false };
}
