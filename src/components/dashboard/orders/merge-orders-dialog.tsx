'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, CheckCircle2, Loader2, Merge } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { useReprintOrders } from '@/hooks/useReprintOrders';
import { useMergeCandidatesMeta } from '@/hooks/orders/useMergeCandidatesMeta';
import { MergeOrdersResultView } from './merge-orders-result-view';
import { MergeOrdersSummary, MergeOrdersWarnings } from './merge-orders-warnings';
import {
  chooseDefaultTargetOrder,
  formatPeso,
  MERGE_PAYMENT_METHODS,
  pickDefaultStageSelection,
  shortCodeOf,
  UNPICKED_MERGE_STATUSES,
  validateOrdersForMerge,
} from '@/lib/services/orders/order-merge-rules';
import type { MergeCandidateOrder, MergeOrdersResponse, MergePaymentMethod } from '@/types/order-merge.types';

interface MergeOrdersDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orders: MergeCandidateOrder[];
  onMerged: (result?: MergeOrdersResponse) => void;
  /** When true (e.g. Customer Detail / Order Detail), user can tick which 2+ orders to merge. */
  selectableMode?: boolean;
  /** Optional pre-selected order IDs when opening in selectableMode. */
  initialSelectedIds?: string[];
  /** Optional preferred surviving order ID when opening. */
  initialTargetId?: string;
}

export function MergeOrdersDialog({
  open,
  onOpenChange,
  orders,
  onMerged,
  selectableMode = false,
  initialSelectedIds,
  initialTargetId,
}: MergeOrdersDialogProps) {
  const router = useRouter();
  const { toast } = useToast();
  const { reprint, busy: printBusy, printView } = useReprintOrders();

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectionManuallyEdited, setSelectionManuallyEdited] = useState(false);
  const [targetOrderId, setTargetOrderId] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<MergePaymentMethod>('COD');
  const [paymentManuallyPicked, setPaymentManuallyPicked] = useState(false);
  const [installmentMonths, setInstallmentMonths] = useState<string>('3');
  const [monthsManuallyEdited, setMonthsManuallyEdited] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<MergeOrdersResponse | null>(null);
  const wasOpenRef = useRef(false);

  const orderIds = useMemo(() => orders.map((o) => o.id), [orders]);
  const metaMap = useMergeCandidatesMeta(open, orderIds);

  const enrichedOrders = useMemo<MergeCandidateOrder[]>(
    () =>
      orders.map((o) => {
        const meta = metaMap.get(o.id);
        if (!meta) return o;
        const isUnpickedStatus = UNPICKED_MERGE_STATUSES.includes(o.orderStatus);
        return {
          ...o,
          itemCount: meta.itemCount,
          hasOpenIssues: o.hasOpenIssues || meta.hasOpenIssues,
          hasPackedItems: o.hasPackedItems || (isUnpickedStatus && meta.hasPackedItems),
          hasPartiallyPackedItems:
            o.hasPartiallyPackedItems || (isUnpickedStatus && meta.hasPartiallyPackedItems),
        };
      }),
    [orders, metaMap]
  );

  const activeOrders = useMemo(() => {
    if (!selectableMode) return enrichedOrders;
    const set = new Set(selectedIds);
    return enrichedOrders.filter((o) => set.has(o.id));
  }, [enrichedOrders, selectableMode, selectedIds]);

  const validation = useMemo(
    () => validateOrdersForMerge(activeOrders, targetOrderId),
    [activeOrders, targetOrderId]
  );

  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!open) {
      setResult(null);
      return;
    }
    if (!justOpened) return;

    const initialSel =
      selectableMode && initialSelectedIds && initialSelectedIds.length > 0
        ? initialSelectedIds.filter((id) => enrichedOrders.some((o) => o.id === id))
        : selectableMode
          ? pickDefaultStageSelection(enrichedOrders, initialTargetId)
          : enrichedOrders.map((o) => o.id);
    setSelectedIds(initialSel);
    setSelectionManuallyEdited(false);

    const activeInit = selectableMode
      ? enrichedOrders.filter((o) => initialSel.includes(o.id))
      : enrichedOrders;
    const defaultTarget =
      initialTargetId && activeInit.some((o) => o.id === initialTargetId)
        ? initialTargetId
        : chooseDefaultTargetOrder(activeInit);
    setTargetOrderId(defaultTarget);

    const v = validateOrdersForMerge(activeInit, defaultTarget);
    setPaymentMethod(v.suggestedPaymentMethod);
    setPaymentManuallyPicked(false);
    setInstallmentMonths(String(v.defaultInstallmentMonths));
    setMonthsManuallyEdited(false);
    setResult(null);
  }, [open, enrichedOrders, selectableMode, initialSelectedIds, initialTargetId]);

  useEffect(() => {
    if (!open || result || !selectableMode || selectionManuallyEdited || (initialSelectedIds && initialSelectedIds.length > 0)) {
      return;
    }
    if (metaMap.size === 0) return;
    setSelectedIds(pickDefaultStageSelection(enrichedOrders, initialTargetId));
  }, [open, result, selectableMode, selectionManuallyEdited, initialSelectedIds, metaMap, enrichedOrders, initialTargetId]);

  useEffect(() => {
    if (!open || result) return;
    if (!activeOrders.some((o) => o.id === targetOrderId)) {
      setTargetOrderId(chooseDefaultTargetOrder(activeOrders));
    }
  }, [activeOrders, open, result, targetOrderId]);

  useEffect(() => {
    if (!open || result || paymentManuallyPicked) return;
    setPaymentMethod(validation.suggestedPaymentMethod);
  }, [open, result, paymentManuallyPicked, validation.suggestedPaymentMethod]);

  useEffect(() => {
    if (!open || result || monthsManuallyEdited) return;
    setInstallmentMonths(String(validation.defaultInstallmentMonths));
  }, [open, result, monthsManuallyEdited, validation.defaultInstallmentMonths]);

  const closeDialog = (navigateToTarget?: boolean) => {
    const completedResult = result;
    onOpenChange(false);
    if (completedResult) {
      onMerged(completedResult);
      if (navigateToTarget) {
        router.push(`/dashboard/orders/${completedResult.targetOrderId}`);
      }
    }
  };

  const toggleOrder = (id: string, checked: boolean) => {
    setSelectionManuallyEdited(true);
    setSelectedIds((prev) => (checked ? [...prev, id] : prev.filter((x) => x !== id)));
  };

  const handleSubmit = async () => {
    if (!validation.ok || !targetOrderId || submitting) return;
    const sourceOrderIds = activeOrders.map((o) => o.id).filter((id) => id !== targetOrderId);
    if (sourceOrderIds.length === 0) return;

    const parsedMonths = paymentMethod === 'Installment' ? Number(installmentMonths) : null;
    if (paymentMethod === 'Installment' && (!Number.isInteger(parsedMonths) || (parsedMonths ?? 0) < 1 || (parsedMonths ?? 0) > 60)) {
      toast({
        variant: 'destructive',
        title: 'Invalid installment months',
        description: 'Enter a whole number between 1 and 60.',
      });
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/orders/merge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetOrderId,
          sourceOrderIds,
          paymentMethod,
          installmentMonths: parsedMonths,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to merge orders.');

      setResult(json as MergeOrdersResponse);
      toast({
        title: `Merged into #${json.targetShortId}`,
        description: `${sourceOrderIds.length} order(s) combined cleanly.`,
      });
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Merge failed',
        description: err instanceof Error ? err.message : 'Could not merge orders.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handlePrintCombined = async () => {
    if (!result) return;
    const changesMap = result.itemChanges?.length ? { [result.targetOrderId]: result.itemChanges } : {};
    await reprint([result.targetOrderId], changesMap, {
      confirmClear: {
        count: 1,
        title: result.needsReprintAlert ? 'Did the reprint finish?' : 'Did the combined form print?',
        description: result.needsReprintAlert
          ? 'Mark this changed order as reprinted and clear it from the list? If printing failed or you cancelled, choose "Keep in list".'
          : 'Mark this combined order as printed? If printing failed or you cancelled, choose "Keep unprinted".',
        confirmLabel: result.needsReprintAlert ? 'Yes, mark as reprinted' : 'Yes, mark as printed',
        cancelLabel: result.needsReprintAlert ? 'Keep in list' : 'Keep unprinted',
        onConfirm: async () => {
          const r = await fetch('/api/orders/changes', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ orderIds: [result.targetOrderId], how: 'reprinted' }),
          });
          if (!r.ok) throw new Error('Could not mark order as reprinted');
        },
      },
    });
  };

  return (
    <>
      {printView}
      <Dialog
        open={open}
        onOpenChange={(v) => {
          if (submitting) return;
          if (!v) closeDialog(false);
          else onOpenChange(true);
        }}
      >
        <DialogContent className="sm:max-w-[580px] max-h-[90vh] flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {result ? <CheckCircle2 className="h-5 w-5 text-emerald-600" /> : <Merge className="h-5 w-5" />}
              {result ? `Merged into #${result.targetShortId}` : 'Merge Orders for Combined Shipping'}
            </DialogTitle>
            <DialogDescription>
              {result
                ? 'Items and payments are now on one order with one QR code. Print the combined sheet for the warehouse.'
                : 'Combines items and moves payments directly onto one surviving order without bouncing through Store Credit.'}
            </DialogDescription>
          </DialogHeader>

          {result ? (
            <MergeOrdersResultView
              result={result}
              printBusy={printBusy}
              onPrintCombined={handlePrintCombined}
              onOpenOrder={() => closeDialog(true)}
              onDone={() => closeDialog(false)}
            />
          ) : (
            <>
              <div className="space-y-4 py-2 overflow-y-auto flex-1 pr-1 text-sm">
                <div className="space-y-2">
                  <Label>{selectableMode ? 'Orders to combine' : `Selected orders (${enrichedOrders.length})`}</Label>
                  <div className="rounded-md border divide-y max-h-[190px] overflow-y-auto">
                    {enrichedOrders.map((o) => {
                      const checked = !selectableMode || selectedIds.includes(o.id);
                      const isTarget = o.id === targetOrderId && checked;
                      return (
                        <div key={o.id} className="flex items-center gap-3 px-3 py-2">
                          {selectableMode && (
                            <Checkbox
                              checked={checked}
                              onCheckedChange={(c) => toggleOrder(o.id, !!c)}
                              aria-label={`Include order ${shortCodeOf(o.id)}`}
                            />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-mono font-semibold text-xs">#{shortCodeOf(o.id)}</span>
                              <Badge variant="secondary" className="text-[10px] px-1.5 py-0">{o.orderStatus}</Badge>
                              <span className="text-xs text-muted-foreground">{o.paymentType}</span>
                              {o.itemCount != null && (
                                <span className="text-[11px] text-muted-foreground">· {o.itemCount} pc(s)</span>
                              )}
                              {isTarget && (
                                <Badge className="text-[10px] px-1.5 py-0 bg-primary/15 text-primary hover:bg-primary/15">
                                  Keep
                                </Badge>
                              )}
                            </div>
                            <div className="text-xs text-muted-foreground truncate">
                              {o.customerName || 'Customer'} · Total {formatPeso(o.totalAmount)} · Paid {formatPeso(o.amountPaid)}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {!validation.ok && (
                  <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive space-y-1">
                    {validation.errors.map((err, idx) => (
                      <div key={idx} className="flex items-start gap-2">
                        <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                        <span>{err}</span>
                      </div>
                    ))}
                  </div>
                )}

                {validation.ok && (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <Label>Keep this Order # &amp; QR code</Label>
                        <Select value={targetOrderId} onValueChange={setTargetOrderId}>
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {activeOrders.map((o) => (
                              <SelectItem key={o.id} value={o.id}>
                                #{shortCodeOf(o.id)} ({o.paymentType}, Paid {formatPeso(o.amountPaid)})
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>

                      <div className="space-y-1.5">
                        <Label>Combined Payment Type</Label>
                        <Select
                          value={paymentMethod}
                          onValueChange={(v) => {
                            setPaymentMethod(v as MergePaymentMethod);
                            setPaymentManuallyPicked(true);
                          }}
                        >
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {MERGE_PAYMENT_METHODS.map((m) => (
                              <SelectItem key={m} value={m}>{m}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>

                    {paymentMethod === 'Installment' && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="space-y-1.5">
                          <Label htmlFor="merge-installment-months">Installment Months</Label>
                          <Input
                            id="merge-installment-months"
                            type="number"
                            min={1}
                            max={60}
                            value={installmentMonths}
                            onChange={(e) => {
                              setInstallmentMonths(e.target.value);
                              setMonthsManuallyEdited(true);
                            }}
                          />
                        </div>
                      </div>
                    )}

                    <MergeOrdersWarnings validation={validation} paymentMethod={paymentMethod} />

                    <MergeOrdersSummary
                      validation={validation}
                      paymentMethod={paymentMethod}
                      installmentMonths={installmentMonths}
                    />
                  </>
                )}
              </div>

              <DialogFooter className="gap-2 sm:gap-2">
                <Button variant="outline" onClick={() => closeDialog(false)} disabled={submitting}>
                  Cancel
                </Button>
                <Button onClick={handleSubmit} disabled={!validation.ok || submitting}>
                  {submitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Merge className="mr-2 h-4 w-4" />}
                  Merge {activeOrders.length} Orders
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
