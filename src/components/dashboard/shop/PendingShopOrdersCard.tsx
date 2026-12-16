'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  ShoppingBag,
  XCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { useMessengerShopOrders } from '@/hooks/useMessengerShopOrders';
import type { MessengerShopOrder } from '@/types';

interface PendingShopOrdersCardProps {
  customerId?: string | null;
  psid?: string | null;
  statusFilter?: string;
  search?: string;
  compact?: boolean;
  onApproved?: (posOrderId: string) => void;
}

const peso = (n: number) => `₱${Math.round(n).toLocaleString('en-PH')}`;

function statusBadge(status: MessengerShopOrder['status']) {
  switch (status) {
    case 'customer_confirmed':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 className="h-3 w-3" /> Customer Confirmed
        </span>
      );
    case 'needs_attention':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-700 dark:text-rose-400">
          <AlertTriangle className="h-3 w-3" /> Needs Attention
        </span>
      );
    case 'converted':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-blue-500/15 px-2 py-0.5 text-[10px] font-bold text-blue-700 dark:text-blue-400">
          Converted to POS
        </span>
      );
    case 'cancelled':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-slate-500/15 px-2 py-0.5 text-[10px] font-bold text-slate-600">
          Cancelled
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-400">
          <Clock className="h-3 w-3" /> Awaiting Confirm
        </span>
      );
  }
}

export function PendingShopOrdersCard({
  customerId,
  psid,
  statusFilter = 'open',
  search,
  compact = false,
  onApproved,
}: PendingShopOrdersCardProps) {
  const { toast } = useToast();
  const [sendConfirmMsg, setSendConfirmMsg] = useState(true);
  const { orders, loading, error, busyId, approveOrder, cancelOrder } = useMessengerShopOrders({
    customerId,
    psid,
    status: statusFilter,
    search,
  });

  const handleApprove = async (
    order: MessengerShopOrder,
    acks: { ackSupplierFlags?: boolean; ackPriceChange?: boolean } = {}
  ) => {
    try {
      const res = await approveOrder(order.id, {
        ...acks,
        sendMessengerConfirmation: sendConfirmMsg,
      });
      toast({
        title: `POS Order #${res.shortId} created`,
        description: res.messengerSent
          ? 'Confirmation sent to customer in Messenger.'
          : res.messengerError
            ? `Order created, but Messenger send skipped: ${res.messengerError}`
            : 'Order converted from Messenger Cart.',
      });
      if (res.orderId) onApproved?.(res.orderId);
    } catch (err) {
      const e = err as Error & { status?: number };
      if (e.status === 409 && e.message.startsWith('NEEDS_FLAG_ACK:')) {
        const items = e.message.replace('NEEDS_FLAG_ACK:', '').trim();
        if (window.confirm(`Supplier flag alert on: ${items}\n\nCustomer knows and agrees to proceed?`)) {
          await handleApprove(order, { ...acks, ackSupplierFlags: true });
        }
        return;
      }
      if (e.status === 409 && e.message.startsWith('PRICE_CHANGED:')) {
        const detail = e.message.replace('PRICE_CHANGED:', '').trim();
        if (
          window.confirm(
            `Prices changed since the customer ordered ${order.orderCode}:\n${detail}\n\nCreate the order at today's prices? Tell the customer the new total first.`
          )
        ) {
          await handleApprove(order, { ...acks, ackPriceChange: true });
        }
        return;
      }
      toast({ title: 'Could not approve order', description: e.message, variant: 'destructive' });
    }
  };

  const handleCancel = async (order: MessengerShopOrder) => {
    const reason = window.prompt(`Reason for cancelling ${order.orderCode}?`, 'Customer cancelled');
    if (reason === null) return;
    try {
      await cancelOrder(order.id, reason);
      toast({ title: `${order.orderCode} cancelled` });
    } catch (err) {
      toast({
        title: 'Cancel failed',
        description: err instanceof Error ? err.message : 'Error',
        variant: 'destructive',
      });
    }
  };

  if (loading && orders.length === 0) {
    return (
      <div className="rounded-xl border border-border bg-muted/20 p-3 text-xs text-muted-foreground">
        Loading Messenger cart orders...
      </div>
    );
  }
  if (error) {
    return (
      <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
        {error}
      </div>
    );
  }
  if (orders.length === 0) {
    return compact ? null : (
      <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
        No Messenger cart orders match this filter.
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
          <ShoppingBag className="h-3.5 w-3.5 text-amber-600" />
          <span>Messenger Cart Orders ({orders.length})</span>
        </div>
        <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-muted-foreground">
          <input
            type="checkbox"
            checked={sendConfirmMsg}
            onChange={(e) => setSendConfirmMsg(e.target.checked)}
          />
          <span>Send Messenger confirm</span>
        </label>
      </div>

      {orders.map((order) => {
        const isOpen = ['pending_confirmation', 'customer_confirmed', 'needs_attention'].includes(
          order.status
        );
        const busy = busyId === order.id;

        return (
          <div
            key={order.id}
            className="rounded-xl border border-amber-200/80 bg-amber-50/30 dark:bg-amber-950/10 p-3 text-xs space-y-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="font-mono font-bold text-foreground">{order.orderCode}</span>
                {statusBadge(order.status)}
                <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold">
                  {order.paymentType}
                </span>
              </div>
              <span className="font-bold text-amber-700 dark:text-amber-400">
                {peso(order.estimatedTotal)}
              </span>
            </div>

            <div className="space-y-0.5 border-y border-border/50 py-1.5 text-[11px]">
              {order.items.map((it) => (
                <div key={it.productId} className="flex justify-between gap-2">
                  <span className="truncate">
                    {it.quantity}× {it.productName}
                  </span>
                  <span className="shrink-0 font-medium">{peso(it.lineTotal)}</span>
                </div>
              ))}
            </div>

            <div className="text-[11px] text-muted-foreground space-y-0.5">
              <div>
                <strong className="text-foreground">{order.receiverName}</strong> · {order.receiverPhone}
              </div>
              <div className="line-clamp-2">{order.deliveryAddress}</div>
              {order.customerReplyExcerpt && (
                <div className="italic text-emerald-700 dark:text-emerald-400">
                  Customer reply: &ldquo;{order.customerReplyExcerpt}&rdquo;
                </div>
              )}
              {order.verificationChecks.needsAttentionReasons.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {order.verificationChecks.needsAttentionReasons.map((r) => (
                    <span
                      key={r}
                      className="rounded bg-rose-500/10 px-1.5 py-0.5 text-[10px] font-medium text-rose-700 dark:text-rose-400"
                    >
                      {r}
                    </span>
                  ))}
                </div>
              )}
              {order.verificationChecks.suggestedAddToShortId && isOpen && (
                <div className="text-[10px] font-medium text-blue-700 dark:text-blue-400">
                  Note: Customer also has unpicked COD {order.verificationChecks.suggestedAddToShortId}
                </div>
              )}
            </div>

            {order.convertedOrderId && (
              <Link
                href={`/dashboard/orders/${order.convertedOrderId}`}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline"
              >
                <span>View POS Order #{order.convertedOrderId.slice(0, 7).toUpperCase()}</span>
                <ExternalLink className="h-3 w-3" />
              </Link>
            )}

            {isOpen && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  size="sm"
                  className="h-7 text-xs bg-emerald-600 hover:bg-emerald-700 text-white"
                  disabled={busy}
                  onClick={() => handleApprove(order)}
                >
                  <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
                  {busy ? 'Creating...' : 'Approve → Create POS Order'}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs text-rose-600"
                  disabled={busy}
                  onClick={() => handleCancel(order)}
                >
                  <XCircle className="mr-1 h-3.5 w-3.5" />
                  Cancel
                </Button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
