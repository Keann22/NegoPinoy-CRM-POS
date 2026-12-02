'use client';

import { useRef, useState } from 'react';
import * as htmlToImage from 'html-to-image';
import { Copy, Download, Loader2, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { PendingProductSearch } from '@/components/dashboard/inventory/pending-product-search';
import { ReceiptLineSplitForm } from '@/components/dashboard/inventory/receipt-line-split-form';
import { useToast } from '@/hooks/use-toast';
import type { LineAction, ReceiptLineSplitInput } from '@/lib/services/purchase-receipt-service';
import type { DeliverySlipItem, DeliverySlipLineStatus } from '@/types';

const formatPhtDate = (iso: string) =>
  new Date(iso).toLocaleString('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

const exportFilter = (node: HTMLElement) => node.dataset?.noExport !== 'true';

function LineStatusBadge({
  status,
  qty,
  receivedQty,
}: {
  status: DeliverySlipLineStatus;
  qty: number;
  receivedQty: number;
}) {
  switch (status) {
    case 'matched':
      return <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100 text-[10px]">✓ {receivedQty}/{qty}</Badge>;
    case 'short':
      return <Badge className="bg-red-100 text-red-800 hover:bg-red-100 text-[10px]">{receivedQty}/{qty} (short)</Badge>;
    case 'over':
      return <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100 text-[10px]">{receivedQty}/{qty} (over)</Badge>;
    case 'pending':
      return <Badge variant="secondary" className="text-[10px]">0/{qty} pending</Badge>;
    case 'unmatched':
      return <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100 text-[10px]">Match needed</Badge>;
    case 'not_in_list':
      return <Badge className="bg-orange-100 text-orange-800 hover:bg-orange-100 text-[10px]">Not in list</Badge>;
    case 'removed':
      return <Badge className="bg-red-100 text-red-800 hover:bg-red-100 text-[10px]">Removed</Badge>;
  }
}

function InlineMatchBar({
  lineId,
  lineQty,
  busy,
  picked,
  splitting,
  canSplit,
  onPick,
  onClear,
  onToggleSplit,
  onResolve,
  onSplit,
}: {
  lineId: string;
  lineQty: number;
  busy: boolean;
  picked: { id: string; name: string } | undefined;
  splitting: boolean;
  canSplit: boolean;
  onPick: (choice: { id: string; name: string }) => void;
  onClear: () => void;
  onToggleSplit: (open: boolean) => void;
  onResolve: (lineId: string, action: LineAction, productId?: string) => void;
  onSplit?: (lineId: string, splits: ReceiptLineSplitInput[]) => Promise<boolean>;
}) {
  if (splitting && onSplit) {
    return (
      <ReceiptLineSplitForm
        totalQty={lineQty}
        busy={busy}
        onConfirm={(splits) => onSplit(lineId, splits)}
        onCancel={() => onToggleSplit(false)}
      />
    );
  }
  return (
    <div
      data-no-export="true"
      className="mt-2 flex flex-wrap items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50/70 p-2 font-sans"
    >
      {picked ? (
        <>
          <span className="max-w-[190px] truncate rounded border bg-white px-2 py-1 text-xs font-medium" title={picked.name}>
            {picked.name}
          </span>
          <Button
            type="button"
            size="sm"
            className="h-7 bg-emerald-600 px-2.5 text-xs text-white hover:bg-emerald-700"
            disabled={busy}
            onClick={() => onResolve(lineId, 'product', picked.id)}
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Confirm'}
          </Button>
          <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={busy} onClick={onClear}>
            Change
          </Button>
        </>
      ) : (
        <div className="w-[195px]">
          <PendingProductSearch
            label="Pick the product"
            onProductSelect={(p) =>
              onPick({
                id: p.id,
                name: p.variant_name && !p.name.includes(p.variant_name) ? `${p.name} [${p.variant_name}]` : p.name,
              })
            }
          />
        </div>
      )}
      {canSplit && onSplit && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 border-indigo-200 bg-white px-2 text-[11px] text-indigo-700 hover:bg-indigo-50"
          disabled={busy}
          title="Split this line into 2 or more products/variants"
          onClick={() => onToggleSplit(true)}
        >
          Split
        </Button>
      )}
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="h-7 bg-white px-2 text-[11px]"
        disabled={busy}
        title="Bag, discount, delivery fee, etc."
        onClick={() => onResolve(lineId, 'not_product')}
      >
        Not a product
      </Button>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="h-7 bg-white px-2 text-[11px]"
        disabled={busy}
        title="We don't have this product yet. The owners will add it."
        onClick={() => onResolve(lineId, 'not_in_list')}
      >
        Not in our list
      </Button>
    </div>
  );
}

export function DeliverySlipPaper({
  slip,
  onResolveLine,
  onSplitLine,
  resolvingLineId = null,
}: {
  slip: DeliverySlipItem;
  onResolveLine?: (lineId: string, action: LineAction, productId?: string) => Promise<boolean>;
  onSplitLine?: (lineId: string, splits: ReceiptLineSplitInput[]) => Promise<boolean>;
  resolvingLineId?: string | null;
}) {
  const { toast } = useToast();
  const slipRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState<'copy' | 'download' | null>(null);
  const [picked, setPicked] = useState<Record<string, { id: string; name: string }>>({});
  const [splittingIds, setSplittingIds] = useState<Record<string, boolean>>({});

  const downloadPng = async () => {
    if (!slipRef.current) return;
    setBusy('download');
    try {
      const dataUrl = await htmlToImage.toPng(slipRef.current, {
        backgroundColor: '#ffffff',
        pixelRatio: 2,
        filter: exportFilter,
      });
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `Delivery-Slip-${slip.dayKey}-${slip.slipNumber}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch {
      toast({ variant: 'destructive', title: 'Could not save slip image' });
    } finally {
      setBusy(null);
    }
  };

  const copyImage = async () => {
    if (!slipRef.current) return;
    setBusy('copy');
    try {
      const blob = await htmlToImage.toBlob(slipRef.current, {
        backgroundColor: '#ffffff',
        pixelRatio: 2,
        filter: exportFilter,
      });
      if (!blob) throw new Error('Failed to generate image');
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        toast({ title: 'Slip image copied', description: 'Paste it directly into Messenger or chat.' });
      } catch {
        await downloadPng();
        toast({ title: 'Slip image downloaded', description: 'Clipboard is unavailable on this browser.' });
      }
    } catch {
      toast({ variant: 'destructive', title: 'Could not copy slip image' });
    } finally {
      setBusy(null);
    }
  };

  const printSlip = () => {
    if (!slipRef.current) return;
    const win = window.open('', '_blank', 'width=420,height=700');
    if (!win) {
      window.print();
      return;
    }
    win.document.write(
      `<!doctype html><html><head><title>${slip.slipLabel}</title><style>
        body { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; margin: 24px; color: #0f172a; }
        .slip { max-width: 340px; margin: 0 auto; border: 2px dashed #cbd5e1; padding: 18px; }
        .hdr { text-align: center; border-bottom: 2px dashed #cbd5e1; padding-bottom: 12px; margin-bottom: 12px; }
        .row { display: flex; gap: 10px; padding: 6px 0; border-bottom: 1px solid #f1f5f9; font-size: 13px; }
        .qty { font-weight: 700; min-width: 36px; text-align: right; }
        .ftr { border-top: 2px dashed #cbd5e1; padding-top: 10px; margin-top: 12px; font-weight: 700; font-size: 13px; display: flex; justify-content: space-between; }
      </style></head><body><div class="slip">
        <div class="hdr">
          <div style="font-weight:700;font-size:14px;">NEGOSYANTENGPINOY.PH</div>
          <div style="font-size:12px;">DELIVERY SLIP · ${slip.slipLabel.toUpperCase()}</div>
          <div style="font-size:11px;color:#64748b;margin-top:4px;">${formatPhtDate(slip.createdAt)}</div>
        </div>
        ${slip.lines
          .map(
            (l) =>
              `<div class="row"><div class="qty">${l.qty}×</div><div style="flex:1;"><div>${l.description}</div>${
                l.matchedProductName && l.matchedProductName !== l.description
                  ? `<div style="font-size:11px;color:#475569;">→ ${l.matchedProductName}</div>`
                  : ''
              }</div></div>`,
          )
          .join('')}
        <div class="ftr"><span>TOTAL</span><span>${slip.totalItems} items · ${slip.totalQty} pcs</span></div>
      </div></body></html>`,
    );
    win.document.close();
    win.focus();
    win.print();
  };

  return (
    <div className="space-y-3">
      {/* Clean thermal-style Delivery Slip (no supplier, no prices) */}
      <div className="flex justify-center rounded-md border bg-slate-100 p-3 max-h-[62vh] overflow-y-auto">
        <div
          ref={slipRef}
          className={`w-full rounded border-2 border-dashed border-slate-300 bg-white p-5 font-mono text-slate-900 shadow-sm ${
            onResolveLine ? 'max-w-[440px]' : 'max-w-[340px]'
          }`}
        >
          <div className="border-b-2 border-dashed border-slate-300 pb-3 text-center">
            <p className="text-sm font-bold tracking-wide">NEGOSYANTENGPINOY.PH</p>
            <p className="text-xs font-semibold text-slate-700">DELIVERY SLIP · {slip.slipLabel.toUpperCase()}</p>
            <p className="mt-1 text-[11px] text-slate-500">{formatPhtDate(slip.createdAt)}</p>
          </div>

          <div className="my-3 flex justify-between border-b border-slate-200 pb-1 text-[11px] font-bold text-slate-500">
            <span>QTY / ITEM</span>
            <span>RECEIVED</span>
          </div>

          <div className="divide-y divide-slate-100">
            {slip.lines.map((line) => (
              <div key={line.id} className="py-2 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <span className="font-bold text-slate-900">{line.qty}× </span>
                    <span className="font-medium text-slate-900 break-words">{line.description}</span>
                    {line.matchedProductName && line.matchedProductName !== line.description && (
                      <p className="mt-0.5 text-[11px] text-slate-500 break-words">→ {line.matchedProductName}</p>
                    )}
                    {line.variantSplits.length > 0 && (
                      <p className="mt-0.5 text-[10px] text-slate-500">
                        {line.variantSplits.map((v) => `${v.productName.split(' - ').pop()}: ${v.receivedQty}`).join(', ')}
                      </p>
                    )}
                  </div>
                  <div className="shrink-0">
                    <LineStatusBadge status={line.status} qty={line.qty} receivedQty={line.receivedQty} />
                  </div>
                </div>

                {onResolveLine && line.status === 'unmatched' && (
                  <InlineMatchBar
                    lineId={line.id}
                    lineQty={line.qty}
                    busy={resolvingLineId === line.id}
                    picked={picked[line.id]}
                    splitting={!!splittingIds[line.id]}
                    canSplit={line.qty >= 2}
                    onPick={(choice) => setPicked((prev) => ({ ...prev, [line.id]: choice }))}
                    onClear={() =>
                      setPicked((prev) => {
                        const next = { ...prev };
                        delete next[line.id];
                        return next;
                      })
                    }
                    onToggleSplit={(open) => setSplittingIds((prev) => ({ ...prev, [line.id]: open }))}
                    onResolve={onResolveLine}
                    onSplit={onSplitLine}
                  />
                )}
              </div>
            ))}
          </div>

          <div className="mt-3 flex items-center justify-between border-t-2 border-dashed border-slate-300 pt-3 text-xs font-bold">
            <span>TOTAL</span>
            <span>{slip.totalItems} items · {slip.totalQty} pcs</span>
          </div>
        </div>
      </div>

      {/* Actions */}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" size="sm" variant="outline" onClick={printSlip} disabled={busy !== null}>
          <Printer className="mr-1.5 h-4 w-4" /> Print
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={downloadPng} disabled={busy !== null}>
          {busy === 'download' ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Download className="mr-1.5 h-4 w-4" />}
          Save PNG
        </Button>
        <Button type="button" size="sm" onClick={copyImage} disabled={busy !== null}>
          {busy === 'copy' ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Copy className="mr-1.5 h-4 w-4" />}
          Copy Image
        </Button>
      </div>
    </div>
  );
}
