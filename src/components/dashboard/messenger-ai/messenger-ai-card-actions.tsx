'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Check, CheckCheck, Copy, ExternalLink, Pencil, PlusCircle, X } from 'lucide-react';
import { ruleTypeForAction } from '@/lib/messenger-ai/urgency';
import type {
  CopilotCardAudience,
  CopilotOpenOrderOption,
  HandledReason,
  MessengerAiAction,
  MessengerAiActionType,
} from '@/types';

/** Sales check-only mode (owner, 2026-12-04): every card except payment proofs for Sales, plus chatbot_escalation for everyone. */
export function isCheckOnlyCard(action: MessengerAiAction, audience: CopilotCardAudience): boolean {
  return action.actionType === 'chatbot_escalation' || (audience === 'sales' && action.actionType !== 'payment_proof');
}

/** Read-only order list for check-only cards: tap an order to handle it in the CRM. */
export function CheckOnlyOrderLinks({ orders }: { orders: CopilotOpenOrderOption[] }) {
  if (orders.length === 0) return null;
  return (
    <div className="min-w-0 border border-border/70 rounded-xl p-2.5 space-y-1.5 bg-background">
      <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
        {orders.length > 1 ? `Customer's open orders (${orders.length})` : "Customer's open order"}
      </div>
      <div className="space-y-1">
        {orders.map((o) => (
          <Link
            key={o.id}
            href={`/dashboard/orders/${o.id}`}
            className="min-w-0 flex items-start gap-2 p-1.5 rounded-lg border border-transparent hover:border-border hover:bg-muted/50 text-[11px]"
          >
            <ExternalLink className="w-3 h-3 mt-0.5 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-foreground break-words">
                {o.shortId} • {o.paymentMethod} • {o.status}
                {o.isPrinted ? ' (Printed)' : ''} • Bal ₱{o.balanceDue.toLocaleString()}
              </div>
              <div className="text-[10px] text-muted-foreground line-clamp-2 break-words">{o.itemsSummary}</div>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}

/** Draft reply with a Copy button. Owners see it on every card; Sales only on cancels (save the sale). */
export function CopilotReplyBox({ reply, title, tone = 'muted' }: { reply: string; title: string; tone?: 'muted' | 'save' }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(reply);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard permission denied: the text is still on screen to copy by hand.
    }
  };
  const box = tone === 'save' ? 'bg-amber-500/5 border-amber-500/30' : 'bg-muted/30 border-border/60';
  const label = tone === 'save' ? 'text-amber-800 dark:text-amber-300' : 'text-muted-foreground';
  return (
    <div className={`min-w-0 border rounded-xl p-2.5 space-y-1.5 ${box}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={`min-w-0 break-words text-[10px] font-bold uppercase tracking-wider ${label}`}>{title}</span>
        <button
          type="button"
          onClick={() => void copy()}
          className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-background hover:bg-muted border border-border text-[10px] font-semibold"
        >
          {copied ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
          <span>{copied ? 'Copied!' : 'Copy Reply'}</span>
        </button>
      </div>
      <p className="text-[11px] text-foreground whitespace-pre-wrap break-words leading-relaxed">{reply}</p>
    </div>
  );
}

/** Sales see the draft only on order_cancel, as a save-the-sale suggestion. */
export function CancelSalvageReplyBox({ action, audience }: { action: MessengerAiAction; audience: CopilotCardAudience }) {
  if (audience !== 'sales' || action.actionType !== 'order_cancel' || !action.draftReply) return null;
  return <CopilotReplyBox reply={action.draftReply} title="Suggested Reply — Try to Save the Sale" tone="save" />;
}

interface CardButtonsProps {
  action: MessengerAiAction;
  audience: CopilotCardAudience;
  busy: boolean;
  effectiveType?: MessengerAiActionType;
  targetOrderId?: string | null;
  onCreateNewOrder?: () => void;
  onApply: () => void;
  onEdit: () => void;
  onMarkDoneRight: () => void;
  onMarkWrong: () => void;
  onCloseAsHandled?: (reason: HandledReason) => void;
}

const BTN = 'inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all disabled:opacity-50';
const DONE_RIGHT = `${BTN} bg-background hover:bg-emerald-500/10 border border-emerald-500/40 text-emerald-700 dark:text-emerald-300`;
const WRONG = `${BTN} bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-rose-700 dark:text-rose-300`;

/**
 * Check-only (Sales, non-payment): Done — AI is right / Done — AI is wrong.
 * Payment proofs and owners: Apply (Payment) / Edit / Done — AI is right / Done — AI is wrong.
 */
export function MessengerAiCardButtons({ action, audience, busy, effectiveType, targetOrderId, onCreateNewOrder, onApply, onEdit, onMarkDoneRight, onMarkWrong, onCloseAsHandled }: CardButtonsProps) {
  const autoApplied = action.status === 'auto_applied_pending_check';
  const doneRight = (
    <button type="button" disabled={busy} onClick={onMarkDoneRight} className={`${DONE_RIGHT} flex-1 min-w-[140px]`}>
      <CheckCheck className="w-3.5 h-3.5" />
      <span>{busy ? 'Saving...' : 'Done — AI is right'}</span>
    </button>
  );
  const wrong = (
    <button type="button" disabled={busy} onClick={onMarkWrong} className={`${WRONG} flex-1 min-w-[140px]`}>
      <X className="w-3.5 h-3.5" />
      <span>{autoApplied ? 'Undo / Wrong' : 'Done — AI is wrong'}</span>
    </button>
  );

  // Payment cards never apply from the card (owner, 2026-12-09): always open the real Log Payment form.
  if (action.actionType === 'payment_proof') {
    return (
      <div className="space-y-2 pt-1">
        <div className="flex flex-wrap items-center gap-2">
          {targetOrderId ? (
            <a
              href={`/dashboard/orders/${targetOrderId}?copilotAction=${encodeURIComponent(action.id)}`}
              target="_blank"
              rel="noopener noreferrer"
              className={`${BTN} flex-1 min-w-[140px] bg-emerald-600 hover:bg-emerald-700 text-white`}
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Open order ↗</span>
            </a>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={onEdit}
              className={`${BTN} flex-1 min-w-[140px] bg-emerald-600 hover:bg-emerald-700 text-white`}
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Find order ↗</span>
            </button>
          )}
          {targetOrderId && (
            <button
              type="button"
              disabled={busy}
              onClick={onEdit}
              className={`${BTN} bg-background hover:bg-muted border border-border text-foreground`}
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>Other order</span>
            </button>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">{doneRight}{wrong}</div>
      </div>
    );
  }

  const ruleType = effectiveType ?? ruleTypeForAction(action);
  if (ruleType === 'order_create') {
    return (
      <div className="space-y-2 pt-1">
        {onCreateNewOrder && (
          <button
            type="button"
            disabled={busy}
            onClick={onCreateNewOrder}
            className={`${BTN} w-full bg-indigo-600 hover:bg-indigo-700 text-white`}
          >
            <PlusCircle className="w-3.5 h-3.5" />
            <span>Create order</span>
          </button>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">{doneRight}{wrong}</div>
      </div>
    );
  }

  const formQueryParam =
    action.actionType === 'order_hold_or_reschedule'
      ? 'copilotHold'
      : action.actionType === 'order_cancel'
        ? 'copilotCancel'
        : action.actionType === 'order_edit_items'
          ? 'copilotEdit'
          : null;
  if (formQueryParam) {
    return (
      <div className="space-y-2 pt-1">
        <div className="flex flex-wrap items-center gap-2">
          {targetOrderId ? (
            <a
              href={`/dashboard/orders/${targetOrderId}?${formQueryParam}=${encodeURIComponent(action.id)}`}
              target="_blank"
              rel="noopener noreferrer"
              className={`${BTN} flex-1 min-w-[140px] bg-blue-600 hover:bg-blue-700 text-white`}
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Open order ↗</span>
            </a>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={onEdit}
              className={`${BTN} flex-1 min-w-[140px] bg-blue-600 hover:bg-blue-700 text-white`}
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Find order ↗</span>
            </button>
          )}
          {targetOrderId && (
            <button
              type="button"
              disabled={busy}
              onClick={onEdit}
              className={`${BTN} bg-background hover:bg-muted border border-border text-foreground`}
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>Other order</span>
            </button>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">{doneRight}{wrong}</div>
      </div>
    );
  }

  if (action.actionType === 'chatbot_escalation') {
    const closeHandled = (reason: HandledReason) => {
      if (onCloseAsHandled) onCloseAsHandled(reason);
      else onMarkDoneRight();
    };
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
        <button
          type="button"
          disabled={busy}
          onClick={() => closeHandled('replied_to_customer')}
          className={`${DONE_RIGHT} flex-1 min-w-[140px]`}
        >
          <CheckCheck className="w-3.5 h-3.5" />
          <span>{busy ? 'Closing...' : 'Already Replied'}</span>
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => closeHandled('just_a_question')}
          className={`${BTN} bg-background hover:bg-muted border border-border text-muted-foreground flex-1 min-w-[140px]`}
        >
          <X className="w-3.5 h-3.5" />
          <span>No Reply Needed</span>
        </button>
      </div>
    );
  }

  if (isCheckOnlyCard(action, audience)) {
    return <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">{doneRight}{wrong}</div>;
  }

  return (
    <div className="space-y-2 pt-1">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={onApply}
          className={`${BTN} flex-1 min-w-[120px] bg-emerald-600 hover:bg-emerald-700 text-white`}
        >
          <Check className="w-3.5 h-3.5" />
          <span>{busy ? 'Applying...' : 'Apply'}</span>
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onEdit}
          className={`${BTN} bg-background hover:bg-muted border border-border text-foreground`}
        >
          <Pencil className="w-3.5 h-3.5" />
          <span>Edit</span>
        </button>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">{doneRight}{wrong}</div>
    </div>
  );
}
