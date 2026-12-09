'use client';

import React, { useState, useEffect } from 'react';
import { ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import type {
  CopilotActionPayload,
  CopilotOpenOrderOption,
  MessengerAiAction,
} from '@/types';
import { MessengerAiOrderSearch } from './messenger-ai-order-search';
import { MessengerAiPhase2EditFields } from './messenger-ai-phase2-edit-fields';

interface MessengerAiEditDialogProps {
  action: MessengerAiAction | null;
  initialPayload: CopilotActionPayload | null;
  open: boolean;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (payload: CopilotActionPayload) => Promise<void>;
}

export function MessengerAiEditDialog({
  action,
  initialPayload,
  open,
  busy,
  onOpenChange,
  onSave,
}: MessengerAiEditDialogProps) {
  const [draft, setDraft] = useState<CopilotActionPayload | null>(initialPayload);
  const [foundOrders, setFoundOrders] = useState<CopilotOpenOrderOption[]>([]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- resets the dialog when it opens on another card
    setDraft(initialPayload);
    setFoundOrders([]);
  }, [initialPayload, open]);

  if (!action || !draft) return null;
  const orders = action.openOrdersSnapshot || [];
  const paymentOrders = [...orders, ...foundOrders.filter((f) => !orders.some((o) => o.id === f.id))];
  const isFormOnlyOrderPicker =
    draft.kind === 'payment_proof' ||
    draft.kind === 'order_hold_or_reschedule' ||
    draft.kind === 'order_cancel' ||
    draft.kind === 'order_edit_items';
  const orderQueryParam: 'copilotAction' | 'copilotHold' | 'copilotCancel' | 'copilotEdit' =
    draft.kind === 'order_hold_or_reschedule'
      ? 'copilotHold'
      : draft.kind === 'order_cancel'
        ? 'copilotCancel'
        : draft.kind === 'order_edit_items'
          ? 'copilotEdit'
          : 'copilotAction';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isFormOnlyOrderPicker) return;
    await onSave(draft);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100vw-1.5rem)] max-w-lg max-h-[88dvh] overflow-y-auto overflow-x-hidden p-4 sm:p-6 rounded-xl">
        <DialogHeader>
          <DialogTitle>Edit AI Proposal — {action.customerName || 'Customer'}</DialogTitle>
          <DialogDescription>
            Adjust the fields below. Your correction teaches the AI for next time.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="min-w-0 space-y-4 text-xs">
          {/* Form-only order picker for Hold / Cancel / Edit */}
          {isFormOnlyOrderPicker && draft.kind !== 'payment_proof' && (
            <div className="space-y-2.5">
              <div className="font-semibold text-foreground">Pick the order to open pre-filled</div>
              {paymentOrders.length === 0 && (
                <div className="text-[11px] text-amber-700 dark:text-amber-300">
                  This chat&apos;s customer has no open orders. Find the order below.
                </div>
              )}
              {paymentOrders.map((o) => (
                <div key={o.id} className="flex items-center justify-between gap-2 border border-border rounded-lg p-2">
                  <div className="min-w-0 flex-1 truncate">
                    <strong>{o.shortId}</strong> ({o.paymentMethod} • {o.status} • Bal ₱{o.balanceDue.toLocaleString()})
                    {o.customerName ? <span className="text-muted-foreground"> • {o.customerName}</span> : null}
                  </div>
                  <a
                    href={`/dashboard/orders/${o.id}?${orderQueryParam}=${encodeURIComponent(action.id)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="shrink-0 inline-flex items-center gap-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white px-2.5 py-1 text-[11px] font-semibold"
                  >
                    <span>View order ↗</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              ))}
              <MessengerAiOrderSearch
                excludeIds={paymentOrders.map((o) => o.id)}
                copilotActionId={action.id}
                actionQueryParam={orderQueryParam}
                onPick={(o) => setFoundOrders((prev) => [...prev, o])}
              />
            </div>
          )}

          {/* Target Order Selector (Phase 2 non-form cards) */}
          {orders.length > 0 && !isFormOnlyOrderPicker && (
            <div className="space-y-1">
              <label className="font-semibold text-foreground">Target Order</label>
              <select
                value={draft.orderId || ''}
                onChange={(e) => setDraft({ ...draft, orderId: e.target.value || null })}
                className="w-full border border-input rounded-lg px-2.5 py-2 bg-background"
              >
                {orders.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.shortId} • {o.paymentMethod} • {o.status} (Bal ₱{o.balanceDue.toLocaleString()})
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Payment Proof Order Picker */}
          {draft.kind === 'payment_proof' && (
            <div className="space-y-2.5">
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-lg border border-border bg-muted/30 px-2.5 py-1.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Total Amount</div>
                  <div className="font-bold text-foreground">₱{draft.totalAmount.toLocaleString()}</div>
                </div>
                <div className="rounded-lg border border-border bg-muted/30 px-2.5 py-1.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Reference #</div>
                  <div className="font-semibold text-foreground truncate">{draft.referenceNumber || '—'}</div>
                </div>
              </div>
              <div className="text-[11px] text-muted-foreground">
                Amount and reference # can be adjusted inside Log Payment after clicking View order ↗.
              </div>
              <div className="space-y-1.5">
                <label className="font-semibold block">Order Shares</label>
                {paymentOrders.length === 0 && (
                  <div className="text-[11px] text-amber-700 dark:text-amber-300">
                    This chat&apos;s customer has no open orders. Find the order below.
                  </div>
                )}
                {paymentOrders.map((o) => {
                  const share = draft.shares.find((s) => s.orderId === o.id)?.amount ?? 0;
                  return (
                    <div key={o.id} className="flex items-center justify-between gap-2 border border-border rounded-lg p-2">
                      <div className="min-w-0 flex-1 truncate">
                        <strong>{o.shortId}</strong> ({o.paymentMethod} • Bal ₱{o.balanceDue.toLocaleString()})
                        {o.customerName ? <span className="text-muted-foreground"> • {o.customerName}</span> : null}
                        {share > 0 ? <span className="text-emerald-700 dark:text-emerald-300"> · ₱{share.toLocaleString()}</span> : null}
                      </div>
                      <a
                        href={`/dashboard/orders/${o.id}?copilotAction=${encodeURIComponent(action.id)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="shrink-0 inline-flex items-center gap-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-1 text-[11px] font-semibold"
                      >
                        <span>View order ↗</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  );
                })}
                <MessengerAiOrderSearch
                  excludeIds={paymentOrders.map((o) => o.id)}
                  copilotActionId={action.id}
                  onPick={(o) => {
                    setFoundOrders((prev) => [...prev, o]);
                    // First order picked takes the whole amount; staff can split it after.
                    if (draft.shares.length === 0 && draft.totalAmount > 0) {
                      setDraft({ ...draft, orderId: o.id, shares: [{ orderId: o.id, amount: draft.totalAmount }] });
                    }
                  }}
                />
                {draft.shares.some((s) => {
                  const ord = paymentOrders.find((o) => o.id === s.orderId);
                  return Boolean(ord && ord.balanceDue <= 0);
                }) && (
                  <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-800 dark:text-amber-300">
                    This order already has ₱0 balance. If this payment was already logged earlier, click Cancel and tap &apos;Done — AI is right&apos; instead — saving here will add store credit.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Edit Payment Promise */}
          {draft.kind === 'payment_promise' && (
            <div className="space-y-2.5">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="font-semibold block mb-1">Promised Date</label>
                  <Input
                    type="date"
                    value={draft.promisedDate}
                    onChange={(e) => setDraft({ ...draft, promisedDate: e.target.value })}
                    className="h-8 text-xs"
                  />
                </div>
                <div>
                  <label className="font-semibold block mb-1">Promised Amount (₱)</label>
                  <Input
                    type="number"
                    value={draft.promisedAmount || ''}
                    onChange={(e) => setDraft({ ...draft, promisedAmount: Number(e.target.value) || null })}
                    className="h-8 text-xs"
                  />
                </div>
              </div>
              <div>
                <label className="font-semibold block mb-1">Note</label>
                <Input
                  value={draft.note}
                  onChange={(e) => setDraft({ ...draft, note: e.target.value })}
                  className="h-8 text-xs"
                />
              </div>
            </div>
          )}

          {/* Phase 2 Actions */}
          <MessengerAiPhase2EditFields draft={draft} orders={orders} setDraft={setDraft} />

          <DialogFooter>
            {isFormOnlyOrderPicker ? (
              <div className="flex w-full items-center justify-between gap-2">
                <span className="text-[11px] text-muted-foreground">
                  Click View order ↗ to open the form pre-filled.
                </span>
                <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
              </div>
            ) : (
              <>
                <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
                <Button type="submit" disabled={busy}>
                  {busy ? 'Saving...' : 'Save & Apply Correction'}
                </Button>
              </>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
