'use client';

import { useRef, useState } from 'react';
import * as htmlToImage from 'html-to-image';
import { Copy, Download, Loader2, Printer, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { DeliverySlipMatchBar } from '@/components/dashboard/inventory/delivery-slip-match-bar';
import { useToast } from '@/hooks/use-toast';
import type { LineAction, ReceiptLineSplitInput } from '@/lib/services/purchase-receipt-service';
import type { DeliverySlipItem, DeliverySlipLineStatus, DeliverySlipSuggestion } from '@/types';

const formatPhtDate = (iso: string) =>
  new Date(iso).toLocaleString('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

// Receipt text is OCR output: escape it before writing it into the print window.
const escapeHtml = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] || c);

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

export function DeliverySlipPaper({
  slip,
  suggestionsByLine = {},
  loadingSuggestions = false,
  onResolveLine,
  onSplitLine,
  onUnmatchLine,
  resolvingLineId = null,
}: {
  slip: DeliverySlipItem;
  suggestionsByLine?: Record<string, DeliverySlipSuggestion[]>;
  loadingSuggestions?: boolean;
  onResolveLine?: (lineId: string, action: LineAction, productId?: string) => Promise<boolean>;
  onSplitLine?: (lineId: string, splits: ReceiptLineSplitInput[]) => Promise<boolean>;
  onUnmatchLine?: (lineId: string) => Promise<boolean>;
  resolvingLineId?: string | null;
}) {
  const { toast } = useToast();
  const slipRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState<'copy' | 'download' | null>(null);
  const [picked, setPicked] = useState<Record<string, { id: string; name: string }>>({});
  const [splittingIds, setSplittingIds] = useState<Record<string, boolean>>({});
  const [showIgnored, setShowIgnored] = useState(false);

  const canUnmatch = (line: DeliverySlipItem['lines'][number]) =>
    line.status === 'pending' ||
    line.status === 'not_in_list' ||
    (line.status === 'removed' && !line.receivedElsewhere);

  const handleUnmatch = async (lineId: string) => {
    if (!onUnmatchLine) return;
    setPicked((prev) => {
      const next = { ...prev };
      delete next[lineId];
      return next;
    });
    setSplittingIds((prev) => {
      const next = { ...prev };
      delete next[lineId];
      return next;
    });
    await onUnmatchLine(lineId);
  };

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
      `<!doctype html><html><head><title>${escapeHtml(slip.slipLabel)}</title><style>
        body { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; margin: 24px; color: #0f172a; }
        .slip { max-width: 340px; margin: 0 auto; border: 2px dashed #cbd5e1; padding: 18px; }
        .hdr { text-align: center; border-bottom: 2px dashed #cbd5e1; padding-bottom: 12px; margin-bottom: 12px; }
        .row { display: flex; gap: 10px; padding: 6px 0; border-bottom: 1px solid #f1f5f9; font-size: 13px; }
        .qty { font-weight: 700; min-width: 36px; text-align: right; }
        .ftr { border-top: 2px dashed #cbd5e1; padding-top: 10px; margin-top: 12px; font-weight: 700; font-size: 13px; display: flex; justify-content: space-between; }
      </style></head><body><div class="slip">
        <div class="hdr">
          <div style="font-weight:700;font-size:14px;">NEGOSYANTENGPINOY.PH</div>
          <div style="font-size:12px;">DELIVERY SLIP · ${escapeHtml(slip.slipLabel.toUpperCase())}</div>
          <div style="font-size:11px;color:#64748b;margin-top:4px;">${formatPhtDate(slip.createdAt)}</div>
        </div>
        ${slip.lines
          .map(
            (l) =>
              `<div class="row"><div class="qty">${l.qty}×</div><div style="flex:1;"><div>${escapeHtml(l.description)}</div>${
                l.matchedProductName && l.matchedProductName !== l.description
                  ? `<div style="font-size:11px;color:#475569;">→ ${escapeHtml(l.matchedProductName)}</div>`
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
      <div className="rounded-md border bg-slate-100 p-3 max-h-[62vh] overflow-y-auto">
        <div
          ref={slipRef}
          className={`mx-auto w-full rounded border-2 border-dashed border-slate-300 bg-white p-5 font-mono text-slate-900 shadow-sm ${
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
                  <div className="shrink-0 flex flex-col items-end gap-1">
                    <LineStatusBadge status={line.status} qty={line.qty} receivedQty={line.receivedQty} />
                    {onUnmatchLine && line.status === 'removed' && line.receivedElsewhere && (
                      <span data-no-export="true" className="max-w-[130px] text-right font-sans text-[10px] text-slate-500">
                        Received on another delivery
                      </span>
                    )}
                    {onUnmatchLine && canUnmatch(line) && (
                      <button
                        type="button"
                        data-no-export="true"
                        disabled={resolvingLineId !== null}
                        onClick={() => handleUnmatch(line.id)}
                        title={
                          line.status === 'pending'
                            ? 'Change matched product (removes from Pending Incoming Items until re-matched)'
                            : 'Re-open this line to match it to a product'
                        }
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-sans text-[10px] font-medium text-indigo-700 hover:bg-indigo-50 disabled:opacity-50"
                      >
                        {resolvingLineId === line.id ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <RotateCcw className="h-3 w-3" />
                        )}
                        {line.status === 'removed' ? 'Re-match' : line.status === 'not_in_list' ? 'Match' : 'Change'}
                      </button>
                    )}
                  </div>
                </div>

                {onResolveLine && line.status === 'unmatched' && (
                  <DeliverySlipMatchBar
                    lineId={line.id}
                    lineQty={line.qty}
                    busy={resolvingLineId === line.id}
                    picked={picked[line.id]}
                    splitting={!!splittingIds[line.id]}
                    canSplit={line.qty >= 2}
                    suggestions={suggestionsByLine[line.id]}
                    loadingSuggestions={loadingSuggestions}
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

        {onUnmatchLine && (slip.ignoredLines?.length ?? 0) > 0 && (
          <div data-no-export="true" className="mx-auto mt-2.5 max-w-[440px] rounded border border-slate-200 bg-white px-3 py-2 text-xs">
            <button
              type="button"
              onClick={() => setShowIgnored((v) => !v)}
              className="flex w-full items-center justify-between text-left font-medium text-slate-600 hover:text-slate-900"
            >
              <span>
                {slip.ignoredLines!.length} {slip.ignoredLines!.length === 1 ? 'item' : 'items'} marked &apos;Not a product&apos;
              </span>
              <span className="text-[11px] text-indigo-700">{showIgnored ? 'Hide' : 'Show'}</span>
            </button>
            {showIgnored && (
              <div className="mt-2 divide-y divide-slate-100 border-t border-slate-100 pt-1">
                {slip.ignoredLines!.map((ig) => (
                  <div key={ig.id} className="flex items-center justify-between gap-2 py-1.5">
                    <span className="min-w-0 truncate text-slate-700">
                      <span className="font-mono font-semibold">{ig.qty}× </span>
                      {ig.description}
                    </span>
                    <button
                      type="button"
                      disabled={resolvingLineId !== null}
                      onClick={() => handleUnmatch(ig.id)}
                      className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-indigo-700 hover:bg-indigo-50 disabled:opacity-50"
                    >
                      {resolvingLineId === ig.id ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <RotateCcw className="h-3 w-3" />
                      )}
                      Undo
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Actions */}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" size="sm" variant="outline" onClick={printSlip} disabled={busy !== null}>
          <Printer className="mr-1.5 h-4 w-4" /> Print
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={downloadPng} disabled={busy !== null}>
          <Download className="mr-1.5 h-4 w-4" /> Save PNG
        </Button>
        <Button type="button" size="sm" onClick={copyImage} disabled={busy !== null}>
          <Copy className="mr-1.5 h-4 w-4" /> Copy Image
        </Button>
      </div>
    </div>
  );
}
