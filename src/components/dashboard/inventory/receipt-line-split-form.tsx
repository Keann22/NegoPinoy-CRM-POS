'use client';

import { useState } from 'react';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PendingProductSearch } from '@/components/dashboard/inventory/pending-product-search';
import type { ReceiptLineSplitInput } from '@/lib/services/purchase-receipt-service';

type SplitRow = {
  key: string;
  productId: string;
  productName: string;
  qty: string;
};

const makeRow = (qty: number): SplitRow => ({
  key: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  productId: '',
  productName: '',
  qty: String(qty),
});

export function ReceiptLineSplitForm({
  totalQty,
  busy,
  onConfirm,
  onCancel,
}: {
  totalQty: number;
  busy: boolean;
  onConfirm: (splits: ReceiptLineSplitInput[]) => Promise<boolean>;
  onCancel: () => void;
}) {
  const [rows, setRows] = useState<SplitRow[]>(() => [
    makeRow(Math.max(1, totalQty - 1)),
    makeRow(1),
  ]);

  const parsedSum = rows.reduce((s, r) => s + Math.max(0, Math.round(Number(r.qty) || 0)), 0);
  const distinctProducts = new Set(rows.map((r) => r.productId).filter(Boolean));
  const allPicked = rows.every((r) => !!r.productId && Math.round(Number(r.qty) || 0) >= 1);
  const valid = allPicked && distinctProducts.size >= 2 && parsedSum === totalQty;
  const diff = totalQty - parsedSum;

  const updateRow = (key: string, patch: Partial<SplitRow>) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const handleConfirm = async () => {
    if (!valid) return;
    const ok = await onConfirm(
      rows.map((r) => ({ productId: r.productId, qty: Math.round(Number(r.qty) || 1) })),
    );
    if (ok) onCancel();
  };

  return (
    <div
      data-no-export="true"
      className="mt-2 space-y-2 rounded-md border border-indigo-200 bg-indigo-50/50 p-2.5 font-sans text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-indigo-950">Split {totalQty} pcs across products</span>
        <span className={diff === 0 ? 'font-semibold text-emerald-700' : 'font-semibold text-amber-700'}>
          {parsedSum}/{totalQty} assigned
          {diff > 0 ? ` (${diff} left)` : diff < 0 ? ` (${-diff} over)` : ''}
        </span>
      </div>

      <div className="space-y-1.5">
        {rows.map((row) => (
          <div key={row.key} className="flex flex-wrap items-center gap-1.5">
            <div className="min-w-[175px] flex-1">
              {row.productId ? (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="max-w-full break-words whitespace-normal rounded border bg-white px-2 py-1 font-medium leading-snug">
                    {row.productName}
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => updateRow(row.key, { productId: '', productName: '' })}
                    className="text-[11px] text-indigo-700 hover:underline"
                  >
                    Change
                  </button>
                </div>
              ) : (
                <PendingProductSearch
                  label="Pick product/variant"
                  onProductSelect={(p) =>
                    updateRow(row.key, {
                      productId: p.id,
                      productName:
                        p.variant_name && !p.name.includes(p.variant_name)
                          ? `${p.name} [${p.variant_name}]`
                          : p.name,
                    })
                  }
                />
              )}
            </div>
            <input
              type="number"
              min={1}
              step={1}
              inputMode="numeric"
              disabled={busy}
              value={row.qty}
              onChange={(e) => updateRow(row.key, { qty: e.target.value })}
              className="h-7 w-14 rounded border border-slate-300 bg-white px-1.5 text-right text-xs font-semibold"
            />
            {rows.length > 2 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setRows((prev) => prev.filter((r) => r.key !== row.key))}
                className="p-1 text-slate-400 hover:text-red-600"
                title="Remove row"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-7 px-2 text-xs text-indigo-700"
          disabled={busy}
          onClick={() => setRows((prev) => [...prev, makeRow(Math.max(1, diff > 0 ? diff : 1))])}
        >
          <Plus className="mr-1 h-3.5 w-3.5" /> Add item
        </Button>

        <div className="flex items-center gap-1.5">
          <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            className="h-7 bg-emerald-600 px-2.5 text-xs text-white hover:bg-emerald-700"
            disabled={!valid || busy}
            onClick={handleConfirm}
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Confirm Split'}
          </Button>
        </div>
      </div>
    </div>
  );
}
