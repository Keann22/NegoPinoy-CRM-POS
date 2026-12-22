import type { SupabaseClient } from '@supabase/supabase-js';
import type { CopilotHandoffIntent, EscalationKind, MetaTransferReason } from '@/types';
import { isHappyOrderReceivedCaption } from './chatbot-closing-classifier';
import {
  AGENT_KEEPS_PREFIX,
  isActiveAgentKeepsPause,
  isAgentKeepsReason,
  isBotEscalationPauseReason,
  isExplicitSessionPause,
  isTrivialCustomerMessage,
  parseManualResumeAtMs,
  type MetaThreadClassification,
} from './meta-thread-state';

export { isAgentKeepsReason, isBotEscalationPauseReason };

/**
 * Bot first, agents step in (owner, 2026-12-17). After an agent steps into a chat, the bot stays
 * quiet until the agent hands it back ("Bot can continue" on the handoff card). If the agent forgets,
 * the bot takes the chat back once a customer message has waited this long with no agent reply.
 */
export const HANDBACK_FALLBACK_MINUTES = 30;

/** Copilot cards about money, damage or cancelling: an agent must finish these, never a timer. */
export const SENSITIVE_CARD_TYPES = ['damage_or_complaint', 'order_cancel', 'payment_proof'] as const;
const SENSITIVE_CARD_TYPE_SET = new Set<string>(SENSITIVE_CARD_TYPES);
const SENSITIVE_REASON_RE =
  /complain|reklamo|damage|broken|defective|leaking|cracked|sira|basag|refund|dispute|angry|galit|bwisit|frustrat|irate|scammed|na-?scam|nabudol|fraud|accus|dti|community standards|payment (?:proof|verification|dispute|completed|screenshot)|gcash|receipt|resibo|cancel/i;
const HARD_CUSTOMER_FOLLOWUP_RE =
  /\b(bwisit|peste|na-?scam|nascam|scam kayo|scammer|manloloko|nabudol|budol kayo|walang kwenta|irereport|ire-report|dti|pa-?cancel|i-?cancel ko na|cancel ko na|cancel my order|refund ko|ibabalik ko|basag (?:yung|ang) dumating|sira (?:yung|ang) dumating|galit na ako)\b/i;

export function formatHandBackReason(kind: 'agent' | 'fallback', nowIso: string, callerName?: string): string {
  if (kind === 'agent') return `Handed back to bot at ${nowIso} by ${callerName || 'staff'}`.slice(0, 200);
  return `Bot took the chat back at ${nowIso}: no agent reply in ${HANDBACK_FALLBACK_MINUTES} min`;
}

export function formatAgentKeepsReason(callerName: string): string {
  return `${AGENT_KEEPS_PREFIX}: ${callerName}`.slice(0, 200);
}

export function isSensitiveCardType(actionType: string | null | undefined): boolean {
  return Boolean(actionType && SENSITIVE_CARD_TYPE_SET.has(actionType));
}

export function isSensitiveEscalationReason(reason: string | null | undefined): boolean {
  return Boolean(reason && SENSITIVE_REASON_RE.test(reason));
}

/** Strips "Answer checker: ..." notes so soft checker holds on GCash/refund/cancel wording don't block 30-min hand-back. */
export function isSensitiveEscalationCardReasoning(reasoning: unknown): boolean {
  if (typeof reasoning !== 'string' || !reasoning) return false;
  const withoutChecker = reasoning.replace(/(?:^|;\s*)Answer checker:[^;]*/gi, '').trim();
  return Boolean(withoutChecker && SENSITIVE_REASON_RE.test(withoutChecker));
}

const HARD_HANDOFF_INTENT_MAP: Partial<Record<CopilotHandoffIntent, string>> = {
  damage_complaint: 'damage_or_complaint',
  order_cancel: 'order_cancel',
  payment_proof: 'payment_proof',
};

/**
 * Deterministic hard vs soft escalation classifier (no AI).
 * Hard: complaints, damage, refunds, payment disputes/receipts, cancellations, angry customers,
 * Community Standards transfers, or sensitive Copilot cards staged in the same scan.
 * Soft: everything else (unknown spec, product not found, unclear photo, draft-only topic).
 */
export function classifyEscalationKind(params: {
  escalationReason?: string | null;
  transferReason?: MetaTransferReason | null;
  stagedActionType?: string | null;
  copilotHandoffIntent?: CopilotHandoffIntent | null;
  customerText?: string | null;
  /** The current messages include a photo (a payment screenshot after a "payment completed" transfer). */
  hasImage?: boolean;
}): EscalationKind {
  if (params.transferReason === 'community_standards') return 'hard';
  // transferReason is the chat's last Meta transfer, so it stays on every later message. "Payment
  // completed" is hard only for the photo itself; a later "magkano po yung 30kg?" stays soft. A
  // payment screenshot is also caught by the Copilot payment_proof card and by the reason check.
  if (
    params.transferReason === 'payment_completed' &&
    params.hasImage &&
    !isHappyOrderReceivedCaption(params.customerText || '', { requireReceivedSignal: true })
  ) return 'hard';
  if (isSensitiveCardType(params.stagedActionType)) return 'hard';
  const mappedIntent = params.copilotHandoffIntent ? HARD_HANDOFF_INTENT_MAP[params.copilotHandoffIntent] : undefined;
  if (isSensitiveCardType(mappedIntent)) return 'hard';
  if (isSensitiveEscalationReason(params.escalationReason)) return 'hard';
  if (params.customerText && HARD_CUSTOMER_FOLLOWUP_RE.test(params.customerText)) return 'hard';
  return 'soft';
}

/**
 * Which path a bot reply takes. "Can't answer" (escalate, AI failed, low confidence) is not the same
 * as "not allowed to send yet" (a Draft & Copy Only topic): the second hands off only when Auto-Send
 * is ON. In Shadow Mode it stays a normal draft (no hand-off line, nothing marked pending).
 */
export function decideEscalationPath(params: {
  shouldEscalate: boolean;
  aiFailed: boolean;
  confidence: number;
  ruleMode: 'draft_only' | 'auto_send';
  ruleMinConfidence: number;
  escalateDraftOnlyTopics: boolean;
  autoSendEnabled: boolean;
  sensitiveStaged: boolean;
  escalationKind: EscalationKind;
  checkerBlocked?: boolean;
}): { needsEscalation: boolean; cannotAnswer: boolean; draftOnlyOnly: boolean } {
  const checkerHoldActive = Boolean(params.checkerBlocked) && params.autoSendEnabled;
  const cannotAnswer =
    params.shouldEscalate ||
    params.aiFailed ||
    params.confidence < params.ruleMinConfidence ||
    checkerHoldActive;
  const draftOnlyBlocked = params.escalateDraftOnlyTopics && params.ruleMode === 'draft_only';
  const needsEscalation =
    cannotAnswer ||
    params.sensitiveStaged ||
    params.escalationKind === 'hard' ||
    (draftOnlyBlocked && params.autoSendEnabled);
  return { needsEscalation, cannotAnswer, draftOnlyOnly: needsEscalation && !cannotAnswer && !params.sensitiveStaged };
}

/** The first non-trivial customer message after the agent's last message: how long the customer has waited. */
export function firstCustomerMessageAfter(
  transcript: MetaThreadClassification['cleanTranscript'],
  afterIso: string
): string | null {
  const afterMs = Date.parse(afterIso);
  const first = transcript.find(
    (t) =>
      t.sender === 'customer' &&
      Date.parse(t.createdAt) > afterMs &&
      (t.hasImage || !isTrivialCustomerMessage(t.text))
  );
  return first?.createdAt ?? null;
}

export type HandBackTiming = 'not_eligible' | 'wait' | 'due';

/**
 * Whether the bot may take back a chat an agent stepped into (before the slower sensitive-card check).
 * 'wait' = a customer message is waiting but not long enough yet; keep it unprocessed so a later scan
 * can still answer it.
 */
export function handBackTiming(params: {
  humanPauseActive: boolean;
  lastHumanAtIso: string | null;
  firstWaitingCustomerAtIso: string | null;
  agentKeeps: boolean;
  manuallyPaused: boolean;
  /** The chat was handed to us by Meta at some point (or the bot isn't limited to transferred chats). */
  botMayOwnChat: boolean;
  nowMs?: number;
  fallbackMinutes?: number;
}): HandBackTiming {
  if (!params.humanPauseActive || params.agentKeeps || params.manuallyPaused || !params.botMayOwnChat) {
    return 'not_eligible';
  }
  if (!params.lastHumanAtIso || !params.firstWaitingCustomerAtIso) return 'not_eligible';
  const waitingMs = Date.parse(params.firstWaitingCustomerAtIso);
  if (!Number.isFinite(waitingMs) || waitingMs <= Date.parse(params.lastHumanAtIso)) return 'not_eligible';
  const minutes = params.fallbackMinutes ?? HANDBACK_FALLBACK_MINUTES;
  const now = params.nowMs ?? Date.now();
  return now - waitingMs >= minutes * 60_000 ? 'due' : 'wait';
}

/**
 * Chats the bot may answer when it only works after Meta hands chats over: a handed-over chat, or one
 * an agent stepped into that is no longer theirs (handed back, taken back, or the pause ran out).
 */
export function botMayAnswerThread(
  cls: Pick<MetaThreadClassification, 'state' | 'transferAt'>,
  humanPauseActive: boolean
): boolean {
  if (cls.state === 'transferred_to_us') return true;
  return cls.state === 'human_taken_over' && !humanPauseActive && Boolean(cls.transferAt);
}

export interface HandBackDecision {
  action: 'take_back' | 'hold' | 'none';
  /** First customer message waiting since the agent's last one (kept unprocessed on 'hold'). */
  waitingSinceIso: string | null;
}

export function isCooldownTakeBackDue(p: {
  clsState: MetaThreadClassification['state'];
  humanPauseActive: boolean;
  lastHumanAtIso: string | null;
  firstWaitingCustomerAtIso: string | null;
  manualResumeReason?: string | null;
  explicitPaused: boolean;
  botMayOwnChat: boolean;
}): boolean {
  if (p.clsState !== 'human_taken_over' || p.humanPauseActive || p.explicitPaused || !p.botMayOwnChat) return false;
  if (!p.lastHumanAtIso || !p.firstWaitingCustomerAtIso) return false;
  const lastHumanMs = Date.parse(p.lastHumanAtIso);
  const waitingMs = Date.parse(p.firstWaitingCustomerAtIso);
  if (!Number.isFinite(lastHumanMs) || !Number.isFinite(waitingMs) || waitingMs <= lastHumanMs) return false;
  const resumedAtMs = parseManualResumeAtMs(p.manualResumeReason);
  return !(resumedAtMs !== null && resumedAtMs >= lastHumanMs);
}

/** Scan step: should the bot take back a chat an agent stepped into, wait, or leave it alone? */
export async function decideHandBack(
  supabase: SupabaseClient,
  params: {
    psid: string;
    cls: MetaThreadClassification;
    humanPause: { active: boolean; lastHumanAtIso: string | null };
    session: { bot_paused?: unknown; paused_until?: unknown; paused_reason?: unknown } | null;
    onlyAfterMetaTransfer: boolean;
  }
): Promise<HandBackDecision> {
  const none: HandBackDecision = { action: 'none', waitingSinceIso: null };
  const lastHumanAtIso = params.humanPause.lastHumanAtIso;
  if (!lastHumanAtIso) return none;
  const reason = typeof params.session?.paused_reason === 'string' ? params.session.paused_reason : null;
  const explicitPaused = isExplicitSessionPause({
    botPaused: params.session?.bot_paused,
    pausedUntil: params.session?.paused_until,
    pausedReason: reason,
  });
  const botMayOwnChat = !params.onlyAfterMetaTransfer || Boolean(params.cls.transferAt);
  const waitingSinceIso = firstCustomerMessageAfter(params.cls.cleanTranscript, lastHumanAtIso);
  const timing: HandBackTiming = params.humanPause.active
    ? handBackTiming({
        humanPauseActive: true,
        lastHumanAtIso,
        firstWaitingCustomerAtIso: waitingSinceIso,
        agentKeeps: isActiveAgentKeepsPause({ pausedReason: reason, pausedUntil: params.session?.paused_until }),
        manuallyPaused: explicitPaused,
        botMayOwnChat,
      })
    : isCooldownTakeBackDue({
        clsState: params.cls.state,
        humanPauseActive: false,
        lastHumanAtIso,
        firstWaitingCustomerAtIso: waitingSinceIso,
        manualResumeReason: reason,
        explicitPaused,
        botMayOwnChat,
      })
      ? 'due'
      : 'not_eligible';
  if (timing === 'not_eligible') return none;
  if (await hasSensitiveOpenCard(supabase, params.psid, { latestHumanReplyAt: params.cls.latestHumanReplyAt })) {
    return none;
  }
  return { action: timing === 'due' ? 'take_back' : 'hold', waitingSinceIso };
}

/** While an agent has the chat: mark logs read, except customer messages the take-back may still answer. */
export function logIdsToMarkWhilePaused(
  unprocLogs: Array<{ id: string; sender_type: string; created_at: string }>,
  decision: HandBackDecision
): string[] {
  if (decision.action !== 'hold' || !decision.waitingSinceIso) return unprocLogs.map((l) => l.id);
  const sinceMs = Date.parse(decision.waitingSinceIso);
  return unprocLogs
    .filter((l) => !(l.sender_type === 'customer' && Date.parse(l.created_at) >= sinceMs))
    .map((l) => l.id);
}

export interface SensitiveCardRow {
  id: string;
  action_type: string | null;
  ai_reasoning: string | null;
  created_at?: string | null;
}

export interface SensitiveOpenCardOptions {
  excludeId?: string;
  /** If a real human replied after an open `payment_proof` card was created, stop muting the bot for 72h. */
  latestHumanReplyAt?: string | null;
}

/** True when a single open Copilot card should keep the bot quiet and block 30-min auto take-back. */
export function isSensitiveCardBlockingBot(
  row: SensitiveCardRow,
  opts: SensitiveOpenCardOptions = {}
): boolean {
  if (opts.excludeId && String(row.id) === opts.excludeId) return false;
  const type = String(row.action_type || '');
  if (type === 'payment_proof') {
    const replyMs = opts.latestHumanReplyAt ? Date.parse(opts.latestHumanReplyAt) : NaN;
    const createdMs = row.created_at ? Date.parse(String(row.created_at)) : NaN;
    if (Number.isFinite(replyMs) && Number.isFinite(createdMs) && replyMs > createdMs) {
      return false;
    }
    return true;
  }
  if (isSensitiveCardType(type)) return true;
  return type === 'chatbot_escalation' && isSensitiveEscalationCardReasoning(String(row.ai_reasoning || ''));
}

/** An open card in this chat that an agent must finish (complaint, cancel, payment, or a sensitive escalation). */
export async function hasSensitiveOpenCard(
  supabase: SupabaseClient,
  psid: string,
  excludeOrOpts?: string | SensitiveOpenCardOptions
): Promise<boolean> {
  const opts: SensitiveOpenCardOptions =
    typeof excludeOrOpts === 'string' ? { excludeId: excludeOrOpts } : (excludeOrOpts ?? {});
  const since = new Date(Date.now() - 72 * 3_600_000).toISOString();
  const { data } = await supabase
    .from('messenger_ai_actions')
    .select('id, action_type, ai_reasoning, created_at')
    .eq('psid', psid)
    .eq('status', 'pending_confirm')
    .gte('created_at', since)
    .limit(20);
  return (data ?? []).some((row) => isSensitiveCardBlockingBot(row as SensitiveCardRow, opts));
}

async function closeOpenEscalationCards(
  supabase: SupabaseClient,
  psid: string,
  note: string,
  reviewer?: { id: string; name: string }
): Promise<void> {
  await supabase
    .from('messenger_ai_actions')
    .update({
      status: 'auto_superseded',
      staff_note: note,
      reviewed_by_id: reviewer?.id ?? null,
      reviewed_by_name: reviewer?.name ?? 'Chatbot',
      reviewed_at: new Date().toISOString(),
    })
    .eq('psid', psid)
    .eq('action_type', 'chatbot_escalation')
    .eq('status', 'pending_confirm');
}

/** Agent forgot to hand back: the bot takes the chat again and closes the waiting handoff card. */
export async function takeChatBackForBot(supabase: SupabaseClient, psid: string): Promise<void> {
  const nowIso = new Date().toISOString();
  await supabase.from('chatbot_sessions').upsert({
    psid,
    paused_until: null,
    paused_reason: formatHandBackReason('fallback', nowIso),
    pending_handoff_json: null,
    updated_at: nowIso,
  });
  await closeOpenEscalationCards(
    supabase,
    psid,
    `Bot took the chat back: no agent reply in ${HANDBACK_FALLBACK_MINUTES} min`
  );
}

/**
 * The agent's choice on a handoff card: give the chat back to the bot, or keep it ("keep" lasts the
 * human-pause hours from now; each later agent message extends it). The card itself is closed first by
 * the caller; this also closes any other open handoff card in the chat.
 */
export async function applyAgentHandBackChoice(
  supabase: SupabaseClient,
  params: { psid: string; choice: 'handed_back_to_bot' | 'agent_keeps_chat'; caller: { id: string; name: string }; humanPauseHours: number }
): Promise<void> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  if (params.choice === 'handed_back_to_bot') {
    await supabase.from('chatbot_sessions').upsert({
      psid: params.psid,
      bot_paused: false,
      paused_until: null,
      paused_reason: formatHandBackReason('agent', nowIso, params.caller.name),
      pending_handoff_json: null,
      updated_at: nowIso,
    });
    await closeOpenEscalationCards(supabase, params.psid, 'Handled outside Copilot: Bot can continue', params.caller);
    return;
  }
  await supabase.from('chatbot_sessions').upsert({
    psid: params.psid,
    paused_until: new Date(nowMs + Math.max(1, params.humanPauseHours) * 3_600_000).toISOString(),
    paused_reason: formatAgentKeepsReason(params.caller.name),
    pending_handoff_json: null,
    updated_at: nowIso,
  });
  await closeOpenEscalationCards(supabase, params.psid, 'Handled outside Copilot: Agent keeps the chat', params.caller);
}

/**
 * Scan step for one chat: decide, and take the chat back when due. Returns the human pause and the
 * session pause that still apply afterwards.
 */
export async function runHandBackStep(
  supabase: SupabaseClient,
  params: {
    psid: string;
    cls: MetaThreadClassification;
    humanPause: { active: boolean; pauseUntilIso: string | null; lastHumanAtIso: string | null };
    session: { bot_paused?: unknown; paused_until?: unknown; paused_reason?: unknown } | null;
    onlyAfterMetaTransfer: boolean;
    bypassPause?: boolean;
  }
): Promise<{
  decision: HandBackDecision;
  humanPause: { active: boolean; pauseUntilIso: string | null; lastHumanAtIso: string | null };
  sessionPausedUntil: unknown;
}> {
  const decision: HandBackDecision = params.bypassPause
    ? { action: 'none', waitingSinceIso: null }
    : await decideHandBack(supabase, params);
  if (decision.action !== 'take_back') {
    return { decision, humanPause: params.humanPause, sessionPausedUntil: params.session?.paused_until ?? null };
  }
  await takeChatBackForBot(supabase, params.psid);
  return {
    decision,
    humanPause: { active: false, pauseUntilIso: null, lastHumanAtIso: params.humanPause.lastHumanAtIso },
    sessionPausedUntil: null,
  };
}

export function shouldAutoResumeAfterSensitiveCard(params: {
  botPaused?: boolean | null;
  pausedReason?: string | null;
  pausedUntil?: string | null;
  hasOtherSensitiveCard: boolean;
  hasOpenEscalationCard: boolean;
  nowMs?: number;
}): boolean {
  if (params.botPaused || params.hasOtherSensitiveCard || params.hasOpenEscalationCard) return false;
  if (isAgentKeepsReason(params.pausedReason) || !isBotEscalationPauseReason(params.pausedReason)) return false;
  const pausedMs = params.pausedUntil ? Date.parse(params.pausedUntil) : NaN;
  return Number.isFinite(pausedMs) && pausedMs > (params.nowMs ?? Date.now());
}

/**
 * When Sales finishes a payment/cancel/damage Copilot card, lift the bot's escalation pause
 * if no other sensitive or handoff card remains open (and the agent didn't manually pause/keep).
 */
export async function maybeResumeBotAfterSensitiveCardClosed(
  supabase: SupabaseClient,
  params: { psid: string | null | undefined; closedActionId: string; closedActionType: string; callerName: string }
): Promise<boolean> {
  if (!params.psid || !isSensitiveCardType(params.closedActionType)) return false;
  const [hasOtherSensitiveCard, escRes, sessRes] = await Promise.all([
    hasSensitiveOpenCard(supabase, params.psid, params.closedActionId),
    supabase
      .from('messenger_ai_actions')
      .select('id')
      .eq('psid', params.psid)
      .eq('action_type', 'chatbot_escalation')
      .eq('status', 'pending_confirm')
      .limit(1),
    supabase
      .from('chatbot_sessions')
      .select('bot_paused, paused_until, paused_reason')
      .eq('psid', params.psid)
      .maybeSingle(),
  ]);
  const hasOpenEscalationCard = Boolean(escRes.data && escRes.data.length > 0);
  const sess = sessRes.data;
  if (
    !shouldAutoResumeAfterSensitiveCard({
      botPaused: Boolean(sess?.bot_paused),
      pausedReason: typeof sess?.paused_reason === 'string' ? sess.paused_reason : null,
      pausedUntil: typeof sess?.paused_until === 'string' ? sess.paused_until : null,
      hasOtherSensitiveCard,
      hasOpenEscalationCard,
    })
  ) {
    return false;
  }
  const nowIso = new Date().toISOString();
  await supabase
    .from('chatbot_sessions')
    .update({ paused_until: null, paused_reason: formatHandBackReason('agent', nowIso, params.callerName), updated_at: nowIso })
    .eq('psid', params.psid);
  return true;
}
