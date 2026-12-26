import type { ChatbotSettings, PendingHandoff } from '@/types';
import {
  buildOffDayEscalationHoldingMessage,
  buildOffDayReturnSuffix,
  getStaffScheduleFromSettings,
  type StaffScheduleConfig,
} from '@/lib/chatbot/staff-schedule';
import { DEFAULT_ESCALATION_HANDOFF_MESSAGE } from './chatbot-escalation-handoff';
import { formatPendingItemSummary, sanitizePendingItemLabel } from './chatbot-pending-handoff';
import { sanitizeCustomerFacingText } from './chatbot-text-guards';

const SALES_HANDOFF_LINE_RE =
  /(?:sales team|aming team|team namin).{0,45}(?:check|confirm|sagot|follow up|tingnan|balikan|magko-?confirm)|(?:ipapasa|naipasa|ipinasa).{0,35}(?:sales team|team)|(?:iche-?check|iko-?confirm|sasagutin|ibabalik).{0,35}(?:ng )?(?:aming )?(?:sales )?team/i;

const MENTIONS_CLOSURE_RE = /\b(?:sarado|closed|holiday|pagbalik|resume)\b/i;

function withOffDaySuffix(base: string, schedule?: StaffScheduleConfig, nowMs?: number): string {
  if (!schedule) return base;
  const suffix = buildOffDayReturnSuffix(schedule, nowMs);
  if (!suffix || MENTIONS_CLOSURE_RE.test(base)) return base;
  return `${base} ${suffix}`;
}

/**
 * Code-built Taglish assurance lines from actual Copilot staged results.
 * Never generated freely by the LLM; never says "done / confirmed / payment received".
 */
export function assuranceLineForCopilotAction(
  stagedActionType?: string | null,
  schedule?: StaffScheduleConfig,
  nowMs?: number
): string | null {
  let line: string | null = null;
  switch (stagedActionType) {
    case 'payment_proof':
      line = 'Natanggap ko po ang screenshot. Iche-check po ito ng team bago ma-confirm.';
      break;
    case 'order_create':
    case 'order_edit_items':
      line = 'Naipasa ko na po sa team ang order ninyo; sila po ang magko-confirm.';
      break;
    case 'order_hold_or_reschedule':
      line = 'Naipasa ko na po sa team ang request ninyo sa delivery date.';
      break;
    case 'order_cancel':
    case 'damage_or_complaint':
    default:
      return null;
  }
  return withOffDaySuffix(line, schedule, nowMs);
}

export function buildSoftEscalationAssuranceLine(
  itemLabel: string,
  opts?: { isFollowupUnknown?: boolean; schedule?: StaffScheduleConfig; nowMs?: number }
): string {
  const base = opts?.isFollowupUnknown
    ? 'Ipapasa ko rin po ito sa aming sales team para masagot kayo.'
    : `Naipasa ko na po sa aming sales team ang tanong ninyo tungkol sa ${sanitizePendingItemLabel(itemLabel)}.`;
  return withOffDaySuffix(base, opts?.schedule, opts?.nowMs);
}

export function buildPendingReassuranceLine(
  pending: PendingHandoff,
  schedule?: StaffScheduleConfig,
  nowMs?: number
): string {
  const base = `Hinihintay pa po namin ang sagot ng aming sales team tungkol sa ${formatPendingItemSummary(pending)}. Magre-reply po sila sa inyo kapag na-check na po nila. Salamat po sa pasensya!`;
  return withOffDaySuffix(base, schedule, nowMs);
}

export function buildPendingReminderLine(pending: PendingHandoff): string {
  return `Yung tungkol po sa ${formatPendingItemSummary(pending)} ay hinihintay pa namin sa sales team.`;
}

export function hasSalesTeamHandoffLine(text: string): boolean {
  return SALES_HANDOFF_LINE_RE.test(text);
}

export function appendUniqueLine(base: string, line: string | null | undefined): string {
  const cleanLine = (line || '').trim();
  const cleanBase = (base || '').trim();
  if (!cleanLine) return cleanBase;
  if (!cleanBase) return cleanLine;
  if (cleanBase.toLowerCase().includes(cleanLine.toLowerCase())) return cleanBase;
  return `${cleanBase}\n\n${cleanLine}`;
}

export function pickSoftEscalationMessage(params: {
  settings: ChatbotSettings;
  ruleMode: 'draft_only' | 'auto_send';
  ruleMinConfidence: number;
  confidence: number;
  draftReply: string;
  aiFailed?: boolean;
  photoGuarded: boolean;
  photoDraftReplaced?: boolean;
  existingPending: PendingHandoff | null;
  itemLabel: string;
  stagedActionType?: string | null;
  /** The bot could answer, but the topic is Draft & Copy Only (Auto-Send ON): the agent sends the draft. */
  draftOnlyOnly?: boolean;
  /** Held by Answer Checker in enforce mode: never send the raw draft. */
  checkerBlocked?: boolean;
  nowMs?: number;
}): {
  text: string;
  sentDraft: boolean;
  usedHoldingMessage: boolean;
  /** Send nothing to the customer this time. */
  silent: boolean;
  assuranceLines: string[];
} {
  const schedule = getStaffScheduleFromSettings(params.settings);
  const offDaySuffix = buildOffDayReturnSuffix(schedule, params.nowMs);
  const alreadySentHolding = Boolean(params.existingPending?.holdingSentAt);
  const copilotLine = assuranceLineForCopilotAction(params.stagedActionType, schedule, params.nowMs);
  const assuranceLines: string[] = [];

  if (!params.checkerBlocked && params.photoGuarded && params.photoDraftReplaced && params.draftReply.trim()) {
    let text = params.draftReply.trim();
    if (copilotLine) {
      text = appendUniqueLine(text, copilotLine);
      assuranceLines.push(copilotLine);
    } else if (offDaySuffix && !MENTIONS_CLOSURE_RE.test(text)) {
      text = appendUniqueLine(text, offDaySuffix);
      assuranceLines.push(offDaySuffix);
    }
    return {
      text: sanitizeCustomerFacingText(text),
      sentDraft: true,
      usedHoldingMessage: false,
      silent: false,
      assuranceLines,
    };
  }

  const canSendDraft =
    !params.checkerBlocked &&
    params.ruleMode === 'auto_send' &&
    params.confidence >= params.ruleMinConfidence &&
    !params.aiFailed &&
    Boolean(params.draftReply.trim());

  if (canSendDraft) {
    let text = params.draftReply.trim();
    if (alreadySentHolding) {
      const followupLine = buildSoftEscalationAssuranceLine(params.itemLabel, {
        isFollowupUnknown: true,
        schedule,
        nowMs: params.nowMs,
      });
      text = appendUniqueLine(text, followupLine);
      assuranceLines.push(followupLine);
    } else if (!hasSalesTeamHandoffLine(text)) {
      const handoffLine = buildSoftEscalationAssuranceLine(params.itemLabel, {
        schedule,
        nowMs: params.nowMs,
      });
      text = appendUniqueLine(text, handoffLine);
      assuranceLines.push(handoffLine);
    } else if (offDaySuffix && !MENTIONS_CLOSURE_RE.test(text)) {
      text = appendUniqueLine(text, offDaySuffix);
      assuranceLines.push(offDaySuffix);
    }
    if (copilotLine) {
      text = appendUniqueLine(text, copilotLine);
      assuranceLines.push(copilotLine);
    }
    return {
      text: sanitizeCustomerFacingText(text),
      sentDraft: true,
      usedHoldingMessage: false,
      silent: false,
      assuranceLines,
    };
  }

  // Draft-only topic after the holding reply: the customer was already told the team will answer.
  // Repeating "Ipapasa ko rin po ito..." on every message (even "salamat po") would be spam, so the
  // bot stays quiet (only a Copilot assurance line, when one applies) and the card is extended.
  if (alreadySentHolding && params.draftOnlyOnly) {
    return {
      text: copilotLine ? sanitizeCustomerFacingText(copilotLine) : '',
      sentDraft: false,
      usedHoldingMessage: false,
      silent: !copilotLine,
      assuranceLines: copilotLine ? [copilotLine] : [],
    };
  }

  if (alreadySentHolding) {
    const followupLine = buildSoftEscalationAssuranceLine(params.itemLabel, {
      isFollowupUnknown: true,
      schedule,
      nowMs: params.nowMs,
    });
    let text = followupLine;
    assuranceLines.push(followupLine);
    if (copilotLine) {
      text = appendUniqueLine(text, copilotLine);
      assuranceLines.push(copilotLine);
    }
    return {
      text: sanitizeCustomerFacingText(text),
      sentDraft: false,
      usedHoldingMessage: false,
      silent: false,
      assuranceLines,
    };
  }

  let text =
    buildOffDayEscalationHoldingMessage(schedule, params.nowMs) ||
    params.settings.escalationHandoffMessage.trim() ||
    DEFAULT_ESCALATION_HANDOFF_MESSAGE;
  if (copilotLine) {
    text = appendUniqueLine(text, copilotLine);
    assuranceLines.push(copilotLine);
  }
  return {
    text: sanitizeCustomerFacingText(text),
    sentDraft: false,
    usedHoldingMessage: true,
    silent: false,
    assuranceLines,
  };
}

export function pickHardEscalationMessage(params: {
  settings: ChatbotSettings;
  draftReply: string;
  photoGuarded: boolean;
  photoDraftReplaced?: boolean;
  stagedActionType?: string | null;
  nowMs?: number;
}): { text: string; assuranceLines: string[] } {
  const schedule = getStaffScheduleFromSettings(params.settings);
  if (params.stagedActionType === 'payment_proof') {
    const payLine = assuranceLineForCopilotAction('payment_proof', schedule, params.nowMs)!;
    return { text: payLine, assuranceLines: [payLine] };
  }
  if (params.photoGuarded && params.photoDraftReplaced === true && params.draftReply.trim()) {
    const text = withOffDaySuffix(params.draftReply.trim(), schedule, params.nowMs);
    return { text: sanitizeCustomerFacingText(text), assuranceLines: [] };
  }
  return {
    text:
      buildOffDayEscalationHoldingMessage(schedule, params.nowMs) ||
      params.settings.escalationHandoffMessage.trim() ||
      DEFAULT_ESCALATION_HANDOFF_MESSAGE,
    assuranceLines: [],
  };
}
