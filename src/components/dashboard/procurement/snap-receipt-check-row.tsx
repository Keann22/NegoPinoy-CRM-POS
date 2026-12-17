'use client';

import { useState } from 'react';
import { Check, Loader2, Pencil, RotateCcw, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PendingProductSearch } from '@/components/dashboard/inventory/pending-product-search';
import { ReceiptLineSplitForm } from '@/components/dashboard/inventory/receipt-line-split-form';
import type { DeliverySlipSuggestion, SnapReceiptCounterCheckLine, SnapReceiptLineCheckStatus } from '@/types';
import type { LineAction, ReceiptLineSplitInput } from '@/lib/services/purchase-receipt-service';

const peso = (n: number) =>
  `₱${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const shortTime = (iso: string) =>
  new Date(iso).toLocaleString('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

function StatusPill({ status, diff }: { status: SnapReceiptLineCheckStatus; diff: number | null }) {
  switch (status) {
    case 'matched':
      return <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100">✓ Match</Badge>;
    case 'short':
      return <Badge className="bg-red-100 text-red-800 hover:bg-red-100">{diff} Short</Badge>;
    case 'over':
      return <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">+{diff} Over</Badge>;
    case 'pending':
      return <Badge variant="secondary">Pending</Badge>;
    case 'removed':
      return <Badge className="bg-red-100 text-red-800 hover:bg-red-100">PO Removed</Badge>;
    case 'unmatched':
      return <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">Waiting to match</Badge>;
    case 'not_in_list':
      return <Badge className="bg-orange-100 text-orange-800 hover:bg-orange-100">Not in list</Badge>;
    case 'not_product':
      return <Badge variant="outline" className="text-slate-500">Not a product</Badge>;
  }
}

export function SnapReceiptCheckRow({
  line,
  busyKey,
  suggestions = [],
  loadingSuggestions = false,
  onEditLine,
  onResolveLine,
  onSplitLine,
  onUnmatchLine,
}: {
  line: SnapReceiptCounterCheckLine;
  busyKey: string | null;
  suggestions?: DeliverySlipSuggestion[];
  loadingSuggestions?: boolean;
  onEditLine: (lineId: string, qty: number, unitCost: number) => Promise<boolean>;
  onResolveLine: (lineId: string, action: LineAction, productId?: string, qty?: number, unitCost?: number) => Promise<boolean>;
  onSplitLine: (lineId: string, splits: ReceiptLineSplitInput[]) => Promise<boolean>;
  onUnmatchLine?: (lineId: string) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  const [splitting, setSplitting] = useState(false);
  const [qtyStr, setQtyStr] = useState(String(line.boughtQty));
  const [costStr, setCostStr] = useState(String(line.unitCost));
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(null);

  const isBusy = busyKey === `edit:${line.id}` || busyKey === `resolve:${line.id}`;
  const canResolve = line.lineStatus === 'unmatched' || line.lineStatus === 'not_in_list';
  const rowBg =
    line.checkStatus === 'short' || line.checkStatus === 'removed'
      ? 'bg-red-50/50'
      : line.checkStatus === 'over'
        ? 'bg-amber-50/40'
        : canResolve
          ? 'bg-amber-50/25'
          : '';

  const startEdit = () => {
    setQtyStr(String(line.boughtQty));
    setCostStr(String(line.unitCost));
    setEditing(true);
  };

  const saveEdit = async () => {
    const ok = await onEditLine(line.id, Number(qtyStr), Number(costStr));
    if (ok) setEditing(false);
  };

  return (
    <div className={`p-3 text-sm ${rowBg}`}>
      <div className="grid grid-cols-1 gap-2 md:grid-cols-12 md:items-start md:gap-3">
        {/* Receipt line text & cost */}
        <div className="md:col-span-3 min-w-0">
          <p className="font-mono text-xs font-semibold text-slate-900 break-words">&quot;{line.description}&quot;</p>
          {editing ? (
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <label className="text-[11px] text-slate-500">
                Qty
                <input
                  type="number"
                  min={1}
                  step={1}
                  inputMode="numeric"
                  value={qtyStr}
                  onChange={(e) => setQtyStr(e.target.value)}
                  className="ml-1 w-14 rounded border border-indigo-300 bg-white px-1.5 py-0.5 text-xs"
                />
              </label>
              <label className="text-[11px] text-slate-500">
                ₱
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  inputMode="decimal"
                  value={costStr}
                  onChange={(e) => setCostStr(e.target.value)}
                  className="ml-1 w-20 rounded border border-indigo-300 bg-white px-1.5 py-0.5 text-xs"
                />
              </label>
              <Button size="sm" className="h-6 px-2 bg-emerald-600 hover:bg-emerald-700 text-white" onClick={saveEdit} disabled={isBusy}>
                {isBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
              </Button>
              <Button size="sm" variant="ghost" className="h-6 px-1.5" onClick={() => setEditing(false)} disabled={isBusy}>
                <X className="h-3 w-3" />
              </Button>
            </div>
          ) : (
            <div className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500">
              <span>{peso(line.unitCost)} ea · {peso(line.lineTotal)}</span>
              <button
                type="button"
                onClick={startEdit}
                className="inline-flex items-center rounded p-0.5 text-indigo-600 hover:bg-indigo-50"
                title="Edit receipt qty or unit cost"
              >
                <Pencil className="h-3 w-3" />
              </button>
            </div>
          )}
        </div>

        {/* Matched CRM Product */}
        <div className="md:col-span-3 min-w-0">
          {line.productName ? (
            <>
              <p className="font-medium text-slate-800 break-words">{line.productName}</p>
              <p className="text-[11px] text-slate-500">
                {line.matchedBy === 'staff' && line.resolvedByName
                  ? `Matched by ${line.resolvedByName}`
                  : line.matchedBy === 'alias_fuzzy'
                    ? 'Auto (close alias)'
                    : line.matchedBy
                      ? `Auto (${line.matchedBy})`
                      : 'Matched'}
              </p>
              {onUnmatchLine && (line.checkStatus === 'pending' || line.checkStatus === 'removed') && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => onUnmatchLine(line.id)}
                  className="mt-1 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-indigo-700 hover:bg-indigo-50 disabled:opacity-50"
                >
                  {isBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <RotateCcw className="h-3 w-3" />}
                  {line.checkStatus === 'removed' ? 'Re-match' : 'Change product'}
                </button>
              )}
            </>
          ) : canResolve ? (
            <div className="space-y-1.5">
              {splitting ? (
                <ReceiptLineSplitForm
                  totalQty={line.boughtQty}
                  busy={isBusy}
                  onConfirm={(splits) => onSplitLine(line.id, splits)}
                  onCancel={() => setSplitting(false)}
                />
              ) : picked ? (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="max-w-full break-words whitespace-normal rounded border bg-white px-2 py-0.5 text-xs leading-snug">
                    {picked.name}
                  </span>
                  <Button
                    size="sm"
                    className="h-6 px-2 text-xs bg-emerald-600 hover:bg-emerald-700 text-white"
                    disabled={isBusy}
                    onClick={() => onResolveLine(line.id, 'product', picked.id)}
                  >
                    {isBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Record'}
                  </Button>
                  <Button size="sm" variant="ghost" className="h-6 px-1.5 text-xs" disabled={isBusy} onClick={() => setPicked(null)}>
                    Change
                  </Button>
                </div>
              ) : (
                <div className="space-y-1.5">
                  {(loadingSuggestions || suggestions.length > 0) && (
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="text-[10px] text-slate-400">
                        {loadingSuggestions ? 'Finding suggestions…' : 'Suggested:'}
                      </span>
                      {suggestions.map((s) => (
                        <button
                          key={s.productId}
                          type="button"
                          disabled={isBusy}
                          onClick={() => setPicked({ id: s.productId, name: s.productName })}
                          className="inline-flex max-w-full items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-left text-[11px] font-medium leading-snug text-indigo-800 hover:bg-indigo-100"
                        >
                          <span className="break-words whitespace-normal">{s.productName}</span>
                          {s.onBuyList && (
                            <span className="shrink-0 rounded bg-emerald-100 px-1 text-[9px] font-semibold text-emerald-800">
                              Buy list
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-1">
                    <div className="w-[180px]">
                      <PendingProductSearch
                        label="Match product…"
                        onProductSelect={(p) =>
                          setPicked({
                            id: p.id,
                            name: p.variant_name && !p.name.includes(p.variant_name) ? `${p.name} [${p.variant_name}]` : p.name,
                          })
                        }
                      />
                    </div>
                    {line.boughtQty >= 2 && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 border-indigo-200 px-2 text-[11px] text-indigo-700 hover:bg-indigo-50"
                        disabled={isBusy}
                        onClick={() => setSplitting(true)}
                      >
                        Split
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-[11px]"
                      disabled={isBusy}
                      onClick={() => onResolveLine(line.id, 'not_product')}
                    >
                      Not a product
                    </Button>
                  </div>
                </div>
              )}
              {line.resolvedByName && (
                <p className="text-[11px] text-slate-500">Marked by {line.resolvedByName}</p>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <span>{line.resolvedByName ? `Marked by ${line.resolvedByName}` : '—'}</span>
              {onUnmatchLine && line.lineStatus === 'not_product' && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => onUnmatchLine(line.id)}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-indigo-700 hover:bg-indigo-50 disabled:opacity-50"
                >
                  {isBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <RotateCcw className="h-3 w-3" />}
                  Undo
                </button>
              )}
            </div>
          )}
        </div>

        {/* Bought vs Received */}
        <div className="md:col-span-2 flex items-center gap-3 md:justify-end tabular-nums">
          <div className="text-left md:text-right">
            <span className="text-[10px] uppercase text-slate-400 md:hidden block">Bought</span>
            <span className="font-semibold text-slate-900">{line.boughtQty}</span>
          </div>
          <span className="text-slate-300">→</span>
          <div className="text-left md:text-right">
            <span className="text-[10px] uppercase text-slate-400 md:hidden block">Received</span>
            <span
              className={`font-semibold ${
                line.checkStatus === 'matched'
                  ? 'text-emerald-700'
                  : line.checkStatus === 'short' || line.checkStatus === 'removed'
                    ? 'text-red-700'
                    : line.checkStatus === 'over'
                      ? 'text-amber-700'
                      : 'text-slate-600'
              }`}
            >
              {line.lineStatus === 'not_product' ? '—' : line.receivedQty}
            </span>
          </div>
        </div>

        {/* Status badge */}
        <div className="md:col-span-2">
          <StatusPill status={line.checkStatus} diff={line.diff} />
          {line.variantSplits.length > 0 && (
            <div className="mt-1 flex flex-wrap gap-1">
              {line.variantSplits.map((v) => (
                <span key={v.productId} className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-700">
                  {v.productName.split(' - ').pop()}: {v.receivedQty}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Received By / Notes */}
        <div className="md:col-span-2 text-xs text-slate-600 space-y-0.5">
          {line.receiveEvents.length > 0 ? (
            line.receiveEvents.map((ev) => (
              <div key={ev.movementId}>
                <span className="font-medium text-slate-800">{ev.by || 'Staff'}</span>
                <span className="text-slate-400"> · {shortTime(ev.at)}</span>
                {ev.reason && ev.reason !== 'Received from PO' && (
                  <p className="text-[11px] text-amber-800">{ev.reason}</p>
                )}
              </div>
            ))
          ) : line.otherPoHint ? (
            <p className="text-[11px] text-amber-800">
              PO line removed · {line.otherPoHint.qty} pcs received on another PO ({shortTime(line.otherPoHint.at)})
            </p>
          ) : line.checkStatus === 'removed' ? (
            <p className="text-[11px] text-red-700">PO line removed before receiving</p>
          ) : line.checkStatus === 'pending' ? (
            <p className="text-[11px] text-slate-400">Waiting for staff to receive</p>
          ) : null}
          {line.cancelledAfterPartial && (
            <p className="text-[11px] text-slate-500">Remaining PO qty was cancelled</p>
          )}
        </div>
      </div>
    </div>
  );
}
