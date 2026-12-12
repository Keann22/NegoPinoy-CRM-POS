'use client';

import { Fragment, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, PackageCheck, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { PickSkipDialog } from '@/components/dashboard/tasks/pick-skip-dialog';
import { ReadyToPickOrderCard } from '@/components/dashboard/tasks/ready-to-pick-order-card';
import { ReadyToPickParkedLists } from '@/components/dashboard/tasks/ready-to-pick-parked';
import { ReadyToPickPrintList } from '@/components/dashboard/tasks/ready-to-pick-print-list';
import {
  ReadyToPickBatchBar,
  ReadyToPickFilterBar,
  type ReadyToPickPrintFilter,
  type ReadyToPickTabKey,
} from '@/components/dashboard/tasks/ready-to-pick-toolbar';
import type { ReadyToPickPriorityAction } from '@/components/dashboard/tasks/ready-to-pick-priority-actions';
import { ProductPhotoDialog, type ProductPhotoTarget } from '@/components/dashboard/product-photo-dialog';
import { printOnly } from '@/components/print-portal';
import { useReadyToPick } from '@/hooks/useReadyToPick';
import { useReprintOrders } from '@/hooks/useReprintOrders';
import { useStaffDirectory } from '@/hooks/useStaffDirectory';
import {
  isPriorityPickOrder,
  READY_TO_PICK_LAYER_LABELS,
  readyToPickLayerOf,
  type ReadyToPickPriorityLayer,
} from '@/lib/inventory/ready-to-pick-priority';
import { cn } from '@/lib/utils';
import type { OrderChangeNotice, OrderItemChange } from '@/types/order-changes';
import type { ReadyToPickOrder, ReadyToPickResponse } from '@/types/ready-to-pick.types';

export interface ReadyToPickExternalState {
  data: ReadyToPickResponse | null;
  isLoading: boolean;
  error: string | null;
  reload: () => Promise<void>;
}

export interface ReadyToPickListProps {
  embedded?: boolean;
  external?: ReadyToPickExternalState;
  canMark?: boolean;
  onPriorityAction?: (order: ReadyToPickOrder, action: ReadyToPickPriorityAction) => void;
  onMutated?: () => void;
}

function layerHeading(layer: ReadyToPickPriorityLayer) {
  const tone =
    layer === 0
      ? 'text-red-700 dark:text-red-300'
      : layer === 1
        ? 'text-orange-700 dark:text-orange-300'
        : layer === 2
          ? 'text-emerald-700 dark:text-emerald-300'
          : 'text-muted-foreground';
  const icon = layer === 0 ? '🚚 ' : layer === 1 ? '🔥 ' : layer === 2 ? '✅ ' : '';
  return (
    <h3 className={cn('pt-2 text-sm font-semibold', tone)}>
      {icon}{READY_TO_PICK_LAYER_LABELS[layer]}
    </h3>
  );
}

export function ReadyToPickList({
  embedded = false,
  external,
  canMark = false,
  onPriorityAction,
  onMutated,
}: ReadyToPickListProps = {}) {
  const internal = useReadyToPick(!external);
  const { data, isLoading, error, reload } = external ?? internal;
  const { reprint, busy: printingBatch, printView } = useReprintOrders();
  const { staff } = useStaffDirectory();
  const [tab, setTab] = useState<ReadyToPickTabKey>('pwi');
  const [query, setQuery] = useState('');
  const [salesFilter, setSalesFilter] = useState('all');
  const [printFilter, setPrintFilter] = useState<ReadyToPickPrintFilter>('all');
  const [priorityOnly, setPriorityOnly] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [compactPrint, setCompactPrint] = useState(true);
  const [skipOrder, setSkipOrder] = useState<ReadyToPickOrder | null>(null);
  const [viewingPhoto, setViewingPhoto] = useState<ProductPhotoTarget>(null);

  const handleOrderMutated = () => {
    void reload();
    onMutated?.();
  };

  // Fully on the shelf first, then orders where only some OS items are (pick those now).
  const pwiFullCount = data?.pickedWithIssue.length ?? 0;
  const pwiPartialCount = data?.pickedWithIssuePartial?.length ?? 0;
  const pwiOrders = useMemo(
    () => [...(data?.pickedWithIssue ?? []), ...(data?.pickedWithIssuePartial ?? [])],
    [data]
  );
  const procOrders = data?.processing ?? [];
  const activeOrders = tab === 'pwi' ? pwiOrders : procOrders;

  const salesOptions = useMemo(() => {
    const set = new Set(activeOrders.map((o) => o.salesPersonName).filter(Boolean) as string[]);
    if (salesFilter !== 'all') set.add(salesFilter);
    return Array.from(set).sort();
  }, [activeOrders, salesFilter]);

  const printCounts = useMemo(() => {
    let printed = 0;
    let unprinted = 0;
    activeOrders.forEach((o) => {
      if (o.isPrinted) printed += 1;
      else unprinted += 1;
    });
    return { printed, unprinted };
  }, [activeOrders]);

  const priorityCount = useMemo(
    () => activeOrders.filter((o) => isPriorityPickOrder(o)).length,
    [activeOrders]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return activeOrders.filter((o) => {
      if (salesFilter !== 'all' && o.salesPersonName !== salesFilter) return false;
      if (printFilter === 'printed' && !o.isPrinted) return false;
      if (printFilter === 'unprinted' && o.isPrinted) return false;
      if (priorityOnly && !isPriorityPickOrder(o)) return false;
      if (!q) return true;
      return (
        o.orderNo.toLowerCase().includes(q) ||
        o.customerName.toLowerCase().includes(q) ||
        o.items.some((i) => i.name.toLowerCase().includes(q))
      );
    });
  }, [activeOrders, query, salesFilter, printFilter, priorityOnly]);

  const rankedFiltered = useMemo(
    () => filtered.map((order, idx) => ({ order, rank: idx + 1 })),
    [filtered]
  );
  const selectedRanked = useMemo(
    () => rankedFiltered.filter(({ order }) => selectedIds.has(order.id)),
    [rankedFiltered, selectedIds]
  );
  const selectedFilteredIds = useMemo(
    () => selectedRanked.map(({ order }) => order.id),
    [selectedRanked]
  );

  const listToPrint = selectedRanked.length > 0 ? selectedRanked : rankedFiltered;
  const tabLabel = tab === 'pwi' ? 'Picked (with issue)' : 'Processing — New';
  const printFilters = [
    selectedRanked.length > 0 && `Selected (${selectedRanked.length} of ${filtered.length})`,
    priorityOnly && 'Priority only',
    salesFilter !== 'all' && `Sales: ${salesFilter}`,
    printFilter !== 'all' && (printFilter === 'printed' ? 'Printed only' : 'Not printed only'),
    query.trim() && `Search: ${query.trim()}`,
  ].filter(Boolean) as string[];

  const hasActiveFilters = Boolean(
    query.trim() || salesFilter !== 'all' || printFilter !== 'all' || priorityOnly
  );

  const switchTab = (next: ReadyToPickTabKey) => {
    setTab(next);
    setSelectedIds(new Set());
  };

  const toggleSelect = (orderId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(orderId)) next.delete(orderId);
      else next.add(orderId);
      return next;
    });
  };

  const allFilteredSelected = filtered.length > 0 && filtered.every((o) => selectedIds.has(o.id));
  const toggleSelectAll = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) filtered.forEach((o) => next.delete(o.id));
      else filtered.forEach((o) => next.add(o.id));
      return next;
    });
  };

  const clearFilteredSelection = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      filtered.forEach((o) => next.delete(o.id));
      return next;
    });
  };

  const handleBatchReprint = async () => {
    if (selectedFilteredIds.length === 0) return;
    const res = await fetch('/api/orders/changes', { cache: 'no-store' }).catch(() => null);
    const json = res?.ok ? await res.json() : { notices: [] };
    const idSet = new Set(selectedFilteredIds);
    const matched = ((json.notices || []) as OrderChangeNotice[]).filter((n) => idSet.has(n.orderId));
    const changesMap: Record<string, OrderItemChange[]> = {};
    matched.forEach((n) => { changesMap[n.orderId] = n.changes; });
    await reprint(selectedFilteredIds, changesMap, {
      compact: compactPrint,
      confirmClear:
        matched.length > 0
          ? {
              count: matched.length,
              onConfirm: async () => {
                const r = await fetch('/api/orders/changes', {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ orderIds: matched.map((n) => n.orderId), how: 'reprinted' }),
                });
                if (!r.ok) throw new Error('Could not mark orders as reprinted');
              },
            }
          : undefined,
    });
  };

  return (
    <div className={cn(embedded ? 'space-y-4' : 'mx-auto max-w-4xl space-y-4 p-4 md:p-6')}>
      {printView}
      <ReadyToPickPrintList items={listToPrint} tabLabel={tabLabel} filters={printFilters} />
      {!embedded && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <Link
              href="/dashboard/tasks"
              className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="h-4 w-4" /> Back to Tasks
            </Link>
            <h1 className="flex items-center gap-2 text-2xl font-bold">
              <PackageCheck className="h-6 w-6 text-emerald-600" />
              Ready to Pick (Stock Available)
            </h1>
            <p className="text-sm text-muted-foreground">
              Check the order form, pick the items (Jas or warehouse staff), then continue the normal workflow.
              Orders disappear here automatically once picked.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => void reload()} disabled={isLoading}>
            <RefreshCw className={cn('mr-1.5 h-4 w-4', isLoading && 'animate-spin')} />
            Refresh
          </Button>
        </div>
      )}

      <ReadyToPickFilterBar
        tab={tab}
        onSwitchTab={switchTab}
        pwiFullCount={pwiFullCount}
        pwiPartialCount={pwiPartialCount}
        procCount={procOrders.length}
        query={query}
        onQueryChange={setQuery}
        salesFilter={salesFilter}
        onSalesFilterChange={setSalesFilter}
        salesOptions={salesOptions}
        printFilter={printFilter}
        onPrintFilterChange={setPrintFilter}
        printCounts={printCounts}
        priorityOnly={priorityOnly}
        onPriorityOnlyChange={setPriorityOnly}
        priorityCount={priorityCount}
      />

      <ReadyToPickBatchBar
        filteredCount={filtered.length}
        allFilteredSelected={allFilteredSelected}
        onToggleSelectAll={toggleSelectAll}
        selectedFilteredCount={selectedFilteredIds.length}
        onClearFilteredSelection={clearFilteredSelection}
        onPrintChecklist={printOnly}
        printingBatch={printingBatch}
        compactPrint={compactPrint}
        onCompactPrintChange={setCompactPrint}
        onBatchReprint={() => void handleBatchReprint()}
      />

      {error && (
        <Card className="border-destructive">
          <CardContent className="pt-4 text-sm text-destructive">{error}</CardContent>
        </Card>
      )}

      {isLoading && !data && (
        <Card>
          <CardContent className="py-8 text-center text-sm text-muted-foreground">
            Loading orders with stock on the shelf…
          </CardContent>
        </Card>
      )}

      {!isLoading && data && filtered.length === 0 && (
        <Card>
          <CardContent className="py-8 text-center text-sm text-muted-foreground">
            {hasActiveFilters
              ? 'No matching orders found with the current filters.'
              : tab === 'pwi'
                ? 'All Picked (with issue) orders with available stock have been picked!'
                : 'No Processing orders ready to pick right now.'}
          </CardContent>
        </Card>
      )}

      <div className="space-y-3">
        {filtered.map((order, idx) => {
          const prev = idx > 0 ? filtered[idx - 1] : null;
          const isPartial = Boolean(order.stillMissing?.length);
          const prevPartial = Boolean(prev?.stillMissing?.length);
          const enteredPartial = tab === 'pwi' && isPartial && !prevPartial;
          const layer = readyToPickLayerOf(order);
          const showLayer = idx === 0 || enteredPartial || readyToPickLayerOf(prev!) !== layer;
          return (
            <Fragment key={order.id}>
              {enteredPartial && (
                <div className="border-t pt-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-sky-700 dark:text-sky-300">
                    Partial — pick available items now, other items still missing
                  </p>
                </div>
              )}
              {showLayer && layerHeading(layer)}
              <ReadyToPickOrderCard
                order={order}
                index={idx}
                selected={selectedIds.has(order.id)}
                onToggle={() => toggleSelect(order.id)}
                onSkip={() => setSkipOrder(order)}
                staff={staff}
                onReload={handleOrderMutated}
                onViewPhoto={setViewingPhoto}
                canMark={canMark}
                onPriorityAction={onPriorityAction}
              />
            </Fragment>
          );
        })}
      </div>

      <ReadyToPickParkedLists shipLater={data?.shipLater ?? []} askedSales={data?.askedSales ?? []} />
      <PickSkipDialog order={skipOrder} onOpenChange={(o) => { if (!o) setSkipOrder(null); }} onSaved={handleOrderMutated} />
      <ProductPhotoDialog
        product={viewingPhoto}
        open={!!viewingPhoto}
        onOpenChange={(o) => { if (!o) setViewingPhoto(null); }}
      />
    </div>
  );
}
