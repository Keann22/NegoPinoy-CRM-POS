import type { SupabaseClient } from '@supabase/supabase-js';
import { ruleTypeForAction } from '@/lib/messenger-ai/urgency';
import { loadSharedCatalogSnapshot } from '@/lib/services/customers/customer-profile-context';
import type {
  CopilotActionPayload,
  MessengerAiAction,
  MessengerAiActionStatus,
  MessengerAiErrorCategory,
  MessengerAiExecutionMode,
  MessengerAiVerdict,
} from '@/types';
import { executeCopilotAction, type ExecutorCaller } from './messenger-action-executor';
import { gradePendingChecksFromSales } from './messenger-sales-grader';
import { analyzeMessengerBurst } from './messenger-ai-analyzer';
import { formatThreadForChecker, guardColumnsForNewCard } from './copilot-card-checker';
import { tryMergePendingNewOrderCard } from './copilot-new-order-merge';
import { linkChatToCustomer } from '@/lib/services/chat-link-service';
import { maybeResumeBotAfterSensitiveCardClosed } from '@/lib/services/chatbot/chatbot-handback';
import {
  buildBurstContext,
  CopilotError,
  COPILOT_LOOKBACK_HOURS,
  findReadyMessageBursts,
} from './messenger-context-builder';
import {
  dismissStalePendingActions,
  getCopilotDashboardData,
  listOrderActions,
  listPopupActions,
  listQueueActions,
  searchCatalogVariants,
  toAction,
  toRule,
} from './messenger-copilot-queries';
import { computePayloadDiff, recordReviewLearning } from './messenger-learning-service';
import { claimBurstLogs, releaseBurstLogs } from './messenger-scan-claims';
import {
  AUTO_APPLY_SAFE_TYPES,
  captureBeforeSnapshot,
  undoAutoAppliedAction,
} from './messenger-phase2-executor';
import { executeGuardedPaymentAutoApply } from './messenger-payment-auto-apply';
import {
  maybeAutoScanBursts,
  persistMessengerAttachment,
  persistMessengerProofImage,
} from './messenger-proof-and-autoscan';

export {
  CopilotError,
  dismissStalePendingActions,
  getCopilotDashboardData,
  listOrderActions,
  listPopupActions,
  listQueueActions,
  searchCatalogVariants,
};

async function markLogsAnalyzed(supabase: SupabaseClient, ids: string[]) {
  if (ids.length === 0) return;
  const now = new Date().toISOString();
  for (let i = 0; i < ids.length; i += 200) await supabase.from('conversation_logs').update({ ai_analyzed_at: now }).in('id', ids.slice(i, i + 200));
}

export async function scanAndAnalyzeBursts(
  supabase: SupabaseClient,
  opts: { maxBursts?: number; quietSeconds?: number; lookbackHours?: number; timeBudgetMs?: number } = {}
): Promise<{ scannedBursts: number; trivialSkipped: number; actionsCreated: number; noActionCount: number; creditError?: string }> {
  const startedAt = Date.now();
  const budgetLeftMs = () => (opts.timeBudgetMs ? opts.timeBudgetMs - (Date.now() - startedAt) : Infinity);

  await gradePendingChecksFromSales(supabase, 'Auto-Scan').catch(() => undefined);

  const { data: ruleRows, error: ruleErr } = await supabase
    .from('messenger_ai_action_rules')
    .select('*')
    .order('action_type');
  if (ruleErr) throw ruleErr;
  const rules = (ruleRows ?? []).map((r) => toRule(r as Record<string, unknown>));
  const enabledRules = rules.filter((r) => r.enabled);
  const enabledTypes = Array.from(new Set(
    enabledRules.filter((r) => r.actionType !== 'chatbot_escalation').map((r) => (r.actionType === 'order_create' ? 'order_edit_items' : r.actionType))
  )).sort();
  const ruleMap = new Map(enabledRules.map((r) => [r.actionType, r]));

  const { readyBursts, trivialLogIds } = await findReadyMessageBursts(supabase, opts);
  await markLogsAnalyzed(supabase, trivialLogIds);
  if (readyBursts.length === 0 || enabledTypes.length === 0 || budgetLeftMs() < 6_000) {
    return { scannedBursts: 0, trivialSkipped: trivialLogIds.length, actionsCreated: 0, noActionCount: 0 };
  }

  const catalog = await loadSharedCatalogSnapshot(supabase);
  let actionsCreated = 0;
  let noActionCount = 0;
  let creditError: string | undefined;

  for (const burst of readyBursts) {
    if (budgetLeftMs() < 6_000) break;
    if (!(await claimBurstLogs(supabase, burst.logIds).catch(() => false))) continue;
    try {
      const ctx = await buildBurstContext(supabase, burst, catalog);
      const result = await analyzeMessengerBurst(ctx, enabledTypes, { supabase });
      // A ₱0 payment card with no reference has nothing to log, photo or not (owner, 2026-11-30:
      // "will send", a refund GCash number, or a photo that isn't a receipt).
      const emptyPaymentProof =
        result.actionType === 'payment_proof' &&
        result.proposedPayload?.kind === 'payment_proof' &&
        result.proposedPayload.totalAmount <= 0 &&
        !result.proposedPayload.referenceNumber;

      if (result.actionType === 'none' || !result.proposedPayload || emptyPaymentProof) {
        noActionCount++;
        continue;
      }

      const effectiveRuleType = ruleTypeForAction({
        actionType: result.actionType,
        proposedPayload: result.proposedPayload,
        orderId: result.orderId,
      });
      if (!ruleMap.has(effectiveRuleType)) {
        noActionCount++;
        continue;
      }

      const rule = ruleMap.get(effectiveRuleType);
      // Day-1 & safety fallback: ambiguous or low-confidence always stays stage_confirm.
      const mode: MessengerAiExecutionMode =
        rule?.mode === 'auto_apply' && !result.ambiguousOrder && result.confidence >= (rule?.minConfidence ?? 0.75)
          ? 'auto_apply'
          : 'stage_confirm';

      const archivedAttachmentUrl =
        result.actionType === 'payment_proof' && burst.attachmentUrl
          ? await persistMessengerProofImage(supabase, burst.attachmentUrl, burst.psid)
          : result.actionType === 'damage_or_complaint' && burst.attachmentUrl
            ? await persistMessengerAttachment(supabase, burst.attachmentUrl, burst.psid, 'customer-returns', 'messenger-ai')
            : burst.attachmentUrl;

      const ordersSnapshot =
        result.actionType === 'damage_or_complaint' || result.actionType === 'waiting_prompt_reply'
          ? [...ctx.openOrders, ...ctx.recentClosedOrders]
          : ctx.openOrders;

      let executionMode: MessengerAiExecutionMode = 'stage_confirm';
      let status: MessengerAiActionStatus = 'pending_confirm';
      let beforeSnapshot: Record<string, unknown> = {};
      let appliedSummary: string | null = null;

      if (mode === 'auto_apply' && AUTO_APPLY_SAFE_TYPES.has(result.actionType)) {
        try {
          if (result.actionType === 'payment_proof' && result.proposedPayload.kind === 'payment_proof') {
            const payAuto = await executeGuardedPaymentAutoApply(
              supabase,
              { psid: burst.psid, attachmentUrl: archivedAttachmentUrl, ambiguousOrder: result.ambiguousOrder },
              result.proposedPayload,
              ctx.openOrders,
              { id: 'ai-copilot', name: 'Messenger AI Copilot' }
            );
            if (payAuto) {
              beforeSnapshot = payAuto.beforeSnapshot; appliedSummary = payAuto.appliedSummary;
              executionMode = 'auto_apply'; status = 'auto_applied_pending_check';
            }
          } else {
            beforeSnapshot = await captureBeforeSnapshot(supabase, result.proposedPayload);
            const draftAction: MessengerAiAction = {
              id: 'auto-apply', psid: burst.psid, customerId: ctx.customer.id, customerName: ctx.customer.fullName,
              orderId: result.orderId, sourceLogIds: burst.logIds, chatExcerpt: burst.chatExcerpt, attachmentUrl: archivedAttachmentUrl,
              actionType: result.actionType, executionMode: 'auto_apply', confidence: result.confidence,
              ambiguousOrder: result.ambiguousOrder, aiReasoning: result.aiReasoning, summaryTaglish: result.summaryTaglish,
              draftReply: result.draftReply, beforeSnapshot, proposedPayload: result.proposedPayload, finalPayload: null,
              openOrdersSnapshot: ordersSnapshot, status: 'auto_applied_pending_check', assigneeIds: ctx.assigneeIds,
              assigneeName: ctx.assigneeName, verdict: null, errorCategory: null, diffFields: null, staffNote: null,
              appliedSummary: null, reviewedByName: null, reviewedAt: null, createdAt: new Date().toISOString(),
            };
            appliedSummary = await executeCopilotAction(supabase, draftAction, result.proposedPayload, { id: 'ai-copilot', name: 'Messenger AI Copilot' });
            executionMode = 'auto_apply'; status = 'auto_applied_pending_check';
          }
        } catch (autoErr) {
          console.warn('Copilot auto_apply fallback to stage_confirm:', autoErr);
          beforeSnapshot = {}; appliedSummary = null;
        }
      }

      if (
        status === 'pending_confirm' &&
        effectiveRuleType === 'order_create' &&
        result.proposedPayload.kind === 'order_edit_items' &&
        (await tryMergePendingNewOrderCard(supabase, {
          psid: burst.psid,
          logIds: burst.logIds,
          chatExcerpt: burst.chatExcerpt,
          confidence: result.confidence,
          proposedPayload: result.proposedPayload,
          summaryTaglish: result.summaryTaglish,
          aiReasoning: result.aiReasoning,
        }))
      ) {
        actionsCreated++;
        continue;
      }

      const guard =
        status === 'pending_confirm'
          ? await guardColumnsForNewCard(supabase, {
              psid: burst.psid,
              actionType: result.actionType,
              proposedPayload: result.proposedPayload,
              summaryTaglish: result.summaryTaglish,
              chatExcerpt: burst.chatExcerpt,
              recentThread: formatThreadForChecker(ctx.recentThread),
              openOrders: ordersSnapshot,
            })
          : { guard_verdict: null, guard_notes: [] };
      const { error: insErr } = await supabase.from('messenger_ai_actions').insert({
        psid: burst.psid,
        customer_id: ctx.customer.id,
        customer_name: ctx.customer.fullName,
        order_id: result.orderId,
        source_log_ids: burst.logIds,
        chat_excerpt: burst.chatExcerpt,
        attachment_url: archivedAttachmentUrl,
        action_type: result.actionType,
        execution_mode: executionMode,
        confidence: result.confidence,
        ambiguous_order: result.ambiguousOrder,
        ai_reasoning: result.aiReasoning,
        summary_taglish: result.summaryTaglish,
        draft_reply: result.draftReply,
        before_snapshot: beforeSnapshot,
        proposed_payload: result.proposedPayload,
        open_orders_snapshot: ordersSnapshot,
        status,
        applied_summary: appliedSummary,
        assignee_ids: ctx.assigneeIds,
        assignee_name: ctx.assigneeName,
        ...guard,
      });
      if (insErr) throw insErr;
      actionsCreated++;
    } catch (err) {
      const outOfCredits = err instanceof CopilotError && err.status === 402;
      await releaseBurstLogs(supabase, burst.logIds, !outOfCredits).catch(() => undefined);
      if (outOfCredits) {
        creditError = (err as CopilotError).message;
        break;
      }
      console.warn(`Copilot burst skipped for PSID ${burst.psid}:`, err);
    }
  }

  return { scannedBursts: readyBursts.length, trivialSkipped: trivialLogIds.length, actionsCreated, noActionCount, creditError };
}

export async function runThrottledAutoScan(supabase: SupabaseClient, opts?: { timeBudgetMs?: number }): Promise<boolean> {
  return maybeAutoScanBursts(supabase, () =>
    scanAndAnalyzeBursts(supabase, { maxBursts: 3, quietSeconds: 60, lookbackHours: COPILOT_LOOKBACK_HOURS, timeBudgetMs: opts?.timeBudgetMs })
  );
}

export async function reviewCopilotAction(
  supabase: SupabaseClient,
  input: {
    actionId: string;
    verdict: MessengerAiVerdict;
    finalPayload?: CopilotActionPayload;
    errorCategory?: MessengerAiErrorCategory | null;
    staffNote?: string | null;
    /** "Done — AI is right": grade the card correct and close it without touching the CRM. */
    checkOnly?: boolean;
    /** Saved through the real CRM form (Log Payment / New Order / etc.): never calls executeCopilotAction. */
    appliedVia?: 'form';
    formResult?: { paymentIds?: string[]; transferId?: string | null; orderId?: string | null; linkCustomerId?: string | null; summary?: string | null };
    caller: ExecutorCaller;
  }
): Promise<{ action: MessengerAiAction; appliedSummary: string | null; draftReply: string | null }> {
  const { data: row, error } = await supabase
    .from('messenger_ai_actions')
    .select('*')
    .eq('id', input.actionId)
    .maybeSingle();
  if (error) throw error;
  if (!row) throw new CopilotError('Action not found.', 404);

  const action = toAction(row as Record<string, unknown>);
  if (!['pending_confirm', 'auto_applied_pending_check'].includes(action.status)) {
    throw new CopilotError('This check was already handled.');
  }
  // Form-only rule (owner, 2026-12-09): payment, new-order, hold, cancel, and edit cards never mutate the CRM directly.
  const checkOnly = input.verdict === 'correct' && Boolean(input.checkOnly);
  const appliedViaForm = input.appliedVia === 'form';
  if (action.actionType === 'chatbot_escalation' && !checkOnly && input.verdict !== 'rejected') {
    throw new CopilotError('Chatbot escalation cards close via Send Reply or Already Replied.', 400);
  }
  const FORM_ONLY_TYPES = new Set(['payment_proof', 'order_edit_items', 'order_hold_or_reschedule', 'order_cancel']);
  if (FORM_ONLY_TYPES.has(action.actionType) && !checkOnly && !appliedViaForm && input.verdict !== 'rejected') {
    throw new CopilotError('This card must be saved through its CRM form.', 400);
  }
  if (
    !input.caller.isManagement &&
    !appliedViaForm &&
    action.actionType !== 'payment_proof' &&
    (input.verdict === 'correct' || input.verdict === 'edited') &&
    !checkOnly
  ) {
    throw new CopilotError(
      'Non-payment checks are check-only for Sales. Handle in CRM and tap Done — AI is right or Done — AI is wrong.',
      400
    );
  }

  // Claim the card first so two taps (two people, or Jas on two accounts) can't apply it twice.
  // A claim older than 2 minutes is treated as abandoned (e.g. a timed-out request).
  const staleClaim = new Date(Date.now() - 120_000).toISOString();
  const { data: claimed, error: claimErr } = await supabase
    .from('messenger_ai_actions')
    .update({ reviewed_by_id: input.caller.id, reviewed_by_name: input.caller.name, reviewed_at: new Date().toISOString() })
    .eq('id', action.id)
    .eq('status', action.status)
    .or(`reviewed_at.is.null,reviewed_at.lt.${staleClaim}`)
    .select('id');
  if (claimErr) throw claimErr;
  if (!claimed || claimed.length === 0) {
    throw new CopilotError('Someone else is already handling this check.', 409);
  }
  const releaseClaim = () =>
    supabase
      .from('messenger_ai_actions')
      .update({ reviewed_by_id: null, reviewed_by_name: null, reviewed_at: null })
      .eq('id', action.id)
      .eq('status', action.status);

  let appliedSummary: string | null = null;
  let nextStatus: MessengerAiActionStatus = 'rejected';
  let finalPayload: CopilotActionPayload | null = null;
  let diffFields: string[] = [];

  try {
    if (checkOnly) {
      // Staff already did it in the CRM: no executeCopilotAction, nothing applied or undone.
      appliedSummary = action.status === 'auto_applied_pending_check'
        ? action.appliedSummary || 'Confirmed auto-applied action'
        : 'Checked & done by staff (AI correct)';
      nextStatus = 'confirmed';
    } else if (appliedViaForm) {
      finalPayload = input.finalPayload || action.proposedPayload;
      diffFields = computePayloadDiff(action.proposedPayload, finalPayload);
      const effectiveVerdict: MessengerAiVerdict = diffFields.length > 0 ? 'edited' : 'correct';
      const ids = input.formResult?.paymentIds?.length
        ? `payment ${input.formResult.paymentIds.map((id) => id.slice(0, 7)).join(', ')}`
        : input.formResult?.orderId
          ? `order #${input.formResult.orderId.slice(0, 7).toUpperCase()}`
          : 'form';
      appliedSummary = input.formResult?.summary || `Saved via form (${ids})`;
      nextStatus = effectiveVerdict === 'edited' ? 'edited_and_applied' : 'confirmed';
    } else if (input.verdict === 'correct' || input.verdict === 'edited') {
      finalPayload = input.finalPayload || action.proposedPayload;
      diffFields = computePayloadDiff(action.proposedPayload, finalPayload);
      const effectiveVerdict: MessengerAiVerdict = diffFields.length > 0 ? 'edited' : input.verdict;
      if (action.status === 'auto_applied_pending_check') {
        if (effectiveVerdict === 'correct') {
          appliedSummary = action.appliedSummary || 'Confirmed auto-applied action';
        } else {
          await undoAutoAppliedAction(supabase, action, input.caller).catch(() => undefined);
          appliedSummary = await executeCopilotAction(supabase, action, finalPayload, input.caller);
        }
      } else {
        appliedSummary = await executeCopilotAction(supabase, action, finalPayload, input.caller);
      }
      nextStatus = effectiveVerdict === 'edited' ? 'edited_and_applied' : 'confirmed';
    } else {
      if (action.status === 'auto_applied_pending_check') {
        appliedSummary = await undoAutoAppliedAction(supabase, action, input.caller);
        nextStatus = 'undone';
      } else {
        nextStatus = 'rejected';
      }
    }
  } catch (err) {
    await releaseClaim();
    throw err;
  }

  // The action is applied now: a learning failure must not release the claim (that would allow a second apply).
  const accepted = nextStatus === 'confirmed' || nextStatus === 'edited_and_applied';
  await recordReviewLearning(supabase, {
    action,
    verdict: accepted ? (nextStatus === 'edited_and_applied' ? 'edited' : 'correct') : 'rejected',
    finalPayload: accepted ? finalPayload : null,
    diffFields: accepted ? diffFields : [],
    errorCategory: accepted ? null : input.errorCategory ?? 'other',
    staffNote: input.staffNote ?? null,
    staffName: input.caller.name,
  }).catch((e) => console.warn('Copilot learning skipped:', e));

  const now = new Date().toISOString();
  const { data: updated, error: updErr } = await supabase
    .from('messenger_ai_actions')
    .update({
      status: nextStatus,
      final_payload: finalPayload,
      verdict: nextStatus === 'edited_and_applied' ? 'edited' : appliedViaForm ? 'correct' : input.verdict,
      error_category: !appliedViaForm && input.verdict === 'rejected' ? input.errorCategory ?? 'other' : diffFields[0] ?? null,
      diff_fields: diffFields.length > 0 ? diffFields : null,
      staff_note: input.staffNote ? input.staffNote.trim().slice(0, 500) : null,
      applied_summary: appliedSummary,
      reviewed_by_id: input.caller.id,
      reviewed_by_name: input.caller.name,
      reviewed_at: now,
    })
    .eq('id', action.id)
    .select('*')
    .single();
  if (updErr) throw updErr;

  // Safe post-save chat linking (only after order is saved, and only if target customer has no PSID yet).
  if (appliedViaForm && input.formResult?.linkCustomerId && action.psid) {
    const { data: cust } = await supabase.from('customers').select('id, psid').eq('id', input.formResult.linkCustomerId).maybeSingle();
    if (cust && !cust.psid) await linkChatToCustomer(supabase, action.psid, String(cust.id), { method: 'auto_phone_name' }).catch(() => undefined);
  }

  const saved = toAction(updated as Record<string, unknown>);
  await maybeResumeBotAfterSensitiveCardClosed(supabase, { psid: saved.psid, closedActionId: saved.id, closedActionType: saved.actionType, callerName: input.caller.name }).catch(() => undefined);
  return { action: saved, appliedSummary, draftReply: saved.draftReply };
}
