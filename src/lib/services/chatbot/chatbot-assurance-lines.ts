import type { ChatbotSettings, PendingHandoff } from '@/types';
import { DEFAULT_ESCALATION_HANDOFF_MESSAGE } from './chatbot-escalation-handoff';
import { formatPendingItemSummary, sanitizePendingItemLabel } from './chatbot-pending-handoff';
import { sanitizeCustomerFacingText } from './chatbot-text-guards';

const SALES_HANDOFF_LINE_RE =
  /(?:sales team|aming team|team namin).{0,45}(?:check|confirm|sagot|follow up|tingnan|balikan|magko-?confirm)|(?:ipapasa|naipasa|ipinasa).{0,35}(?:sales team|team)|(?:iche-?check|iko-?confirm|sasagutin|ibabalik).{0,35}(?:ng )?(?:aming )?(?:sales )?team/i;

/**
 * Code-built Taglish assurance lines from actual Copilot staged results.
 * Never generated freely by the LLM; never says "done / confirmed / payment received".
 */
export function assuranceLineForCopilotAction(stagedActionType?: string | null): string | null {
  switch (stagedActionType) {
    case 'payment_proof':
      return 'Natanggap ko po ang screenshot. Iche-check po ito ng team bago ma-confirm.';
    case 'order_create':
    case 'order_edit_items':
      return 'Naipasa ko na po sa team ang order ninyo; sila po ang magko-confirm.';
    case 'order_hold_or_reschedule':
      return 'Naipasa ko na po sa team ang request ninyo sa delivery date.';
    case 'order_cancel':
    case 'damage_or_complaint':
    default:
      return null;
  }
}

export function buildSoftEscalationAssuranceLine(
  itemLabel: string,
  opts?: { isFollowupUnknown?: boolean }
): string {
  if (opts?.isFollowupUnknown) {
    return 'Ipapasa ko rin po ito sa aming sales team para masagot kayo.';
  }
  const clean = sanitizePendingItemLabel(itemLabel);
  return `Naipasa ko na po sa aming sales team ang tanong ninyo tungkol sa ${clean}.`;
}

export function buildPendingReassuranceLine(pending: PendingHandoff): string {
  return `Hinihintay pa po namin ang sagot ng aming sales team tungkol sa ${formatPendingItemSummary(pending)}. Magre-reply po sila sa inyo kapag na-check na po nila. Salamat po sa pasensya!`;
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
}): {
  text: string;
  sentDraft: boolean;
  usedHoldingMessage: boolean;
  /** Send nothing to the customer this time. */
  silent: boolean;
  assuranceLines: string[];
} {
  const alreadySentHolding = Boolean(params.existingPending?.holdingSentAt);
  const copilotLine = assuranceLineForCopilotAction(params.stagedActionType);
  const assuranceLines: string[] = [];

  if (!params.checkerBlocked && params.photoGuarded && params.photoDraftReplaced && params.draftReply.trim()) {
    let text = params.draftReply.trim();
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

  const canSendDraft =
    !params.checkerBlocked &&
    params.ruleMode === 'auto_send' &&
    params.confidence >= params.ruleMinConfidence &&
    !params.aiFailed &&
    Boolean(params.draftReply.trim());

  if (canSendDraft) {
    let text = params.draftReply.trim();
    if (alreadySentHolding) {
      const followupLine = buildSoftEscalationAssuranceLine(params.itemLabel, { isFollowupUnknown: true });
      text = appendUniqueLine(text, followupLine);
      assuranceLines.push(followupLine);
    } else if (!hasSalesTeamHandoffLine(text)) {
      const handoffLine = buildSoftEscalationAssuranceLine(params.itemLabel);
      text = appendUniqueLine(text, handoffLine);
      assuranceLines.push(handoffLine);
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
    const followupLine = buildSoftEscalationAssuranceLine(params.itemLabel, { isFollowupUnknown: true });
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

  let text = params.settings.escalationHandoffMessage.trim() || DEFAULT_ESCALATION_HANDOFF_MESSAGE;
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
}): { text: string; assuranceLines: string[] } {
  if (params.stagedActionType === 'payment_proof') {
    const payLine = assuranceLineForCopilotAction('payment_proof')!;
    return { text: payLine, assuranceLines: [payLine] };
  }
  if (params.photoGuarded && params.photoDraftReplaced === true && params.draftReply.trim()) {
    return { text: sanitizeCustomerFacingText(params.draftReply.trim()), assuranceLines: [] };
  }
  return {
    text: params.settings.escalationHandoffMessage.trim() || DEFAULT_ESCALATION_HANDOFF_MESSAGE,
    assuranceLines: [],
  };
}
