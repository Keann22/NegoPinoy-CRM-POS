'use client';

import { useRef, useState } from 'react';
import { Copy, Download, Loader2, Printer, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DeliverySlipMatchBar } from '@/components/dashboard/inventory/delivery-slip-match-bar';
import {
  DeliverySlipLineStatusBadge,
  DeliverySlipReceiveBar,
} from '@/components/dashboard/inventory/delivery-slip-receive-bar';
import { useSlipReceiveDrafts } from '@/hooks/useSlipReceiveDrafts';
import { warehouseLabel } from '@/lib/warehouse-labels';
import { useToast } from '@/hooks/use-toast';
import {
  copyDeliverySlipImage,
  downloadDeliverySlipPng,
  printDeliverySlip,
} from '@/lib/delivery-slip-print';
import type { LineAction, ReceiptLineSplitInput } from '@/lib/services/purchase-receipt-service';
import type {
  DeliverySlipItem,
  DeliverySlipSuggestion,
  PendingPosReceivePayloadItem,
  ReceiveLinesResult,
  Warehouse,
} from '@/types';

const formatPhtDate = (iso: string) =>
  new Date(iso).toLocaleString('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

export function DeliverySlipPaper({
  slip,
  suggestionsByLine = {},
  loadingSuggestions = false,
  onResolveLine,
  onSplitLine,
  onUnmatchLine,
  resolvingLineId = null,
  warehouses = [],
  targetWarehouseId = '',
  onTargetWarehouseChange,
  onReceiveLines,
  onCloseShort,
  receivingKey = null,
}: {
  slip: DeliverySlipItem;
  suggestionsByLine?: Record<string, DeliverySlipSuggestion[]>;
  loadingSuggestions?: boolean;
  onResolveLine?: (lineId: string, action: LineAction, productId?: string) => Promise<boolean>;
  onSplitLine?: (lineId: string, splits: ReceiptLineSplitInput[]) => Promise<boolean>;
  onUnmatchLine?: (lineId: string) => Promise<boolean>;
  resolvingLineId?: string | null;
  warehouses?: Warehouse[];
  targetWarehouseId?: string;
  onTargetWarehouseChange?: (id: string) => void;
  onReceiveLines?: (receives: PendingPosReceivePayloadItem[], label?: string, key?: string) => Promise<ReceiveLinesResult>;
  onCloseShort?: (poItemId: string, productLabel: string, seenRemainingQty: number, key?: string) => Promise<boolean>;
  receivingKey?: string | null;
}) {
  const { toast } = useToast();
  const slipRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState<'copy' | 'download' | null>(null);
  const [picked, setPicked] = useState<Record<string, { id: string; name: string }>>({});
  const [splittingIds, setSplittingIds] = useState<Record<string, boolean>>({});
  const [showIgnored, setShowIgnored] = useState(false);

  const receivableLines = slip.lines.filter((l) => !!l.receive);
  const canReceive = !!onReceiveLines && receivableLines.length > 0;
  const anyBusy = resolvingLineId !== null || receivingKey !== null;
  const { drafts, changeDraft, clearDrafts, receiveSingle, receiveAll, fillBlanks } = useSlipReceiveDrafts(receivableLines, onReceiveLines);

  const canUnmatch = (line: DeliverySlipItem['lines'][number]) =>
    line.status === 'pending' ||
    line.status === 'not_in_list' ||
    (line.status === 'removed' && !line.receivedElsewhere);

  const handleUnmatch = async (lineId: string) => {
    if (!onUnmatchLine) return;
    const ok = await onUnmatchLine(lineId);
    if (!ok) return;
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
    clearDrafts([lineId]);
  };

  const downloadPng = async () => {
    if (!slipRef.current) return;
    setBusy('download');
    try {
      await downloadDeliverySlipPng(slipRef.current, slip);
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
      const mode = await copyDeliverySlipImage(slipRef.current, slip);
      toast(
        mode === 'copied'
          ? { title: 'Slip image copied', description: 'Paste it directly into Messenger or chat.' }
          : { title: 'Slip image downloaded', description: 'Clipboard is unavailable on this browser.' },
      );
    } catch {
      toast({ variant: 'destructive', title: 'Could not copy slip image' });
    } finally {
      setBusy(null);
    }
  };

  const handleCloseShort = async (line: DeliverySlipItem['lines'][number]) => {
    if (!onCloseShort || !line.receive) return;
    const label = line.matchedProductName || line.description;
    // Closes the whole purchase line, which can cover more than this slip line.
    const dropped = line.receive.poItemRemainingQty;
    if (
      !confirm(
        `Close short for ${label}? ${dropped} ${dropped === 1 ? "pc" : "pcs"} not delivered will be dropped from the purchase ` +
          "(NOT added to stock). Only do this if they are not coming.",
      )
    ) {
      return;
    }
    const ok = await onCloseShort(line.receive.poItemId, label, dropped, `close:${line.id}`);
    if (ok) clearDrafts([line.id]);
  };

  const printSlip = () => {
    if (!slipRef.current) return;
    printDeliverySlip(slip);
  };

  return (
    <div className="space-y-3">
      {canReceive && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-indigo-200 bg-indigo-50/60 px-3 py-1.5 text-xs">
          <span className="font-medium text-indigo-950">
            {receivableLines.length} {receivableLines.length === 1 ? 'item' : 'items'} ready to receive
          </span>
          {warehouses.length > 0 && (
            <label className="flex items-center gap-1.5">
              <span className="text-slate-600">Receive to:</span>
              <select
                value={targetWarehouseId}
                disabled={anyBusy}
                onChange={(e) => onTargetWarehouseChange?.(e.target.value)}
                className="h-7 rounded border border-indigo-200 bg-white px-2 text-xs font-semibold text-indigo-900 focus:outline-none"
              >
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {warehouseLabel(w.code, w.name)}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}

      {/* Clean thermal-style Delivery Slip (no supplier, no prices) */}
      <div className="rounded-md border bg-slate-100 p-3 max-h-[62vh] overflow-y-auto">
        <div
          ref={slipRef}
          className={`mx-auto w-full rounded border-2 border-dashed border-slate-300 bg-white p-5 font-mono text-slate-900 shadow-sm ${
            onResolveLine || onReceiveLines ? 'max-w-[480px]' : 'max-w-[340px]'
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
                    <DeliverySlipLineStatusBadge status={line.status} qty={line.qty} receivedQty={line.receivedQty} />
                    {onUnmatchLine && line.status === 'removed' && line.receivedElsewhere && (
                      <span data-no-export="true" className="max-w-[130px] text-right font-sans text-[10px] text-slate-500">
                        Received on another delivery
                      </span>
                    )}
                    {onUnmatchLine && canUnmatch(line) && (
                      <button
                        type="button"
                        data-no-export="true"
                        disabled={anyBusy}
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
                    disabled={anyBusy}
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

                {onReceiveLines && !line.receive && line.receiveOnPendingList && (
                  <p data-no-export="true" className="mt-1.5 rounded bg-slate-50 px-2 py-1 font-sans text-[11px] text-slate-600">
                    The rest is waiting per variant: receive it under Pending Incoming Items below.
                  </p>
                )}

                {onReceiveLines && line.receive && (
                  <DeliverySlipReceiveBar
                    line={line}
                    draft={drafts[line.id]}
                    busy={receivingKey === line.id}
                    closeShortBusy={receivingKey === `close:${line.id}`}
                    disabled={anyBusy}
                    onChange={(next) => changeDraft(line.id, next)}
                    onReceiveSingle={() => receiveSingle(line)}
                    onCloseShort={onCloseShort ? () => handleCloseShort(line) : undefined}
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
                      disabled={anyBusy}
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
      <div className="flex flex-wrap items-center justify-between gap-2">
        {canReceive ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="outline" onClick={fillBlanks} disabled={anyBusy}>
              Fill Blanks with Expected
            </Button>
            <Button
              type="button"
              size="sm"
              className="bg-indigo-600 text-white hover:bg-indigo-700"
              onClick={receiveAll}
              disabled={anyBusy}
            >
              {receivingKey === 'all' && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              Receive All Entered
            </Button>
          </div>
        ) : (
          <div />
        )}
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
    </div>
  );
}
