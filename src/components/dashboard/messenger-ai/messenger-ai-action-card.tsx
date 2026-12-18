'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { CheckCircle2, Clock, ExternalLink, AlertTriangle, Sparkles, Siren } from 'lucide-react';
import {
  ACTION_TYPE_META,
  type CopilotActionPayload,
  type CopilotCardAudience,
  type HandledReason,
  type MessengerAiAction,
} from '@/types';
import { evaluateCopilotUrgency, ruleTypeForAction } from '@/lib/messenger-ai/urgency';
import { formatCardAge, formatManilaDateTime } from '@/lib/messenger-ai/card-age';
import {
  CancelSalvageReplyBox,
  CheckOnlyOrderLinks,
  CopilotReplyBox,
  isCheckOnlyCard,
  MessengerAiCardButtons,
} from './messenger-ai-card-actions';
import { MessengerAiPhotoPreview } from './messenger-ai-photo-preview';
import { CardGuardNote } from './card-guard-note';
import { MessengerAiClaimBanner } from './messenger-ai-claim-banner';
import { MessengerAiPhase2Preview } from './messenger-ai-phase2-preview';
import { CopilotEscalationReplyBox } from './copilot-escalation-reply-box';
import { CopilotHandoffPanel, PendingHandoffList } from './copilot-handoff-panel';

interface MessengerAiActionCardProps {
  action: MessengerAiAction;
  busy: boolean;
  foldedBusy?: boolean;
  /** 'sales' = check-only on non-payment cards, no Draft Reply (except cancel). 'owner' = full card. */
  audience?: CopilotCardAudience;
  pendingEditCard?: MessengerAiAction;
  onJumpToEdits?: () => void;
  onConfirm: (payload: CopilotActionPayload) => void;
  onEdit: (currentPayload: CopilotActionPayload) => void;
  onReject: () => void;
  onMarkDoneRight: () => void;
  onCloseAsHandled?: (reason: HandledReason, opts?: { silent?: boolean }) => Promise<void> | void;
  onHandBackFolded?: (handoffCardId: string, reason: HandledReason) => void;
  onOpenChat?: () => void;
  onCreateNewOrder?: () => void;
}

export function MessengerAiActionCard({
  action,
  busy,
  foldedBusy = false,
  audience = 'sales',
  pendingEditCard,
  onJumpToEdits,
  onConfirm,
  onEdit,
  onReject,
  onMarkDoneRight,
  onCloseAsHandled,
  onHandBackFolded,
  onOpenChat,
  onCreateNewOrder,
}: MessengerAiActionCardProps) {
  const [payload, setPayload] = useState<CopilotActionPayload>(action.proposedPayload);
  const [repliedHere, setRepliedHere] = useState(false);
  const checkOnly = isCheckOnlyCard(action, audience);
  const urgency = evaluateCopilotUrgency(action);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- resets the edits when a different card is shown
    setPayload(action.proposedPayload);
  }, [action.id, action.proposedPayload]);

  const effectiveType = ruleTypeForAction({
    actionType: action.actionType,
    orderId: 'orderId' in payload ? payload.orderId : action.orderId,
    proposedPayload: payload,
  });
  const formBacked = ['payment_proof', 'order_create', 'order_edit_items', 'order_hold_or_reschedule', 'order_cancel'].includes(effectiveType);
  const meta = ACTION_TYPE_META[effectiveType] || ACTION_TYPE_META.order_edit_items;
  const confPct = Math.round(action.confidence * 100);
  const createdLabel = formatManilaDateTime(action.createdAt);
  const age = formatCardAge(action.createdAt);
  const ageBadgeClass =
    age?.tone === 'rose'
      ? 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/25 font-semibold'
      : age?.tone === 'amber'
        ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25 font-semibold'
        : 'bg-muted/60 text-muted-foreground border-border/70 font-medium';
  const openOrders = action.openOrdersSnapshot || [];
  const paymentTargetOrderId =
    payload.kind === 'payment_proof'
      ? payload.orderId || payload.shares[0]?.orderId || (openOrders.length === 1 ? openOrders[0].id : null)
      : payload.kind === 'order_edit_items' && payload.createNewOrder
        ? null
        : 'orderId' in payload
          ? payload.orderId || (openOrders.length === 1 ? openOrders[0].id : null)
          : null;
  const showOrderSwitcher =
    openOrders.length >= 2 ||
    payload.kind === 'order_edit_items' ||
    (payload.kind === 'payment_proof' && payload.shares.length === 0);

  const switchTargetOrder = (orderId: string | null, createNewOrder = false) => {
    if (payload.kind === 'order_edit_items') {
      setPayload({ ...payload, orderId, createNewOrder });
    } else if (payload.kind === 'bus_shipping_request') {
      setPayload({ ...payload, orderId, orderIds: orderId ? [orderId] : [] });
    } else if (payload.kind === 'payment_proof') {
      const amt = payload.totalAmount || 0;
      setPayload({
        ...payload,
        orderId,
        shares: orderId && amt > 0 ? [{ orderId, amount: amt }] : payload.shares,
      });
    } else {
      setPayload({ ...payload, orderId });
    }
  };

  return (
    <div className="min-w-0 overflow-hidden border border-border rounded-2xl bg-card p-3 sm:p-4 space-y-2.5 sm:space-y-3 text-xs shadow-2xs">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1 min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${meta.badgeClass}`}>
              {meta.shortLabel}
            </span>
            <span className="font-bold text-sm text-foreground truncate">
              {action.customerName || `Chat ${action.psid.slice(-4)}`}
            </span>
            <span className="text-[10px] text-muted-foreground">({confPct}% conf.)</span>
            {urgency.isUrgent && (
              <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-600 text-white">
                <Siren className="w-3 h-3" /> Urgent · {urgency.reason}
              </span>
            )}
            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">
              {effectiveType === 'payment_proof'
                ? 'Opens Log Payment'
                : effectiveType === 'order_create'
                  ? 'Opens New Order'
                  : effectiveType === 'order_hold_or_reschedule'
                    ? 'Opens Ship Hold'
                    : effectiveType === 'order_cancel'
                      ? 'Opens Cancel Form'
                      : effectiveType === 'order_edit_items'
                        ? 'Opens Edit Order'
                        : effectiveType === 'chatbot_escalation'
                          ? 'Reply Needed'
                          : checkOnly
                            ? 'Check Only'
                            : action.status === 'auto_applied_pending_check'
                              ? 'Auto-Applied (Check / Undo)'
                              : 'Approval First'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border ${ageBadgeClass}`}>
              <Clock className="w-3 h-3 shrink-0" />
              <span>
                {createdLabel}
                {age ? ` · ${age.label}` : ''}
              </span>
            </span>
            {audience === 'owner' && action.assigneeName && (
              <span className="text-muted-foreground">• {action.assigneeName}</span>
            )}
          </div>
          <div className="text-[11px] font-medium text-foreground/90 break-words">{action.summaryTaglish}</div>
        </div>

        <Link
          href={`/dashboard/chat?psid=${encodeURIComponent(action.psid)}`}
          onClick={onOpenChat}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-muted/70 hover:bg-muted border border-border text-[11px] font-semibold shrink-0"
        >
          <span>Open Chat</span>
          <ExternalLink className="w-3 h-3" />
        </Link>
      </div>

      {audience === 'sales' && action.needsOwner && <MessengerAiClaimBanner action={action} />}

      <CardGuardNote action={action} />

      {/* Chat Excerpt + Optional Photo */}
      <div className="bg-muted/40 border border-border/60 rounded-xl p-2.5 space-y-2">
        <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
          Customer Message Burst
        </div>
        <p className="text-[11px] text-foreground whitespace-pre-wrap break-words leading-relaxed">
          &ldquo;{action.chatExcerpt}&rdquo;
        </p>
        {action.attachmentUrl && <MessengerAiPhotoPreview url={action.attachmentUrl} />}
      </div>

      {checkOnly && !formBacked && <CheckOnlyOrderLinks orders={openOrders} />}

      {/* Multi-Order 1-Tap Switcher (form-backed cards and owners) */}
      {(!checkOnly || formBacked) && showOrderSwitcher && openOrders.length > 0 && (
        <div className="min-w-0 border border-border/70 rounded-xl p-2.5 space-y-1.5 bg-background">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
              {action.ambiguousOrder && <AlertTriangle className="w-3 h-3 text-amber-500" />}
              {openOrders.length > 1 ? `Customer has ${openOrders.length} open orders — pick target:` : 'Target Order:'}
            </span>
          </div>
          <div className="space-y-1">
            {openOrders.map((o) => {
              const selectedOrderId =
                payload.kind === 'payment_proof'
                  ? payload.orderId || (payload.shares.length === 1 ? payload.shares[0]?.orderId ?? null : null)
                  : 'orderId' in payload
                    ? payload.orderId
                    : null;
              const selected =
                (payload.kind !== 'order_edit_items' || !payload.createNewOrder) &&
                selectedOrderId === o.id;
              return (
                <label
                  key={o.id}
                  className={`min-w-0 flex items-start gap-2 p-1.5 rounded-lg border cursor-pointer text-[11px] transition-colors ${
                    selected ? 'bg-blue-500/10 border-blue-500/40' : 'border-transparent hover:bg-muted/50'
                  }`}
                >
                  <input
                    type="radio"
                    name={`order-${action.id}`}
                    checked={selected}
                    onChange={() => switchTargetOrder(o.id, false)}
                    className="mt-0.5 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-foreground break-words">
                      {o.shortId} • {o.paymentMethod} • {o.status}
                      {o.isPrinted ? ' (Printed)' : ''} • Bal ₱{o.balanceDue.toLocaleString()}
                    </div>
                    <div className="text-[10px] text-muted-foreground line-clamp-2 break-words">{o.itemsSummary}</div>
                  </div>
                </label>
              );
            })}
            {payload.kind === 'order_edit_items' && (
              <label
                className={`flex items-center gap-2 p-1.5 rounded-lg border cursor-pointer text-[11px] transition-colors ${
                  payload.createNewOrder ? 'bg-emerald-500/10 border-emerald-500/40' : 'border-transparent hover:bg-muted/50'
                }`}
              >
                <input
                  type="radio"
                  name={`order-${action.id}`}
                  checked={payload.createNewOrder}
                  onChange={() => switchTargetOrder(null, true)}
                />
                <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                  + Create New Order instead
                </span>
              </label>
            )}
          </div>
        </div>
      )}

      {/* Proposed Change Preview */}
      <div className="min-w-0 break-words bg-blue-500/5 border border-blue-500/20 rounded-xl p-2.5 space-y-1 text-[11px]">
        <div className="text-[10px] font-bold uppercase tracking-wider text-blue-700 dark:text-blue-300 flex items-center gap-1">
          <Sparkles className="w-3 h-3" /> {checkOnly ? 'AI Spotted — Please Check' : 'Proposed CRM Action'}
        </div>
        {payload.kind === 'order_edit_items' && (
          <div className="space-y-1">
            {payload.items.map((it, idx) => (
              <div key={idx} className="flex items-center justify-between gap-2">
                <span>
                  <strong className="uppercase text-[10px]">{it.op}:</strong> {it.quantity}× {it.productName}
                  {it.replaceProductName ? ` (replaces ${it.replaceProductName})` : ''}
                  {!it.productId && it.op !== 'remove' && (
                    <span className="text-amber-600 font-semibold"> [Pick variant in form]</span>
                  )}
                </span>
                {it.unitPrice ? <span>₱{(it.unitPrice * it.quantity).toLocaleString()}</span> : null}
              </div>
            ))}
          </div>
        )}
        {payload.kind === 'order_hold_or_reschedule' && (
          <div>
            Hold <strong>{payload.holdKind}</strong> via <strong className="uppercase">{payload.shipVia}</strong> • Check again on <strong>{payload.checkOn}</strong>
            {payload.note ? ` — "${payload.note}"` : ''}
          </div>
        )}
        {payload.kind === 'order_cancel' && (
          <div className="text-rose-700 dark:text-rose-300">
            Cancel order • Reason: {payload.reason}
          </div>
        )}
        {payload.kind === 'payment_proof' && (
          <div className="space-y-0.5">
            <div>
              <strong>₱{payload.totalAmount.toLocaleString()}</strong> ({payload.paymentMethod})
              {payload.referenceNumber ? ` • Ref: ${payload.referenceNumber}` : ''}
            </div>
            {payload.receiverNote && (
              <div
                className={`font-semibold flex items-center gap-1 ${
                  payload.receiverVerified === true
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-rose-600'
                }`}
              >
                {payload.receiverVerified === true ? (
                  <CheckCircle2 className="w-3 h-3 shrink-0" />
                ) : (
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                )}
                <span>{payload.receiverNote}</span>
              </div>
            )}
            {payload.shares.length === 0 && (
              pendingEditCard ? (
                <div className="mt-1 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-1.5 text-indigo-800 dark:text-indigo-200 font-medium">
                  <span className="flex-1 min-w-0">
                    {ruleTypeForAction(pendingEditCard) === 'order_create'
                      ? `New order card pending in New Orders (${pendingEditCard.summaryTaglish}) — create that order first, then attach this payment.`
                      : `Order edit card pending in Edits (${pendingEditCard.summaryTaglish}) — review that edit first, then attach this payment.`}
                  </span>
                  {onJumpToEdits && (
                    <button
                      type="button"
                      onClick={onJumpToEdits}
                      className="shrink-0 rounded-md border border-indigo-500/40 bg-background px-2 py-0.5 text-[10px] font-semibold hover:bg-indigo-500/10"
                    >
                      {ruleTypeForAction(pendingEditCard) === 'order_create' ? 'View New Orders' : 'View Edits'}
                    </button>
                  )}
                </div>
              ) : openOrders.length > 0 ? (
                <div className="text-amber-700 dark:text-amber-300 font-semibold flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3 shrink-0" /> Pick which order this payment belongs to above (or split across orders inside Log Payment).
                </div>
              ) : (
                <div className="text-amber-700 dark:text-amber-300 font-semibold flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3 shrink-0" /> 0 open orders on this Messenger profile — customer may be under a different real name in CRM (tap Find order ↗ to search by real name or order #), or Sales hasn&apos;t encoded the order yet.
                </div>
              )
            )}
            {payload.shares.length > 0 && (
              <div className="text-muted-foreground">
                Applied to {payload.shares.length} order(s):{' '}
                {payload.shares.map((s) => `#${s.orderId.slice(0, 7).toUpperCase()} (₱${s.amount.toLocaleString()})`).join(', ')}
              </div>
            )}
          </div>
        )}
        {payload.kind === 'payment_promise' && (
          <div>
            Follow up on <strong>{payload.promisedDate}</strong>
            {payload.promisedAmount ? ` (₱${payload.promisedAmount.toLocaleString()})` : ''} — {payload.note}
          </div>
        )}
        <MessengerAiPhase2Preview payload={payload} hasAttachment={Boolean(action.attachmentUrl)} />
        <div className="text-[10px] text-muted-foreground pt-0.5 break-words">AI note: {action.aiReasoning}</div>
      </div>

      {/* Draft Reply: owners always; Sales only the save-the-sale reply on cancels (D2) */}
      {payload.kind === 'chatbot_escalation' && (
        <>
          {(action.pendingHandoffItems?.length ?? 0) > 0 && (
            <PendingHandoffList items={action.pendingHandoffItems!} />
          )}
          <CopilotEscalationReplyBox
            psid={action.psid}
            customerName={action.customerName}
            chatbotReplyId={payload.chatbotReplyId}
            audience={audience}
            unvettedDraft={payload.suggestedReply ?? action.draftReply}
            disabled={busy}
            onSent={() => setRepliedHere(true)}
          />
        </>
      )}
      {audience === 'owner' && action.draftReply && payload.kind !== 'chatbot_escalation' && (
        <CopilotReplyBox reply={action.draftReply} title="Draft Reply (copy & send in Business Suite)" />
      )}
      <CancelSalvageReplyBox action={action} audience={audience} />

      <MessengerAiCardButtons
        action={action}
        audience={audience}
        busy={busy}
        effectiveType={effectiveType}
        targetOrderId={paymentTargetOrderId}
        onCreateNewOrder={onCreateNewOrder}
        onApply={() => onConfirm(payload)}
        onEdit={() => onEdit(payload)}
        onMarkDoneRight={onMarkDoneRight}
        onMarkWrong={onReject}
        onCloseAsHandled={(reason) => void onCloseAsHandled?.(reason)}
        repliedHere={repliedHere}
      />

      {action.foldedHandoff && onHandBackFolded && (
        <CopilotHandoffPanel
          psid={action.psid}
          customerName={action.customerName}
          hostActionType={effectiveType}
          foldedHandoff={action.foldedHandoff}
          audience={audience}
          busy={foldedBusy}
          onChooseHandBack={onHandBackFolded}
        />
      )}
    </div>
  );
}
