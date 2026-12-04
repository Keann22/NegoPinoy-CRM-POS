'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import type { CustomerReturn, CustomerReturnAction, CustomerReturnItem } from '@/types/customer-returns.types';
import { ReturnPhotoPicker } from './return-photo-picker';
import { CheckReturnRow, type Count } from './check-return-row';
import { swapProductIdOf, swapSourceReady, type SwapSource } from './swap-source-picker';

interface Props {
  ret: CustomerReturn | null;
  onClose: () => void;
  onSubmit: (action: CustomerReturnAction) => Promise<void>;
}

const EMPTY: Count = { good: '', damaged: '' };
const partKey = (itemId: string, productId: string) => `${itemId}:${productId}`;

/** The lines to count: a split bundle shows one line per part. */
function rowsOf(ret: CustomerReturn, split: Set<string>) {
  return ret.items.flatMap((i) => split.has(i.id) && i.bundleComponents
    ? i.bundleComponents.map((c) => ({ key: partKey(i.id, c.productId), item: i, name: c.productName, qty: i.qty * c.qtyPerBundle, isPart: true }))
    : [{ key: i.id, item: i, name: i.productName, qty: i.qty, isPart: !!i.parentProductId }]);
}

/**
 * Staff: open the parcel and count every piece Good or Damaged. Both start
 * empty on purpose, so nothing goes back on the shelf without being looked at.
 * A bundle can be split into its parts (only the lid damaged), and on a
 * re-ship a fresh part can go from the shelf straight into the parcel.
 */
export function CheckReturnDialog({ ret, onClose, onSubmit }: Props) {
  const [counts, setCounts] = useState<Record<string, Count>>({});
  const [split, setSplit] = useState<Set<string>>(new Set());
  const [parts, setParts] = useState<Record<string, string>>({});
  const [swap, setSwap] = useState<Record<string, boolean>>({});
  const [sources, setSources] = useState<Record<string, SwapSource>>({});
  const [photos, setPhotos] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!ret) return;
    setCounts({});
    setSplit(new Set());
    setParts({});
    setSwap({});
    setSources({});
    setPhotos([]);
    setNote('');
    setError(null);
  }, [ret]);

  if (!ret) return null;

  const isReship = ret.outcome === 'reship';
  const rows = rowsOf(ret, split);
  const countOf = (key: string) => counts[key] || EMPTY;
  const set = (key: string, k: keyof Count, v: string) => setCounts((c) => ({ ...c, [key]: { ...(c[key] || EMPTY), [k]: v } }));
  const allDone = rows.every((r) => {
    const c = countOf(r.key);
    return c.good !== '' && c.damaged !== '' && Number(c.good) + Number(c.damaged) === r.qty;
  });
  const anyDamaged = rows.some((r) => Number(countOf(r.key).damaged) > 0);
  const sourceOf = (key: string): SwapSource => sources[key] || { kind: 'part', product: null };
  const swapQty = (key: string) => (swap[key] ? Number(countOf(key).damaged) || 0 : 0);

  const toggleSplit = (item: CustomerReturnItem) => setSplit((s) => {
    const next = new Set(s);
    if (next.has(item.id)) next.delete(item.id); else next.add(item.id);
    return next;
  });

  const submit = async () => {
    if (!allDone) return setError('Every line needs Good + Damaged to add up to the pieces in the case.');
    if (anyDamaged && photos.length === 0 && ret.photoUrls.length === 0) return setError('Add a photo of the damaged piece(s).');
    if (rows.some((r) => !r.isPart && swapQty(r.key) > 0 && !swapSourceReady(sourceOf(r.key)))) return setError('Pick the loose part to take from the shelf.');
    setSaving(true);
    setError(null);
    try {
      if (photos.length > 0) await onSubmit({ action: 'add_photos', id: ret.id, photoUrls: photos });
      await onSubmit({
        action: 'check', id: ret.id, note,
        items: rows.filter((r) => r.key === r.item.id).map((r) => ({
          id: r.item.id, goodQty: Number(countOf(r.key).good), damagedQty: Number(countOf(r.key).damaged),
          ...(parts[r.key]?.trim() ? { partDescription: parts[r.key].trim() } : {}),
          ...(swapQty(r.key) > 0 ? { swapFromShelfQty: swapQty(r.key), ...(r.isPart ? {} : { swapProductId: swapProductIdOf(sourceOf(r.key)) }) } : {}),
        })),
        splitBundles: ret.items.filter((i) => split.has(i.id) && i.bundleComponents).map((i) => ({
          itemId: i.id,
          components: (i.bundleComponents || []).map((c) => {
            const key = partKey(i.id, c.productId);
            return { productId: c.productId, productName: c.productName, qty: i.qty * c.qtyPerBundle,
              goodQty: Number(countOf(key).good), damagedQty: Number(countOf(key).damaged), swapFromShelfQty: swapQty(key) };
          }),
        })),
      });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={!!ret} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Return #{ret.caseNo}: check the pieces</DialogTitle>
          <DialogDescription>
            Open the parcel and look at every piece. Good ones go back on the shelf; damaged ones never do.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {ret.items.map((i) => (
            <div key={i.id} className="space-y-2">
              {i.bundleComponents && (
                <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={() => toggleSplit(i)}>
                  {split.has(i.id) ? `Combine back: ${i.productName}` : `Split into parts (${i.bundleComponents.length}): ${i.productName}`}
                </Button>
              )}
              {rows.filter((r) => r.item.id === i.id).map((r) => (
                <CheckReturnRow
                  key={r.key}
                  name={r.name}
                  sub={r.key !== i.id ? `part of ${i.productName}` : i.parentProductName ? `from ${i.parentProductName}` : i.partDescription ? `Part only: ${i.partDescription}` : undefined}
                  qty={r.qty}
                  count={countOf(r.key)}
                  onCount={(k, v) => set(r.key, k, v)}
                  part={!r.isPart && !i.bundleComponents && !i.partDescription ? { value: parts[r.key] || '', onChange: (v) => setParts((p) => ({ ...p, [r.key]: v })) } : undefined}
                  // A whole bundle can't be swapped: split it to swap only the damaged part.
                  swap={isReship && !(i.bundleComponents && r.key === i.id) ? {
                    on: !!swap[r.key],
                    onToggle: (on) => setSwap((s) => ({ ...s, [r.key]: on })),
                    ...(r.isPart ? {} : { source: sourceOf(r.key), onSource: (v: SwapSource) => setSources((s) => ({ ...s, [r.key]: v })) }),
                  } : undefined}
                />
              ))}
            </div>
          ))}

          {anyDamaged && (
            <div className="space-y-1.5">
              <Label>Photo of the damage</Label>
              <ReturnPhotoPicker urls={photos} onChange={setPhotos} disabled={saving} />
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="cr-note">Note (optional)</Label>
            <Textarea id="cr-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>

          {error && <p className="text-sm text-destructive break-words">{error}</p>}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={submit} disabled={saving}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save check
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
