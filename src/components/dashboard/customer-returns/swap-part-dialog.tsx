'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { CustomerReturn, CustomerReturnAction } from '@/types/customer-returns.types';
import { SwapSourcePicker, swapProductIdOf, swapSourceReady, type SwapSource } from './swap-source-picker';

interface Props {
  ret: CustomerReturn | null;
  onClose: () => void;
  onSubmit: (action: CustomerReturnAction) => Promise<void>;
}

/**
 * Re-ship with a damaged part: take a fresh one from the shelf and put it in the
 * parcel, so the order can go back to For Shipping now. The broken piece stays
 * on the case for the owners (throw away / 2nd-hand).
 */
export function SwapPartDialog({ ret, onClose, onSubmit }: Props) {
  const lines = (ret?.items || []).filter((i) => i.damagedQty - i.swappedFromShelfQty > 0);
  const [itemId, setItemId] = useState('');
  const [qty, setQty] = useState('1');
  const [source, setSource] = useState<SwapSource>({ kind: 'part', product: null });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!ret) return;
    const first = ret.items.find((i) => i.damagedQty - i.swappedFromShelfQty > 0);
    setItemId(first?.id || '');
    setQty(String(first ? first.damagedQty - first.swappedFromShelfQty : 1));
    setSource({ kind: 'part', product: null });
    setError(null);
  }, [ret]);

  if (!ret) return null;
  const item = lines.find((i) => i.id === itemId);
  const left = item ? item.damagedQty - item.swappedFromShelfQty : 0;
  const isBundlePart = !!item?.parentProductId;

  const submit = async () => {
    const n = Math.round(Number(qty));
    if (!item || !(n > 0) || n > left) return setError(`Enter 1 to ${left}.`);
    if (!isBundlePart && !swapSourceReady(source)) return setError('Pick the loose part to take from the shelf.');
    setSaving(true);
    setError(null);
    try {
      await onSubmit({
        action: 'swap_from_shelf', id: ret.id, itemId: item.id, qty: n,
        ...(isBundlePart ? {} : { replacementProductId: swapProductIdOf(source) }),
      });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={!!ret} onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent className="max-w-md max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Return #{ret.caseNo}: swap fresh part from shelf</DialogTitle>
          <DialogDescription>Put a good part from the shelf in the parcel. It comes off shelf stock now.</DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-1.5">
            {lines.map((i) => (
              <button
                key={i.id}
                type="button"
                onClick={() => { setItemId(i.id); setQty(String(i.damagedQty - i.swappedFromShelfQty)); }}
                className={`rounded-md border p-2 text-left text-sm break-words ${i.id === itemId ? 'border-teal-600 bg-teal-50' : ''}`}
              >
                <span className="font-medium">{i.partDescription ? `${i.partDescription} of ` : ''}{i.productName}</span>
                {i.parentProductName && <span className="block text-xs text-muted-foreground">from {i.parentProductName}</span>}
                <span className="block text-xs text-red-700">{i.damagedQty - i.swappedFromShelfQty} damaged, not swapped yet</span>
              </button>
            ))}
          </div>

          {item && (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="swap-qty">Pieces to swap</Label>
                <Input id="swap-qty" type="number" inputMode="numeric" min={1} max={left} value={qty} onChange={(e) => setQty(e.target.value)} />
              </div>
              {isBundlePart
                ? <p className="text-xs text-muted-foreground">{item.productName} comes off shelf stock (only this part).</p>
                : <SwapSourcePicker productName={item.productName} value={source} onChange={setSource} />}
            </>
          )}

          {error && <p className="text-sm text-destructive break-words">{error}</p>}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={submit} disabled={saving || !item}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Swap into parcel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
