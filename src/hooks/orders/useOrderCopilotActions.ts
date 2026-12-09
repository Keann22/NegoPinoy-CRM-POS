'use client';

import { useCallback, useEffect, useState } from 'react';
import { notifyMessengerAiChanged } from '@/hooks/useMessengerAiActions';
import { useToast } from '@/hooks/use-toast';
import { computeOrderEditDelta } from '@/lib/messenger-ai/new-order-rules';
import type { OrderFormValues } from '@/lib/schemas/order';
import type { ShipHoldPrefill } from '@/components/dashboard/ship-holds/ship-hold-dialog';
import type { MessengerAiAction, OrderEditItemsPayload } from '@/types';
import type { OrderDialogPrefill } from '@/types/order-prefill.types';

export function useOrderCopilotActions({
  orderId,
  originalItems,
  searchParams,
  hasOrder,
  onOpenPayment,
  onOpenEditDialog,
}: {
  orderId: string;
  originalItems: Array<{ productId: string; productName: string; quantity: number }>;
  searchParams: { get: (k: string) => string | null };
  hasOrder: boolean;
  onOpenPayment: (actionId: string) => void;
  onOpenEditDialog: () => void;
}) {
  const { toast } = useToast();
  const [holdPrefill, setHoldPrefill] = useState<ShipHoldPrefill | null>(null);
  const [isHoldOpen, setIsHoldOpen] = useState(false);

  const [cancelTarget, setCancelTarget] = useState<{ actionId: string; reason: string } | null>(null);
  const [isCancelOpen, setIsCancelOpen] = useState(false);

  const [editPrefill, setEditPrefill] = useState<OrderDialogPrefill | null>(null);

  const openHoldFromCard = useCallback((card: MessengerAiAction) => {
    if (card.proposedPayload.kind !== 'order_hold_or_reschedule') return;
    const p = card.proposedPayload;
    setHoldPrefill({
      kind: p.holdKind,
      shipVia: p.shipVia,
      checkOn: p.checkOn,
      withOrderIds: p.withOrderIds,
      note: p.note,
      copilotActionId: card.id,
    });
    setIsHoldOpen(true);
  }, []);

  const openCancelFromCard = useCallback((card: MessengerAiAction) => {
    if (card.proposedPayload.kind !== 'order_cancel') return;
    setCancelTarget({ actionId: card.id, reason: card.proposedPayload.reason });
    setIsCancelOpen(true);
  }, []);

  const openEditFromCard = useCallback(
    async (card: MessengerAiAction) => {
      try {
        const res = await fetch('/api/messenger-ai/prepare-order', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ actionId: card.id }),
        });
        const data = (await res.json()) as { prefill?: OrderDialogPrefill; error?: string };
        if (!res.ok || !data.prefill) throw new Error(data.error || 'Could not load AI edit prefill');
        setEditPrefill(data.prefill);
        onOpenEditDialog();
      } catch (err) {
        toast({
          variant: 'destructive',
          title: 'Could not load AI edit prefill',
          description: err instanceof Error ? err.message : String(err),
        });
      }
    },
    [onOpenEditDialog, toast]
  );

  useEffect(() => {
    if (!hasOrder) return;
    const copilotId = searchParams.get('copilotAction');
    const holdId = searchParams.get('copilotHold');
    const cancelId = searchParams.get('copilotCancel');
    const editId = searchParams.get('copilotEdit');

    if (copilotId) {
      onOpenPayment(copilotId);
      window.history.replaceState(null, '', `/dashboard/orders/${orderId}`);
      return;
    }

    const actionId = holdId || cancelId || editId;
    if (!actionId) return;
    window.history.replaceState(null, '', `/dashboard/orders/${orderId}`);

    fetch(`/api/messenger-ai/for-order?orderId=${encodeURIComponent(orderId)}&actionId=${encodeURIComponent(actionId)}`, {
      cache: 'no-store',
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { selectedAction?: MessengerAiAction | null } | null) => {
        const card = data?.selectedAction;
        if (!card) return;
        if (holdId) openHoldFromCard(card);
        else if (cancelId) openCancelFromCard(card);
        else if (editId) void openEditFromCard(card);
      })
      .catch(() => undefined);
  }, [hasOrder, orderId, searchParams, onOpenPayment, openHoldFromCard, openCancelFromCard, openEditFromCard]);

  const handleEditOrderSaved = async (savedOrderId: string, values: OrderFormValues) => {
    if (!editPrefill?.copilotActionId) return;
    const deltaItems = computeOrderEditDelta(originalItems, values.orderItems, editPrefill.proposedItems);
    const finalPayload: OrderEditItemsPayload = {
      kind: 'order_edit_items',
      orderId: editPrefill.sourceWasNewOrder ? null : savedOrderId,
      createNewOrder: Boolean(editPrefill.sourceWasNewOrder),
      items: deltaItems,
      note: values.shippingDetails || null,
    };
    await fetch('/api/messenger-ai/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actionId: editPrefill.copilotActionId,
        verdict: 'correct',
        appliedVia: 'form',
        finalPayload,
        formResult: { orderId: savedOrderId, summary: `Edited order #${savedOrderId.slice(0, 7).toUpperCase()} via form` },
      }),
    }).catch(() => undefined);
    notifyMessengerAiChanged();
    setEditPrefill(null);
  };

  return {
    holdPrefill,
    isHoldOpen,
    setIsHoldOpen,
    cancelTarget,
    isCancelOpen,
    setIsCancelOpen,
    editPrefill,
    setEditPrefill,
    openHoldFromCard,
    openCancelFromCard,
    openEditFromCard,
    handleEditOrderSaved,
  };
}
