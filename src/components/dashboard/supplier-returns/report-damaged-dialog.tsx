'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { ProductPicker } from '@/components/dashboard/procurement/product-picker';
import { useToast } from '@/hooks/use-toast';
import { reportDamagedItem, useBundleComponents } from '@/hooks/useSupplierReturns';
import { PartOnlyInput } from './part-only-input';
import { FOUND_AT_LABELS, SUPPLIER_RETURN_REASONS, type SupplierReturnFoundAt } from '@/types/supplier-returns.types';

interface Props {
  open: boolean;
  onClose: () => void;
  /** Pre-filled product (e.g. from the Inventory List). Omit to pick one. */
  product?: { id: string; name: string } | null;
  defaultFoundAt?: SupplierReturnFoundAt;
  /** Extra next-step line shown in the form and the saved message (e.g. for pickers). */
  hint?: string;
  onReported?: () => void;
}

/** Set damaged pieces aside to return to the supplier. Takes them off the shelf count. */
export function ReportDamagedDialog({ open, onClose, product, defaultFoundAt = 'shelf', hint, onReported }: Props) {
  const { toast } = useToast();
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(null);
  const [qty, setQty] = useState('1');
  const [reason, setReason] = useState<string>(SUPPLIER_RETURN_REASONS[0]);
  const [foundAt, setFoundAt] = useState<SupplierReturnFoundAt>(defaultFoundAt);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  // The product chosen first; for a bundle, `picked` becomes the damaged part.
  const [base, setBase] = useState<{ id: string; name: string } | null>(null);
  const [partOnly, setPartOnly] = useState(false);
  const [part, setPart] = useState('');
  const [affectsStock, setAffectsStock] = useState(true);
  const { components, loading: loadingParts } = useBundleComponents(base?.id);
  const isBundle = components.length > 0;
  const pickedPart = isBundle && picked && picked.id !== base?.id;

  useEffect(() => {
    if (!open) return;
    setPicked(product ?? null);
    setBase(product ?? null);
    setPartOnly(false);
    setPart('');
    setAffectsStock(true);
    setQty('1');
    setReason(SUPPLIER_RETURN_REASONS[0]);
    setFoundAt(defaultFoundAt);
    setNotes('');
  }, [open, product, defaultFoundAt]);

  const qtyNum = Math.round(Number(qty));
  const usePart = partOnly && !isBundle && !!part.trim();
  // A bundle can't go back whole: pick the damaged part first.
  const canSave = !!picked && qtyNum > 0 && !saving && !loadingParts && (!isBundle || !!pickedPart) && (!partOnly || isBundle || !!part.trim());

  const choose = (p: { id: string; name: string } | null) => {
    setPicked(p);
    setBase(p);
    setPartOnly(false);
    setPart('');
    setAffectsStock(true);
  };

  const save = async () => {
    if (!picked || !canSave) return;
    setSaving(true);
    try {
      const out = await reportDamagedItem({
        productId: picked.id, qty: qtyNum, reason, foundAt, notes,
        ...(usePart ? { partDescription: part.trim(), affectsStock } : {}),
      });
      toast({
        title: `Return #${out.returnNo} recorded`,
        description: `${qtyNum} × ${usePart ? `${part.trim()} of ` : ''}${picked.name} set aside. Keep it in the returns pile for the owners.${hint ? ' ' + hint : ''}`,
      });
      onReported?.();
      onClose();
    } catch (e) {
      toast({ title: 'Could not save', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !saving) onClose(); }}>
      <DialogContent className="max-w-md max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Report damaged item</DialogTitle>
          <DialogDescription>
            Set it aside to return to the supplier. It comes off the shelf count so nobody picks it.
            {hint ? ` ${hint}` : ''}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Product</Label>
            {base ? (
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium break-words">{base.name}</p>
                {!product && <Button variant="ghost" size="sm" onClick={() => choose(null)}>Change</Button>}
              </div>
            ) : (
              <ProductPicker label="Search product" onSelect={choose} />
            )}
          </div>

          {loadingParts && <p className="text-xs text-muted-foreground"><Loader2 className="mr-1 inline h-3 w-3 animate-spin" />Checking for parts…</p>}

          {isBundle && base && (
            <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3">
              <p className="text-sm font-medium text-amber-900">This is a bundle — pick which damaged part to return:</p>
              <div className="flex flex-wrap gap-1.5">
                {components.map((c) => (
                  <button
                    key={c.productId}
                    type="button"
                    onClick={() => setPicked({ id: c.productId, name: c.productName })}
                    className={`rounded-md border px-2.5 py-1 text-left text-xs break-words ${picked?.id === c.productId ? 'border-amber-600 bg-amber-200 font-medium text-amber-950' : 'border-amber-300 bg-white text-amber-900'}`}
                  >
                    {c.productName}{c.qtyPerBundle > 1 ? ` (${c.qtyPerBundle} per set)` : ''}
                  </button>
                ))}
              </div>
            </div>
          )}

          {!isBundle && base && !loadingParts && (
            <div className="space-y-2 rounded-md border p-3">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={partOnly} onChange={(e) => setPartOnly(e.target.checked)} />
                Returning a part only?
              </label>
              {partOnly && (
                <>
                  <PartOnlyInput id="sr-part" value={part} onChange={setPart} />
                  <label className="flex items-start gap-2 text-sm">
                    <input type="checkbox" className="mt-0.5" checked={affectsStock} onChange={(e) => setAffectsStock(e.target.checked)} />
                    <span>Take unit off shelf stock while waiting (unit is incomplete)</span>
                  </label>
                  {!affectsStock && <p className="text-xs text-muted-foreground">Part didn't come from shelf stock: the shelf count stays the same.</p>}
                  {foundAt === 'customer_return' && (
                    <p className="text-xs text-muted-foreground">From a customer return: untick this if the part never went back on the shelf.</p>
                  )}
                </>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="sr-qty">Pieces</Label>
              <Input id="sr-qty" type="number" inputMode="numeric" min={1} value={qty} onChange={(e) => setQty(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Found</Label>
              <Select value={foundAt} onValueChange={(v) => setFoundAt(v as SupplierReturnFoundAt)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(Object.keys(FOUND_AT_LABELS) as SupplierReturnFoundAt[]).map((k) => (
                    <SelectItem key={k} value={k}>{FOUND_AT_LABELS[k]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>What's wrong</Label>
            <Select value={reason} onValueChange={setReason}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {SUPPLIER_RETURN_REASONS.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="sr-notes">Notes (optional)</Label>
            <Textarea id="sr-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. cracked lid, 2 pcs from the same box" />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={save} disabled={!canSave}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Set aside to return
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
