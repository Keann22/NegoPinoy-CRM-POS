'use client';

import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Loader2, Scissors } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import {
  computeSplitPreview,
  isSplitSaleType,
  shippingDetailsError,
  SPLIT_SALE_TYPES,
} from '@/lib/services/orders/order-split-rules';
import { EMPTY_SPLIT_SHIPPING, SplitOrderAddressFields } from './split-order-address-fields';
import type { OrderItem } from '@/types/order.types';
import type { SplitOrderResult, SplitSaleType, SplitShippingDetails, SplitSourceMoney } from '@/types/order-split.types';

const peso = (n: number) => `₱${n.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

interface SplitOrderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orderId: string;
  orderStatus: string;
  orderItems: OrderItem[];
  source: SplitSourceMoney;
  sourceSaleType?: string;
  onSplit: (result: SplitOrderResult) => void;
}

export function SplitOrderDialog({
  open,
  onOpenChange,
  orderId,
  orderStatus,
  orderItems,
  source,
  sourceSaleType,
  onSplit,
}: SplitOrderDialogProps) {
  const { toast } = useToast();
  const shortCode = orderId.slice(0, 7).toUpperCase();
  const defaultSaleType: SplitSaleType = isSplitSaleType(sourceSaleType) ? sourceSaleType : 'COD';

  const [qtyMap, setQtyMap] = useState<Record<string, number>>({});
  const [includeInsurance, setIncludeInsurance] = useState(source.insuranceFee > 0);
  const [moveAmountStr, setMoveAmountStr] = useState<string | null>(null); // null = use the minimum
  const [saleType, setSaleType] = useState<SplitSaleType>(defaultSaleType);
  const [useDifferentAddress, setUseDifferentAddress] = useState(false);
  const [shipping, setShipping] = useState<SplitShippingDetails>(EMPTY_SPLIT_SHIPPING);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setQtyMap({});
    setIncludeInsurance(source.insuranceFee > 0);
    setMoveAmountStr(null);
    setSaleType(defaultSaleType);
    setUseDifferentAddress(false);
    setShipping(EMPTY_SPLIT_SHIPPING);
  }, [open, source.insuranceFee, defaultSaleType]);

  const sourceItems = useMemo(
    () =>
      orderItems.map((it) => ({
        id: it.id,
        productId: it.productId,
        productName: it.productName,
        quantity: it.quantity,
        unitPrice: Number(it.sellingPriceAtSale || 0),
        discount: Number(it.discount || 0),
      })),
    [orderItems],
  );
  const selections = useMemo(
    () => Object.entries(qtyMap).filter(([, q]) => q > 0).map(([orderItemId, quantity]) => ({ orderItemId, quantity })),
    [qtyMap],
  );

  const requestedMove = moveAmountStr === null || moveAmountStr === '' ? undefined : Number(moveAmountStr);
  const preview = useMemo(
    () => computeSplitPreview({ sourceItems, selections, includeInsurance, source, requestedMoveAmount: requestedMove }),
    [sourceItems, selections, includeInsurance, source, requestedMove],
  );
  const addressError = useDifferentAddress ? shippingDetailsError(shipping) : null;
  const canSubmit = preview.valid && !addressError && !submitting;
  const wasPacked = ['Packed', 'For Shipping'].includes(orderStatus);

  const setItemQty = (itemId: string, maxQty: number, val: number) => {
    setQtyMap((prev) => ({ ...prev, [itemId]: Math.max(0, Math.min(maxQty, Math.floor(val || 0))) }));
  };

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      const res = await fetch('/api/orders/split', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceOrderId: orderId,
          items: selections,
          includeInsurance,
          moveAmount: preview.movedPaymentAmount,
          saleType,
          shippingDetails: useDifferentAddress ? shipping : undefined,
        }),
      });
      const json = (await res.json()) as Partial<SplitOrderResult> & { error?: string };
      if (!res.ok) throw new Error(json.error || `Failed to split the order (HTTP ${res.status})`);
      toast({
        title: `Split into #${json.newShortCode}`,
        description: `${json.movedPieceCount} pc(s) moved${json.movedPaymentAmount ? ` · ${peso(json.movedPaymentAmount)} of the payment` : ''}${json.storeCreditAdded ? ` · ${peso(json.storeCreditAdded)} to store credit` : ''}.`,
      });
      onOpenChange(false);
      onSplit(json as SplitOrderResult);
    } catch (err) {
      toast({ variant: 'destructive', title: 'Split failed', description: err instanceof Error ? err.message : 'Could not split the order.' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Scissors className="h-4 w-4" /> Split Items from #{shortCode}
          </DialogTitle>
          <DialogDescription>
            Move some items to a new order (for example, to ship what&apos;s ready now). The new order keeps this order&apos;s date.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label className="text-xs font-semibold uppercase text-muted-foreground">Items to move to the new order</Label>
            <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-lg border p-2">
              {orderItems.map((item) => {
                const qty = qtyMap[item.id] || 0;
                return (
                  <div key={item.id} className="flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs">
                    <Checkbox
                      checked={qty > 0}
                      onCheckedChange={(c) => setItemQty(item.id, item.quantity, c ? item.quantity : 0)}
                      aria-label={`Select ${item.productName}`}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{item.productName}</div>
                      <div className="text-[11px] text-muted-foreground">
                        {peso(Number(item.sellingPriceAtSale || 0))} × {item.quantity} pc(s)
                        {Number(item.discount || 0) > 0 ? ` · less ${peso(Number(item.discount))} each` : ''}
                      </div>
                    </div>
                    {qty > 0 && item.quantity > 1 && (
                      <div className="flex items-center gap-1">
                        <span className="text-[11px] text-muted-foreground">Qty:</span>
                        <Input
                          type="number"
                          min={1}
                          max={item.quantity}
                          className="h-7 w-16 text-right text-xs"
                          value={qty}
                          onChange={(e) => setItemQty(item.id, item.quantity, Number(e.target.value))}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            {orderStatus === 'Picked (with issue)' && (
              <p className="text-[11px] text-muted-foreground">Missing (OS) pieces move first, with their OS report.</p>
            )}
          </div>

          <div className="space-y-3 rounded-lg border p-3 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label className="text-[11px] text-muted-foreground">New order payment type</Label>
                <Select value={saleType} onValueChange={(v) => isSplitSaleType(v) && setSaleType(v)}>
                  <SelectTrigger className="mt-1 h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {SPLIT_SALE_TYPES.map((m) => (
                      <SelectItem key={m} value={m} className="text-xs">{m}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <label className="flex items-end gap-2 pb-1.5 font-medium">
                <Checkbox checked={includeInsurance} onCheckedChange={(c) => setIncludeInsurance(Boolean(c))} />
                1% insurance ({peso(preview.newInsuranceFee)})
              </label>
            </div>

            {source.amountPaid > 0.009 && (
              <div className="space-y-1 border-t pt-2">
                <Label className="text-[11px] text-muted-foreground">
                  Move from the {peso(source.amountPaid)} paid on #{shortCode}
                  {preview.minMove > 0 ? ` (at least ${peso(preview.minMove)})` : ''}, up to {peso(preview.maxMove)}
                </Label>
                <div className="flex items-center gap-2">
                  <Input
                    type="number"
                    step="0.01"
                    min={preview.minMove}
                    max={preview.maxMove}
                    className="h-8 w-32 text-xs"
                    value={moveAmountStr ?? String(preview.minMove)}
                    onChange={(e) => setMoveAmountStr(e.target.value)}
                  />
                  {preview.suggestedMove !== preview.movedPaymentAmount && (
                    <Button type="button" variant="outline" size="sm" className="h-8 text-xs" onClick={() => setMoveAmountStr(String(preview.suggestedMove))}>
                      Move {peso(preview.suggestedMove)}
                    </Button>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="space-y-2 rounded-lg border p-3 text-xs">
            <label className="flex items-center gap-2 font-medium">
              <Checkbox checked={useDifferentAddress} onCheckedChange={(c) => setUseDifferentAddress(Boolean(c))} />
              Ship to a different address / recipient
            </label>
            {useDifferentAddress && <SplitOrderAddressFields value={shipping} onChange={setShipping} />}
          </div>

          {wasPacked && (
            <p className="flex items-start gap-1.5 rounded-md bg-amber-50 p-2 text-[11px] text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              This order is packed: both orders go back to Photo and must be boxed again.
            </p>
          )}

          <div className="space-y-1 rounded-lg bg-muted/50 p-3 text-xs">
            <div className="flex justify-between gap-2">
              <span>New order ({preview.movedPieceCount} pc):</span>
              <span className="text-right font-semibold">
                {peso(preview.newTotal)} · Paid {peso(preview.movedPaymentAmount)} ·{' '}
                <span className={preview.newBalanceDue <= 0.009 ? 'text-emerald-600' : 'text-amber-600'}>Bal {peso(preview.newBalanceDue)}</span>
              </span>
            </div>
            <div className="flex justify-between gap-2 text-muted-foreground">
              <span>#{shortCode} after split ({preview.remainingPieceCount} pc):</span>
              <span className="text-right">
                {peso(preview.remainingTotal)} · Paid {peso(preview.remainingAmountPaid)} · Bal {peso(preview.remainingBalanceDue)}
              </span>
            </div>
            {(source.shippingFee > 0 || preview.creditApplied > 0) && (
              <p className="text-[11px] text-muted-foreground">
                Stays on #{shortCode}:{source.shippingFee > 0 ? ` shipping fee ${peso(source.shippingFee)}` : ''}
                {preview.creditApplied > 0 ? ` · store credit used ${peso(preview.creditApplied)}` : ''}
              </p>
            )}
            {preview.storeCreditAdded > 0.009 && (
              <p className="font-medium text-amber-700">{peso(preview.storeCreditAdded)} extra goes to the customer&apos;s store credit.</p>
            )}
            {(preview.error || addressError) && <p className="pt-1 font-medium text-rose-600">{preview.error || addressError}</p>}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>Cancel</Button>
          <Button onClick={handleSubmit} disabled={!canSubmit}>
            {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Create Split Order
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
