'use client';

import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowRightLeft, CheckCircle2, ExternalLink, Loader2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { computeMovePaymentPreview } from '@/lib/services/payments/payment-move-rules';
import { cn } from '@/lib/utils';
import type { MovePaymentContext, MovePaymentResult } from '@/types/payment-move.types';

const peso = (n: number) => `₱${Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

interface MovePaymentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orderId: string;
  onMoved: (result: MovePaymentResult) => void;
  onOpenTargetOrder: (result: MovePaymentResult) => void;
}

export function MovePaymentDialog({
  open,
  onOpenChange,
  orderId,
  onMoved,
  onOpenTargetOrder,
}: MovePaymentDialogProps) {
  const { toast } = useToast();
  const shortCode = orderId.slice(0, 7).toUpperCase();

  const [context, setContext] = useState<MovePaymentContext | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  const [targetOrderId, setTargetOrderId] = useState<string>('');
  const [amountStr, setAmountStr] = useState<string | null>(null);
  const [switchCod, setSwitchCod] = useState(true);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<MovePaymentResult | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);
    setContext(null);
    setTargetOrderId('');
    setAmountStr(null);
    setSwitchCod(true);
    setNote('');
    setResult(null);

    fetch(`/api/payments/move?orderId=${encodeURIComponent(orderId)}`, { signal: controller.signal })
      .then(async (res) => {
        const json = (await res.json()) as MovePaymentContext & { error?: string };
        if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
        if (controller.signal.aborted) return;
        setContext(json);
        if (json.targets.length === 1) {
          setTargetOrderId(json.targets[0].id);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setLoadError(err instanceof Error ? err.message : 'Could not load movable payments.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      controller.abort();
    };
  }, [orderId, retryNonce]);

  const selectedTarget = useMemo(
    () => context?.targets.find((t) => t.id === targetOrderId) ?? null,
    [context, targetOrderId],
  );

  const parsedAmount =
    amountStr === null ? undefined : amountStr.trim() === '' ? Number.NaN : Number(amountStr);

  const preview = useMemo(() => {
    if (!context) return null;
    return computeMovePaymentPreview({
      source: context.source,
      target: selectedTarget,
      requestedAmount: parsedAmount,
      switchCodToFullPayment: switchCod,
    });
  }, [context, selectedTarget, parsedAmount, switchCod]);

  const canSubmit = Boolean(context && !context.blockedReason && preview?.valid && !submitting && !loading && !loadError);

  const handleSelectTarget = (id: string) => {
    setTargetOrderId(id);
    setAmountStr(null);
  };

  const handleSubmit = async () => {
    if (!canSubmit || !selectedTarget || !preview) return;
    setSubmitting(true);
    try {
      const res = await fetch('/api/payments/move', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceOrderId: orderId,
          targetOrderId: selectedTarget.id,
          amount: preview.moveAmount,
          switchCodToFullPayment: preview.canOfferCodSwitch && switchCod,
          note: note.trim() || undefined,
        }),
      });
      const json = (await res.json()) as Partial<MovePaymentResult> & { error?: string };
      if (!res.ok) throw new Error(json.error || `Failed to move payment (HTTP ${res.status})`);
      const done = json as MovePaymentResult;
      toast({
        title: `Moved ${peso(done.movedAmount)} to #${done.targetShortCode}`,
        description: `Both Order #s and QR codes stayed intact.`,
      });
      setResult(done);
      onMoved(done);
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Move payment failed',
        description: err instanceof Error ? err.message : 'Could not move payment.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!submitting) onOpenChange(v); }}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {result ? <CheckCircle2 className="h-5 w-5 text-emerald-600" /> : <ArrowRightLeft className="h-4 w-4" />}
            {result ? `Moved ${peso(result.movedAmount)} to #${result.targetShortCode}` : `Move Payment from #${shortCode}`}
          </DialogTitle>
          <DialogDescription>
            {result
              ? 'Payment moved directly without Store Credit bounce or cancelling either order.'
              : 'Transfer part or all of this order’s logged payments directly onto another open order of the same customer.'}
          </DialogDescription>
        </DialogHeader>

        {result ? (
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg border bg-muted/40 p-3 text-xs">
              <div className="space-y-1">
                <div className="font-semibold">#{result.sourceShortCode} (Source)</div>
                <div className="flex justify-between"><span className="text-muted-foreground">Paid</span><span>{peso(result.sourceAmountPaid)}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Balance Due</span><span className="font-semibold">{peso(result.sourceBalanceDue)}</span></div>
              </div>
              <div className="space-y-1">
                <div className="font-semibold">#{result.targetShortCode} ({result.targetPaymentMethod})</div>
                <div className="flex justify-between"><span className="text-muted-foreground">Paid</span><span className="text-emerald-700 font-semibold">{peso(result.targetAmountPaid)}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Balance Due</span><span className="font-semibold">{peso(result.targetBalanceDue)}</span></div>
              </div>
            </div>
            {result.resetSourceShippingVerified && (
              <div className="rounded-md border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-800 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>#{result.sourceShortCode} now has a balance due, so its Verify Shipping check was reset.</span>
              </div>
            )}
            <DialogFooter className="gap-2 sm:gap-2">
              <Button variant="outline" onClick={() => onOpenTargetOrder(result)}>
                <ExternalLink className="mr-2 h-4 w-4" /> Open #{result.targetShortCode}
              </Button>
              <Button onClick={() => onOpenChange(false)}>Done</Button>
            </DialogFooter>
          </div>
        ) : loading ? (
          <div className="flex items-center justify-center py-8 text-sm text-muted-foreground gap-2">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading customer orders…
          </div>
        ) : loadError ? (
          <div className="space-y-3 text-sm">
            <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{loadError}</span>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
              <Button onClick={() => { setLoadError(null); setLoading(true); setRetryNonce((n) => n + 1); }}>Retry</Button>
            </DialogFooter>
          </div>
        ) : context?.blockedReason ? (
          <div className="space-y-3 text-sm">
            <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800 flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{context.blockedReason}</span>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
            </DialogFooter>
          </div>
        ) : context && context.targets.length === 0 ? (
          <div className="space-y-3 text-sm">
            <div className="rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground">
              {context.customerName || 'This customer'} has no other open orders with a balance due.
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
            </DialogFooter>
          </div>
        ) : context && preview ? (
          <div className="space-y-4 text-sm">
            <div className="rounded-md border bg-muted/30 px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
              <span>
                From <strong>#{context.source.shortCode}</strong> ({context.source.paymentType} · {context.source.status})
              </span>
              <span>
                Movable Paid: <strong className="text-emerald-700">{peso(context.source.movablePaid)}</strong>
              </span>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold uppercase text-muted-foreground">
                Target order ({context.customerName || 'Customer'})
              </Label>
              <div className="max-h-48 space-y-1.5 overflow-y-auto rounded-lg border p-2">
                {context.targets.map((t) => {
                  const selected = t.id === targetOrderId;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => handleSelectTarget(t.id)}
                      className={cn(
                        'w-full text-left rounded-md border px-2.5 py-2 text-xs transition-colors',
                        selected ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'hover:bg-muted/50',
                      )}
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono font-semibold">#{t.shortCode}</span>
                          <Badge variant="secondary" className="text-[10px] px-1.5 py-0">{t.status}</Badge>
                          <span className="text-muted-foreground">{t.paymentType}</span>
                          {t.hasTracking && (
                            <Badge variant="outline" className="text-[10px] px-1.5 py-0 border-amber-400 text-amber-700">
                              Has tracking
                            </Badge>
                          )}
                        </div>
                        <span className="font-semibold">Owes {peso(t.balanceDue)}</span>
                      </div>
                      {t.itemSummary && (
                        <div className="mt-1 truncate text-[11px] text-muted-foreground">{t.itemSummary}</div>
                      )}
                      <div className="mt-0.5 text-[11px] text-muted-foreground">
                        Total {peso(t.totalAmount)} · Paid {peso(t.amountPaid)}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {selectedTarget && (
              <>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="move-payment-amount" className="text-xs font-semibold uppercase text-muted-foreground">
                      Amount to move
                    </Label>
                    <div className="flex items-center gap-2 text-[11px]">
                      <button
                        type="button"
                        className="text-primary hover:underline"
                        onClick={() => setAmountStr(preview.maxMove.toFixed(2))}
                      >
                        Max ({peso(preview.maxMove)})
                      </button>
                    </div>
                  </div>
                  <Input
                    id="move-payment-amount"
                    type="number"
                    step="0.01"
                    min="0.01"
                    max={preview.maxMove}
                    value={amountStr === null ? preview.suggestedMove.toFixed(2) : amountStr}
                    onChange={(e) => setAmountStr(e.target.value)}
                  />
                </div>

                {preview.canOfferCodSwitch && (
                  <label className="flex items-center gap-2 text-xs cursor-pointer">
                    <Checkbox checked={switchCod} onCheckedChange={(c) => setSwitchCod(!!c)} />
                    <span>
                      Change <strong>#{selectedTarget.shortCode}</strong> from COD to <strong>Full Payment</strong> (₱0 balance)
                    </span>
                  </label>
                )}

                <div className="space-y-1.5">
                  <Label htmlFor="move-payment-note" className="text-xs font-semibold uppercase text-muted-foreground">
                    Note (optional)
                  </Label>
                  <Input
                    id="move-payment-note"
                    placeholder="e.g. Customer asked to pay rice barrel first"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                  />
                </div>
              </>
            )}

            {!preview.valid && preview.error && (
              !selectedTarget ? (
                <div className="rounded-md border bg-muted/40 p-2.5 text-xs text-muted-foreground">
                  {preview.error}
                </div>
              ) : (
                <div className="rounded-md border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{preview.error}</span>
                </div>
              )
            )}

            {preview.valid && (
              <div className="space-y-2">
                {context.source.hasPendingPayment && (
                  <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-800 flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>One or more payments on #{context.source.shortCode} are still Pending owner verification.</span>
                  </div>
                )}
                {preview.willResetSourceShippingVerified && (
                  <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-800 flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>#{context.source.shortCode} will owe a balance again, so its Verify Shipping check will be reset.</span>
                  </div>
                )}
                {preview.sourceLayawayDropsBelow90 && (
                  <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-800 flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>#{context.source.shortCode} (Lay-away) will drop below 90% paid after this move.</span>
                  </div>
                )}
                {(preview.targetHasTrackingWarning || preview.targetIsShippedWarning) && (
                  <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-800 flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>
                      #{selectedTarget?.shortCode} already {preview.targetIsShippedWarning ? `is ${selectedTarget?.status}` : 'has a tracking number'}. Confirm the courier COD / booking is updated if needed.
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg border bg-muted/40 p-3 text-xs">
                  <div className="space-y-1">
                    <div className="font-semibold">#{context.source.shortCode} After Move</div>
                    <div className="flex justify-between"><span className="text-muted-foreground">Paid</span><span>{peso(preview.newSourcePaid)}</span></div>
                    <div className="flex justify-between"><span className="text-muted-foreground">Balance Due</span><span className="font-semibold">{peso(preview.newSourceBalance)}</span></div>
                  </div>
                  <div className="space-y-1">
                    <div className="font-semibold">
                      #{selectedTarget?.shortCode} After Move ({preview.effectiveTargetPaymentMethod})
                    </div>
                    <div className="flex justify-between"><span className="text-muted-foreground">Paid</span><span className="text-emerald-700 font-semibold">{peso(preview.newTargetPaid)}</span></div>
                    <div className="flex justify-between"><span className="text-muted-foreground">Balance Due</span><span className="font-semibold">{peso(preview.newTargetBalance)}</span></div>
                  </div>
                </div>
              </div>
            )}

            <DialogFooter className="gap-2 sm:gap-2">
              <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>
                Cancel
              </Button>
              <Button onClick={handleSubmit} disabled={!canSubmit}>
                {submitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ArrowRightLeft className="mr-2 h-4 w-4" />}
                Move {preview.valid ? peso(preview.moveAmount) : 'Payment'}
              </Button>
            </DialogFooter>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
