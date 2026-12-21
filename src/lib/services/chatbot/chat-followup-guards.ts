import type { SupabaseClient } from '@supabase/supabase-js';
import { parsePendingHandoff, prunePendingHandoff } from './chatbot-pending-handoff';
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

const PRODUCT_MATCH_STOP_WORDS = new Set([
  'stainless', 'steel', 'premium', 'heavy', 'duty', 'set', 'sets', 'pcs', 'piece', 'pieces',
  'with', 'and', 'for', 'the', 'extra', 'thick', 'new', 'big', 'small', 'medium', 'large',
  'size', 'sizes', 'color', 'silver', 'gold', 'black', 'white', 'red', 'blue', 'green', 'pink',
  'tray', 'lid', 'takip', 'cover', 'kitchen', 'home', 'capacity', 'rectangular', 'round', 'square',
  'inch', 'inches', 'liter', 'liters', 'cm', 'mm', 'kg', 'ml', 'gram', 'grams', 'non', 'stick',
  'classic', 'original', 'quality', 'mini', 'mega', 'super', 'pro', 'plus', 'only', 'in', 'of', 'po',
  'cookware', 'appliance',
]);

function normalizeProductMatchText(input: string): string[] {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => {
      if (t === 'wokpan' || t === 'kawali' || t === 'kawa') return 'wok';
      if (t === 'kaldero' || t === 'casserole') return 'casserole';
      if (t.length >= 4 && t.endsWith('s') && !t.endsWith('ss') && !t.endsWith('us')) {
        return t.slice(0, -1);
      }
      return t;
    });
}

function splitProductTokens(input: string): { codes: string[]; meaningful: string[] } {
  const tokens = normalizeProductMatchText(input);
  const codes: string[] = [];
  const meaningful: string[] = [];
  for (const t of tokens) {
    if (/\d/.test(t)) {
      codes.push(t);
    } else if (t.length >= 3 && !PRODUCT_MATCH_STOP_WORDS.has(t)) {
      meaningful.push(t);
    }
  }
  return { codes: Array.from(new Set(codes)), meaningful: Array.from(new Set(meaningful)) };
}

/**
 * Verifies a Stage 2 follow-up draft actually mentions the recommended product
 * before attaching `recommended_image_url`, preventing mismatched product photos.
 */
export function draftMentionsRecommendedProduct(
  draft: string,
  productName: string | null | undefined
): boolean {
  const rawName = (productName || '').trim();
  if (!rawName || !draft.trim()) return false;

  const draftTokens = new Set(normalizeProductMatchText(draft));
  const [basePart, ...restParts] = rawName.split(/\s+-\s+/);
  const variantPart = restParts.join(' ');
  const base = splitProductTokens(basePart || '');
  const variant = splitProductTokens(variantPart);

  // Distinctive base model code (e.g. CYP1 in "CYP1 Mixing Bowls - 18cm", KV9929) + base word
  if (base.codes.length > 0 && base.codes.some((c) => draftTokens.has(c))) {
    if (base.meaningful.length === 0 || base.meaningful.some((w) => draftTokens.has(w))) {
      return true;
    }
  }

  // Variant model/size code (e.g. VL8 in "VICHELENA COOKWARE SETS - (VL8)", 1200ml in "Oil Pots - 1200ml")
  if (variant.codes.length > 0) {
    const hasVariantCode = variant.codes.some((c) => draftTokens.has(c));
    if (hasVariantCode && (base.meaningful.length === 0 || base.meaningful.some((w) => draftTokens.has(w)))) {
      return true;
    }
    return false;
  }

  const allMeaningful = Array.from(new Set([...base.meaningful, ...variant.meaningful]));
  if (allMeaningful.length === 0) return false;
  const hitCount = allMeaningful.filter((w) => draftTokens.has(w)).length;
  const required = allMeaningful.length <= 2 ? 1 : 2;
  return hitCount >= required;
}

/**
 * Checks whether an active session pause (manual pause, "Agent keeps chat", or hard escalation),
 * an active soft pending sales handoff, or an open sales/Copilot card within 72h should block
 * automated follow-up. Fails closed if the safety query errors.
 */
export async function checkFollowupSafetyBlock(
  supabase: SupabaseClient,
  psid: string
): Promise<
  | { blocked: false }
  | { blocked: true; reason: 'session_paused' | 'open_card' | 'pending_handoff'; detail: string }
> {
  const cardSinceIso = new Date(Date.now() - OPEN_CARD_LOOKBACK_MS).toISOString();
  const [sessRes, cardRes] = await Promise.all([
    supabase
      .from('chatbot_sessions')
      .select('bot_paused, paused_until, paused_reason, pending_handoff_json')
      .eq('psid', psid)
      .maybeSingle(),
    supabase
      .from('messenger_ai_actions')
      .select('id, action_type')
      .eq('psid', psid)
      .eq('status', 'pending_confirm')
      .gte('created_at', cardSinceIso)
      .in('action_type', [...BLOCKING_FOLLOWUP_ACTION_TYPES])
      .limit(1)
      .maybeSingle(),
  ]);

  if (sessRes.error || cardRes.error) {
    console.warn(
      '[FollowupGuards] safety block query failed:',
      sessRes.error?.message || cardRes.error?.message
    );
    return {
      blocked: true,
      reason: 'open_card',
      detail: 'Safety check unavailable.',
    };
  }

  const sess = sessRes.data as {
    bot_paused?: unknown;
    paused_until?: unknown;
    paused_reason?: string | null;
    pending_handoff_json?: unknown;
  } | null;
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

  const pendingHandoff = sess ? prunePendingHandoff(parsePendingHandoff(sess.pending_handoff_json)) : null;
  if (pendingHandoff) {
    return {
      blocked: true,
      reason: 'pending_handoff',
      detail: 'Active pending sales handoff waiting on team.',
    };
  }

  return { blocked: false };
}
