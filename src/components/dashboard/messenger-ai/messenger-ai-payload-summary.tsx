'use client';

import React from 'react';
import { AlertTriangle } from 'lucide-react';
import type { CopilotActionPayload } from '@/types';
import { MessengerAiPhase2Preview } from './messenger-ai-phase2-preview';

function shortIdLabel(orderId: string | null | undefined): string {
  return orderId ? `#${orderId.slice(0, 7).toUpperCase()}` : '';
}

/** Shown when the AI left the card without an order, so a later "Wrong order" edit makes sense. */
function NoOrderPicked() {
  return <div className="text-amber-700 dark:text-amber-300 font-medium">No order picked</div>;
}

export function MessengerAiPayloadSummary({
  payload,
  hasAttachment = false,
}: {
  payload: CopilotActionPayload;
  hasAttachment?: boolean;
}) {
  if (payload.kind === 'order_edit_items') {
    const targetLabel = payload.createNewOrder
      ? `Create New Order${payload.newOrderPaymentType ? ` (${payload.newOrderPaymentType})` : ''}`
      : payload.orderId
        ? `Edit order ${shortIdLabel(payload.orderId)}`
        : 'Edit order';
    return (
      <div className="space-y-1">
        <div className="font-semibold text-foreground">{targetLabel}</div>
        {!payload.createNewOrder && !payload.orderId && <NoOrderPicked />}
        {payload.items.map((it, idx) => (
          <div key={idx} className="flex items-center justify-between gap-2">
            <span>
              <strong className="uppercase text-[10px]">{it.op}:</strong> {it.quantity}× {it.productName}
              {it.replaceProductName ? ` (replaces ${it.replaceProductName})` : ''}
            </span>
            {it.unitPrice ? <span>₱{(it.unitPrice * it.quantity).toLocaleString()}</span> : null}
          </div>
        ))}
        {payload.note && <div className="text-muted-foreground">Note: {payload.note}</div>}
      </div>
    );
  }

  if (payload.kind === 'order_hold_or_reschedule') {
    const orderTag = shortIdLabel(payload.orderId);
    return (
      <div className="space-y-0.5">
        <div>
          {orderTag ? <>Order <strong>{orderTag}</strong> • </> : null}
          Hold <strong>{payload.holdKind}</strong> via <strong className="uppercase">{payload.shipVia}</strong> • Check again on <strong>{payload.checkOn}</strong>
          {payload.note ? ` — "${payload.note}"` : ''}
        </div>
        {!orderTag && <NoOrderPicked />}
        {payload.withOrderIds.length > 0 && (
          <div className="text-muted-foreground">
            With orders ({payload.withOrderIds.length}): {payload.withOrderIds.map((id) => shortIdLabel(id)).join(', ')}
          </div>
        )}
      </div>
    );
  }

  if (payload.kind === 'order_cancel') {
    const orderTag = shortIdLabel(payload.orderId);
    return (
      <div className="space-y-0.5">
        <div className="text-rose-700 dark:text-rose-300">
          Cancel {orderTag ? `order ${orderTag}` : 'order'} • Reason: {payload.reason}
        </div>
        {!orderTag && <NoOrderPicked />}
      </div>
    );
  }

  if (payload.kind === 'payment_proof') {
    const shareText = payload.shares.length > 0
      ? payload.shares.map((s) => `${shortIdLabel(s.orderId)} (₱${s.amount.toLocaleString()})`).join(', ')
      : payload.orderId
        ? shortIdLabel(payload.orderId)
        : null;
    return (
      <div className="space-y-0.5">
        <div>
          <strong>₱{payload.totalAmount.toLocaleString()}</strong> ({payload.paymentMethod})
          {payload.referenceNumber ? ` • Ref: ${payload.referenceNumber}` : ''}
        </div>
        {payload.receiverNote && (
          <div className="text-rose-600 font-semibold flex items-center gap-1">
            <AlertTriangle className="w-3 h-3 shrink-0" /> {payload.receiverNote}
          </div>
        )}
        {shareText ? (
          <div className="text-muted-foreground">
            {payload.shares.length > 0 ? `Applied to ${payload.shares.length} order(s): ` : 'Target order: '}
            {shareText}
          </div>
        ) : (
          <NoOrderPicked />
        )}
      </div>
    );
  }

  if (payload.kind === 'payment_promise') {
    const orderTag = shortIdLabel(payload.orderId);
    return (
      <div className="space-y-0.5">
        <div>
          {orderTag ? <>Order <strong>{orderTag}</strong> • </> : null}
          Follow up on <strong>{payload.promisedDate}</strong>
          {payload.promisedAmount ? ` (₱${payload.promisedAmount.toLocaleString()})` : ''} — {payload.note}
        </div>
        {!orderTag && <NoOrderPicked />}
      </div>
    );
  }

  return <MessengerAiPhase2Preview payload={payload} hasAttachment={hasAttachment} />;
}
