'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronRight, FileText, Image as ImageIcon, Loader2, RotateCcw, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { DeliverySlipSuggestion, SnapReceiptCounterCheckItem } from '@/types';
import type { LineAction, ReceiptLineSplitInput } from '@/lib/services/purchase-receipt-service';
import { SnapReceiptCheckRow } from './snap-receipt-check-row';

const peso = (n: number) =>
  `₱${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const timeOf = (iso: string) =>
  new Date(iso).toLocaleString('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

function OverallBadge({ receipt }: { receipt: SnapReceiptCounterCheckItem }) {
  const { summary } = receipt;
  switch (summary.overallStatus) {
    case 'verified':
      return <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100">Checked ✓</Badge>;
    case 'mismatch':
      return (
        <Badge className="bg-red-100 text-red-800 hover:bg-red-100">
          {summary.mismatched + summary.removed} {summary.mismatched + summary.removed === 1 ? 'issue' : 'issues'}
        </Badge>
      );
    case 'waiting':
      return <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">Waiting</Badge>;
    case 'complete':
      return <Badge className="bg-blue-100 text-blue-800 hover:bg-blue-100">All matched</Badge>;
  }
}

export function SnapReceiptCheckCard({
  receipt,
  defaultExpanded,
  focused,
  busyKey,
  loadingPhoto,
  suggestionsByLine = {},
  loadingSuggestions = false,
  onLoadSuggestions,
  onOpenPhotos,
  onOpenStaffSlip,
  onDeleteReceipt,
  onToggleChecked,
  onEditLine,
  onResolveLine,
  onSplitLine,
  onUnmatchLine,
}: {
  receipt: SnapReceiptCounterCheckItem;
  defaultExpanded: boolean;
  focused: boolean;
  busyKey: string | null;
  loadingPhoto: boolean;
  suggestionsByLine?: Record<string, DeliverySlipSuggestion[]>;
  loadingSuggestions?: boolean;
  onLoadSuggestions?: () => void;
  onOpenPhotos: () => void;
  onOpenStaffSlip: () => void;
  onDeleteReceipt?: () => void;
  onToggleChecked: (receiptId: string, checked: boolean, note?: string) => Promise<boolean>;
  onEditLine: (lineId: string, qty: number, unitCost: number) => Promise<boolean>;
  onResolveLine: (lineId: string, action: LineAction, productId?: string, qty?: number, unitCost?: number) => Promise<boolean>;
  onSplitLine: (lineId: string, splits: ReceiptLineSplitInput[]) => Promise<boolean>;
  onUnmatchLine?: (lineId: string) => Promise<boolean>;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [noteMode, setNoteMode] = useState(false);
  const [note, setNote] = useState('');

  useEffect(() => {
    if (focused) setExpanded(true);
  }, [focused]);

  const hasUnresolved = receipt.summary.unmatched > 0 || receipt.summary.notInList > 0;
  useEffect(() => {
    if (expanded && hasUnresolved) onLoadSuggestions?.();
  }, [expanded, hasUnresolved, onLoadSuggestions]);

  const { summary } = receipt;
  const checking = busyKey === `check:${receipt.id}`;
  const deleting = busyKey === `delete-receipt:${receipt.id}`;
  const canDelete =
    summary.totalReceivedQty === 0 &&
    summary.shortCount === 0 &&
    !receipt.lines.some((l) => l.cancelledAfterPartial || l.receiveEvents.length > 0);
  const borderTone =
    summary.overallStatus === 'mismatch'
      ? 'border-red-200'
      : summary.overallStatus === 'verified'
        ? 'border-emerald-200'
        : 'border-slate-200';

  const confirmCheck = async () => {
    const ok = await onToggleChecked(receipt.id, true, note);
    if (ok) {
      setNoteMode(false);
      setNote('');
    }
  };

  return (
    <div id={`receipt-check-${receipt.id}`} className={`rounded-lg border bg-white overflow-hidden ${borderTone}`}>
      <div className="flex flex-col gap-3 bg-slate-50/70 p-3 sm:flex-row sm:items-center sm:justify-between">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex min-w-0 flex-1 items-start gap-2 text-left"
        >
          {expanded ? (
            <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
          ) : (
            <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
          )}
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-slate-900">
                {receipt.supplierName || 'Supplier not picked'}
              </span>
              <OverallBadge receipt={receipt} />
              <span className="text-xs text-slate-500">
                {timeOf(receipt.createdAt)}
                {receipt.createdBy ? ` · ${receipt.createdBy}` : ''}
              </span>
            </div>
            <p className="text-xs text-slate-600 tabular-nums">
              <span className="font-semibold text-slate-900">{summary.totalBoughtQty}</span> bought →{' '}
              <span
                className={`font-semibold ${
                  summary.totalReceivedQty === summary.totalBoughtQty && summary.activeLines > 0
                    ? 'text-emerald-700'
                    : 'text-slate-900'
                }`}
              >
                {summary.totalReceivedQty}
              </span>{' '}
              received
              {' · '}
              <span className="font-medium text-slate-800">{peso(summary.totalBoughtCost)}</span>
              {summary.exactMatch > 0 && (
                <span className="text-emerald-700"> · {summary.exactMatch} matched</span>
              )}
              {summary.shortCount > 0 && <span className="text-red-700"> · {summary.shortCount} short</span>}
              {summary.overCount > 0 && <span className="text-amber-700"> · {summary.overCount} over</span>}
              {summary.removed > 0 && <span className="text-red-700"> · {summary.removed} removed</span>}
              {summary.pending > 0 && <span className="text-slate-600"> · {summary.pending} pending</span>}
              {summary.unmatched > 0 && <span className="text-amber-700"> · {summary.unmatched} to match</span>}
              {summary.notInList > 0 && <span className="text-orange-700"> · {summary.notInList} not in list</span>}
            </p>
            {receipt.checkedAt && (
              <p className="text-xs text-emerald-700">
                Checked by {receipt.checkedByName || 'Owner'} on {timeOf(receipt.checkedAt)}
                {receipt.checkNote ? ` — "${receipt.checkNote}"` : ''}
              </p>
            )}
          </div>
        </button>

        <div className="flex flex-wrap items-center gap-2 pl-6 sm:pl-0">
          {receipt.photos.length > 0 && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 text-xs"
              disabled={loadingPhoto}
              onClick={onOpenPhotos}
            >
              {loadingPhoto ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <ImageIcon className="mr-1.5 h-3.5 w-3.5" />
              )}
              View photo{receipt.photos.length > 1 ? ` (${receipt.photos.length})` : ''}
            </Button>
          )}

          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 text-xs"
            onClick={onOpenStaffSlip}
          >
            <FileText className="mr-1.5 h-3.5 w-3.5" />
            Staff Slip
          </Button>

          {canDelete && onDeleteReceipt && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 border-red-200 text-xs text-red-600 hover:bg-red-50 hover:text-red-700"
              disabled={deleting || checking}
              onClick={onDeleteReceipt}
            >
              {deleting ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Trash2 className="mr-1.5 h-3.5 w-3.5" />
              )}
              Delete
            </Button>
          )}

          {receipt.checkedAt ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-8 text-xs text-slate-600"
              disabled={checking}
              onClick={() => onToggleChecked(receipt.id, false)}
            >
              {checking ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="mr-1 h-3.5 w-3.5" />}
              Reopen
            </Button>
          ) : noteMode ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <Input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Optional note (e.g. short settled)…"
                className="h-8 w-48 text-xs"
                maxLength={200}
              />
              <Button
                type="button"
                size="sm"
                className="h-8 bg-emerald-600 hover:bg-emerald-700 text-white text-xs"
                disabled={checking}
                onClick={confirmCheck}
              >
                {checking ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="mr-1 h-3.5 w-3.5" />}
                Save
              </Button>
              <Button type="button" size="sm" variant="ghost" className="h-8 text-xs" disabled={checking} onClick={() => setNoteMode(false)}>
                Cancel
              </Button>
            </div>
          ) : (
            <Button
              type="button"
              size="sm"
              className="h-8 bg-emerald-600 hover:bg-emerald-700 text-white text-xs"
              disabled={checking}
              onClick={() => setNoteMode(true)}
            >
              <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" /> Mark Checked
            </Button>
          )}
        </div>
      </div>

      {expanded && (
        <div className="border-t">
          {receipt.lines.length === 0 ? (
            <p className="p-4 text-xs text-slate-500">No readable lines were saved on this receipt.</p>
          ) : (
            <>
              <div className="hidden md:grid md:grid-cols-12 md:gap-3 border-b bg-white px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                <div className="col-span-3">Receipt Line (Bought)</div>
                <div className="col-span-3">CRM Product</div>
                <div className="col-span-2 text-right">Bought → Recv</div>
                <div className="col-span-2">Status</div>
                <div className="col-span-2">Received By</div>
              </div>
              <div className="divide-y">
                {receipt.lines.map((line) => (
                  <SnapReceiptCheckRow
                    key={line.id}
                    line={line}
                    busyKey={busyKey}
                    suggestions={suggestionsByLine[line.id]}
                    loadingSuggestions={loadingSuggestions}
                    onEditLine={onEditLine}
                    onResolveLine={onResolveLine}
                    onSplitLine={onSplitLine}
                    onUnmatchLine={onUnmatchLine}
                  />
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
