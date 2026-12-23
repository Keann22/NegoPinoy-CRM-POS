'use client';

import { useMemo, useState } from 'react';
import { Loader2, RefreshCw, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useSnapReceiptCheck } from '@/hooks/useSnapReceiptCheck';
import type {
  DeliverySlipItem,
  DeliverySlipLineStatus,
  SnapReceiptCounterCheckItem,
  SnapReceiptDaysOption,
} from '@/types';
import { DeliverySlipDialog } from '@/components/dashboard/inventory/delivery-slip-dialog';
import { DeleteReceiptDialog } from './delete-receipt-dialog';
import { SnapReceiptCheckCard } from './snap-receipt-check-card';
import { SnapReceiptPhotoDialog } from './snap-receipt-photo-dialog';

const phtDayKey = (iso: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date(iso));

function toStaffSlip(receipt: SnapReceiptCounterCheckItem): DeliverySlipItem {
  const lines = receipt.lines
    .filter((l) => l.checkStatus !== 'not_product')
    .map((l) => ({
      id: l.id,
      description: l.description,
      matchedProductName: l.productName,
      qty: l.boughtQty,
      receivedQty: l.receivedQty,
      status: l.checkStatus as DeliverySlipLineStatus,
      variantSplits: l.variantSplits.map((v) => ({
        productName: v.productName,
        receivedQty: v.receivedQty,
      })),
    }));
  return {
    id: receipt.id,
    slipNumber: 1,
    slipLabel: 'Staff Slip',
    createdAt: receipt.createdAt,
    dayKey: phtDayKey(receipt.createdAt),
    totalItems: lines.length,
    totalQty: lines.reduce((s, l) => s + l.qty, 0),
    totalReceivedQty: lines.reduce((s, l) => s + l.receivedQty, 0),
    matchedCount: lines.filter((l) => l.status === 'matched').length,
    pendingCount: lines.filter((l) => l.status === 'pending').length,
    shortCount: lines.filter((l) => l.status === 'short').length,
    unmatchedCount: lines.filter((l) => l.status === 'unmatched').length,
    notInListCount: lines.filter((l) => l.status === 'not_in_list').length,
    lines,
  };
}

type FilterMode = 'needs_attention' | 'mismatches' | 'waiting' | 'all' | 'checked';

const peso = (n: number) =>
  `₱${n.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;

export function SnapReceiptCheckTab({
  active,
  focusedReceiptId,
  onReceiptMutated,
}: {
  active: boolean;
  focusedReceiptId: string | null;
  onReceiptMutated?: (deletedReceiptId?: string) => void;
}) {
  const {
    days,
    setDays,
    receipts,
    suppliers,
    loading,
    error,
    busyKey,
    photosByReceipt,
    loadingPhotoId,
    suggestionsByReceipt,
    loadingSuggestionsId,
    load,
    loadPhotos,
    loadSuggestions,
    toggleChecked,
    editLine,
    resolveLine,
    splitLine,
    unmatchLine,
    deleteReceipt,
    deletePhoto,
  } = useSnapReceiptCheck(active);

  const [filter, setFilter] = useState<FilterMode>(focusedReceiptId ? 'all' : 'needs_attention');
  const [supplierFilter, setSupplierFilter] = useState<string>('');
  const [search, setSearch] = useState('');
  const [photoDialog, setPhotoDialog] = useState<{ receiptId: string; title: string } | null>(null);
  const [staffSlip, setStaffSlip] = useState<DeliverySlipItem | null>(null);
  const [confirmDeleteReceipt, setConfirmDeleteReceipt] = useState<SnapReceiptCounterCheckItem | null>(null);

  const counts = useMemo(
    () => ({
      needs_attention: receipts.filter((r) => !r.checkedAt).length,
      mismatches: receipts.filter((r) => r.summary.mismatched > 0 || r.summary.removed > 0).length,
      waiting: receipts.filter(
        (r) => r.summary.pending > 0 || r.summary.unmatched > 0 || r.summary.notInList > 0,
      ).length,
      all: receipts.length,
      checked: receipts.filter((r) => !!r.checkedAt).length,
    }),
    [receipts],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return receipts.filter((r: SnapReceiptCounterCheckItem) => {
      if (filter === 'needs_attention' && r.checkedAt) return false;
      if (filter === 'mismatches' && r.summary.mismatched === 0 && r.summary.removed === 0) return false;
      if (
        filter === 'waiting' &&
        r.summary.pending === 0 &&
        r.summary.unmatched === 0 &&
        r.summary.notInList === 0
      ) {
        return false;
      }
      if (filter === 'checked' && !r.checkedAt) return false;
      if (supplierFilter && r.supplierId !== supplierFilter) return false;
      if (q) {
        const supplierMatch = (r.supplierName || '').toLowerCase().includes(q);
        const lineMatch = r.lines.some(
          (l) =>
            l.description.toLowerCase().includes(q) ||
            (l.productName || '').toLowerCase().includes(q),
        );
        if (!supplierMatch && !lineMatch) return false;
      }
      return true;
    });
  }, [receipts, filter, supplierFilter, search]);

  const kpis = useMemo(() => {
    let matched = 0;
    let mismatched = 0;
    let waiting = 0;
    let cost = 0;
    for (const r of filtered) {
      matched += r.summary.exactMatch;
      mismatched += r.summary.mismatched + r.summary.removed;
      waiting += r.summary.pending + r.summary.unmatched + r.summary.notInList;
      cost += r.summary.totalBoughtCost;
    }
    return { receipts: filtered.length, matched, mismatched, waiting, cost };
  }, [filtered]);

  const openPhotoModal = async (receipt: SnapReceiptCounterCheckItem) => {
    const title = receipt.supplierName ? `${receipt.supplierName} — Receipt Photo` : 'Receipt Photo';
    setPhotoDialog({ receiptId: receipt.id, title });
    await loadPhotos(receipt.id);
  };

  const photoDialogReceipt = photoDialog
    ? receipts.find((r) => r.id === photoDialog.receiptId) || null
    : null;

  const canDeletePhotoFromDialog = (photoId: string) => {
    if (!photoDialogReceipt) return false;
    const photoLines = photoDialogReceipt.lines.filter((l) => l.photoId === photoId);
    return !photoLines.some(
      (l) => l.receivedQty > 0 || l.cancelledAfterPartial || l.checkStatus === 'short' || l.receiveEvents.length > 0,
    );
  };

  const pills: { key: FilterMode; label: string; count: number }[] = [
    { key: 'needs_attention', label: 'Needs Attention', count: counts.needs_attention },
    { key: 'mismatches', label: 'Mismatches', count: counts.mismatches },
    { key: 'waiting', label: 'Waiting on Staff', count: counts.waiting },
    { key: 'all', label: 'All', count: counts.all },
    { key: 'checked', label: 'Checked ✓', count: counts.checked },
  ];

  return (
    <div className="space-y-4">
      {/* Controls */}
      <div className="flex flex-wrap items-center gap-2">
        <select
          className="h-9 rounded-md border bg-white px-2.5 text-sm"
          value={days}
          onChange={(e) => setDays(e.target.value as SnapReceiptDaysOption)}
        >
          <option value="7">Last 7 days</option>
          <option value="14">Last 14 days</option>
          <option value="30">Last 30 days</option>
          <option value="90">Last 90 days</option>
          <option value="all">All (latest 200)</option>
        </select>

        <select
          className="h-9 rounded-md border bg-white px-2.5 text-sm max-w-[200px]"
          value={supplierFilter}
          onChange={(e) => setSupplierFilter(e.target.value)}
        >
          <option value="">All suppliers</option>
          {suppliers.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>

        <div className="relative flex-1 min-w-[180px]">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search supplier, receipt text, or product…"
            className="h-9 pl-8 text-sm bg-white"
          />
        </div>

        <Button type="button" size="sm" variant="outline" className="h-9" onClick={() => load()} disabled={loading}>
          <RefreshCw className={`mr-1.5 h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      {/* Filter pills */}
      <div className="flex flex-wrap gap-1.5">
        {pills.map((p) => (
          <button
            key={p.key}
            type="button"
            onClick={() => setFilter(p.key)}
            className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
              filter === p.key
                ? 'border-indigo-600 bg-indigo-600 text-white'
                : 'bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            {p.label} ({p.count})
          </button>
        ))}
      </div>

      {/* Summary strip */}
      {!loading && !error && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          <div className="rounded-md border bg-white px-3 py-2">
            <p className="text-[11px] text-slate-500">Receipts</p>
            <p className="text-base font-bold text-slate-900 tabular-nums">{kpis.receipts}</p>
          </div>
          <div className="rounded-md border bg-white px-3 py-2">
            <p className="text-[11px] text-slate-500">Exact Matches</p>
            <p className="text-base font-bold text-emerald-700 tabular-nums">{kpis.matched}</p>
          </div>
          <div className="rounded-md border bg-white px-3 py-2">
            <p className="text-[11px] text-slate-500">Mismatches / Removed</p>
            <p className={`text-base font-bold tabular-nums ${kpis.mismatched > 0 ? 'text-red-700' : 'text-slate-900'}`}>
              {kpis.mismatched}
            </p>
          </div>
          <div className="rounded-md border bg-white px-3 py-2">
            <p className="text-[11px] text-slate-500">Waiting / Unmatched</p>
            <p className={`text-base font-bold tabular-nums ${kpis.waiting > 0 ? 'text-amber-700' : 'text-slate-900'}`}>
              {kpis.waiting}
            </p>
          </div>
          <div className="col-span-2 sm:col-span-1 rounded-md border bg-white px-3 py-2">
            <p className="text-[11px] text-slate-500">Bought Total</p>
            <p className="text-base font-bold text-slate-900 tabular-nums">{peso(kpis.cost)}</p>
          </div>
        </div>
      )}

      {/* List */}
      {loading ? (
        <div className="flex items-center justify-center py-12 text-sm text-slate-500">
          <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Loading snapped receipts…
        </div>
      ) : error ? (
        <div className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</div>
      ) : filtered.length === 0 ? (
        <div className="rounded-lg border bg-slate-50 py-12 text-center text-sm text-slate-500">
          No receipts match this filter.
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((r) => (
            <SnapReceiptCheckCard
              key={r.id}
              receipt={r}
              defaultExpanded={
                focusedReceiptId === r.id ||
                r.summary.mismatched > 0 ||
                r.summary.removed > 0
              }
              focused={focusedReceiptId === r.id}
              busyKey={busyKey}
              loadingPhoto={loadingPhotoId === r.id}
              suggestionsByLine={suggestionsByReceipt[r.id] || {}}
              loadingSuggestions={loadingSuggestionsId === r.id}
              onLoadSuggestions={() => loadSuggestions(r.id)}
              onOpenPhotos={() => openPhotoModal(r)}
              onOpenStaffSlip={() => setStaffSlip(toStaffSlip(r))}
              onDeleteReceipt={() => setConfirmDeleteReceipt(r)}
              onToggleChecked={toggleChecked}
              onEditLine={editLine}
              onResolveLine={resolveLine}
              onSplitLine={splitLine}
              onUnmatchLine={(lineId) => unmatchLine(r.id, lineId)}
            />
          ))}
        </div>
      )}

      <SnapReceiptPhotoDialog
        open={!!photoDialog}
        title={photoDialog?.title || 'Receipt Photo'}
        photos={photoDialog ? photosByReceipt[photoDialog.receiptId] || [] : []}
        loading={!!photoDialog && loadingPhotoId === photoDialog.receiptId}
        deletingPhotoId={busyKey?.startsWith('delete-photo:') ? busyKey.slice('delete-photo:'.length) : null}
        canDeletePhoto={canDeletePhotoFromDialog}
        onDeletePhoto={
          photoDialog
            ? async (photoId) => {
                const currentCount = (photosByReceipt[photoDialog.receiptId] || []).length;
                const { ok, deletedReceipt } = await deletePhoto(photoDialog.receiptId, photoId);
                if (ok) {
                  onReceiptMutated?.(deletedReceipt ? photoDialog.receiptId : undefined);
                  if (deletedReceipt || currentCount <= 1) setPhotoDialog(null);
                }
                return ok;
              }
            : undefined
        }
        onClose={() => setPhotoDialog(null)}
      />

      <DeliverySlipDialog
        open={!!staffSlip}
        slip={staffSlip}
        onClose={() => setStaffSlip(null)}
      />

      <DeleteReceiptDialog
        open={!!confirmDeleteReceipt}
        title="Delete this receipt?"
        description={
          confirmDeleteReceipt
            ? `${confirmDeleteReceipt.supplierName || 'Supplier not picked'} — ${confirmDeleteReceipt.photos.length} ${confirmDeleteReceipt.photos.length === 1 ? 'photo' : 'photos'}, ${confirmDeleteReceipt.lines.length} line(s). Pending purchase items will be removed (claimed staff requests go back to the shopping list).`
            : ''
        }
        busy={!!confirmDeleteReceipt && busyKey === `delete-receipt:${confirmDeleteReceipt.id}`}
        onClose={() => setConfirmDeleteReceipt(null)}
        onConfirm={async () => {
          if (!confirmDeleteReceipt) return;
          const targetId = confirmDeleteReceipt.id;
          const ok = await deleteReceipt(targetId);
          setConfirmDeleteReceipt(null);
          if (ok) onReceiptMutated?.(targetId);
        }}
      />
    </div>
  );
}
