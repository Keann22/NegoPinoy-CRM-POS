'use client';

import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ClipboardList,
  Clock,
  RefreshCw,
  Search,
  ShieldAlert,
  Zap,
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { IrregularCountMonitorReport } from '@/types/inventory-guardian.types';
import type { IrregularFlagRef } from '@/hooks/useIrregularCountMonitor';
import { IrregularFlagActions } from './IrregularFlagActions';

interface Props {
  days: number;
  onDaysChange: (days: number) => void;
  report: IrregularCountMonitorReport;
  loading: boolean;
  onRefresh: () => void;
  busyIds: Set<string>;
  onReviewed: (flag: IrregularFlagRef) => void;
  onRequestRecount: (productId: string, productName: string, flag?: IrregularFlagRef) => void;
}

const phTime = (iso: string) =>
  new Date(iso).toLocaleString('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

const phClock = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-PH', {
    timeZone: 'Asia/Manila',
    hour: 'numeric',
    minute: '2-digit',
  });

const CONFLICT_TYPE_LABEL: Record<string, string> = {
  false_zero: 'False 0',
  wiped_to_zero: 'Wiped to 0',
  qty_mismatch: 'Qty diff',
};

const CONFLICT_KIND_LABEL: Record<string, string> = {
  owner_correction: 'Owner fixed',
  staff_vs_staff: 'Staff vs Staff',
  self_contradiction: 'Self',
};

export function IrregularCountsPanel({
  days,
  onDaysChange,
  report,
  loading,
  onRefresh,
  busyIds,
  onReviewed,
  onRequestRecount,
}: Props) {
  const [section, setSection] = useState<'all' | 'conflicts' | 'rapid' | 'singles'>('all');
  const [selectedStaff, setSelectedStaff] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [showReviewed, setShowReviewed] = useState(false);

  const q = search.trim().toLowerCase();

  const conflicts = useMemo(
    () =>
      report.conflicts.filter((c) => {
        if (c.reviewed && !showReviewed) return false;
        if (selectedStaff && c.first.staffName !== selectedStaff && c.second.staffName !== selectedStaff) {
          return false;
        }
        if (!q) return true;
        return (
          c.productName.toLowerCase().includes(q) ||
          (c.sku || '').toLowerCase().includes(q) ||
          c.first.staffName.toLowerCase().includes(q) ||
          c.second.staffName.toLowerCase().includes(q)
        );
      }),
    [report.conflicts, selectedStaff, q, showReviewed]
  );

  const rapidSessions = useMemo(
    () =>
      report.rapidSessions.filter((rs) => {
        if (rs.reviewed && !showReviewed) return false;
        if (selectedStaff && rs.staffName !== selectedStaff) return false;
        if (!q) return true;
        return (
          rs.staffName.toLowerCase().includes(q) ||
          rs.items.some((i) => i.productName.toLowerCase().includes(q))
        );
      }),
    [report.rapidSessions, selectedStaff, q, showReviewed]
  );

  const singles = useMemo(
    () =>
      report.suspiciousSingles.filter((s) => {
        if (s.reviewed && !showReviewed) return false;
        if (selectedStaff && s.staffName !== selectedStaff) return false;
        if (!q) return true;
        return (
          s.productName.toLowerCase().includes(q) ||
          (s.sku || '').toLowerCase().includes(q) ||
          s.staffName.toLowerCase().includes(q)
        );
      }),
    [report.suspiciousSingles, selectedStaff, q, showReviewed]
  );

  const renderItemRecountBtn = (productId: string, productName: string) => (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={busyIds.has(productId)}
      onClick={() => onRequestRecount(productId, productName)}
      className="h-7 px-2 text-[11px] gap-1 shrink-0"
    >
      <ClipboardList className="h-3 w-3" /> {busyIds.has(productId) ? 'Sending...' : 'Recount'}
    </Button>
  );

  return (
    <div className="space-y-4">
      {/* Window Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 bg-muted p-1 rounded-md text-xs">
          {[7, 14, 30].map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => onDaysChange(d)}
              className={`px-2.5 py-1 rounded transition-colors ${
                days === d ? 'bg-background font-semibold shadow-sm' : 'text-muted-foreground'
              }`}
            >
              Last {d}d
            </button>
          ))}
        </div>
        <Button type="button" size="sm" variant="outline" onClick={onRefresh} disabled={loading} className="h-8 text-xs gap-1.5">
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      {/* Top 3 Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Card className="border-amber-200 bg-amber-50/30 dark:border-amber-900 dark:bg-amber-950/20">
          <CardHeader className="p-3 pb-1">
            <CardDescription className="text-xs font-semibold text-amber-800 dark:text-amber-300 flex items-center justify-between">
              <span>Rapid-fire sessions</span>
              <Zap className="h-4 w-4 text-amber-600" />
            </CardDescription>
            <CardTitle className="text-2xl font-bold">{report.totals.rapidSessions}</CardTitle>
          </CardHeader>
          <CardContent className="p-3 pt-0 text-[11px] text-muted-foreground">
            Fast Guardian batches that zeroed 2+ items the shelf said it had
          </CardContent>
        </Card>

        <Card className="border-rose-200 bg-rose-50/30 dark:border-rose-900 dark:bg-rose-950/20">
          <CardHeader className="p-3 pb-1">
            <CardDescription className="text-xs font-semibold text-rose-800 dark:text-rose-300 flex items-center justify-between">
              <span>Count conflicts (&le;48h)</span>
              <ShieldAlert className="h-4 w-4 text-rose-600" />
            </CardDescription>
            <CardTitle className="text-2xl font-bold">{report.totals.conflicts}</CardTitle>
          </CardHeader>
          <CardContent className="p-3 pt-0 text-[11px] text-muted-foreground">
            2nd count &ne; 1st count + picks, put-backs and receiving in between
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="p-3 pb-1">
            <CardDescription className="text-xs font-semibold flex items-center justify-between">
              <span>Zeroed shelf / Spikes</span>
              <AlertTriangle className="h-4 w-4 text-primary" />
            </CardDescription>
            <CardTitle className="text-2xl font-bold">{report.totals.suspiciousSingles}</CardTitle>
          </CardHeader>
          <CardContent className="p-3 pt-0 text-[11px] text-muted-foreground">
            Positive shelf (&ge;2 pcs) zeroed or &ge;100-pc spike
          </CardContent>
        </Card>
      </div>

      {/* Per-Staff Reliability Strip */}
      {report.staffSummaries.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {report.staffSummaries.map((s) => {
            const active = selectedStaff === s.staffName;
            return (
              <button
                key={s.staffName}
                type="button"
                onClick={() => setSelectedStaff(active ? null : s.staffName)}
                className={`text-left px-3 py-2 rounded-lg border text-xs transition-colors ${
                  active ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'bg-card hover:bg-muted/40'
                }`}
              >
                <div className="font-semibold flex items-center gap-2">
                  <span>{s.staffName}</span>
                  {s.guardianUnder10sPct > 0 && (
                    <Badge variant="outline" className="text-[10px]">
                      {s.guardianUnder10sPct}% &le;10s
                    </Badge>
                  )}
                </div>
                <div className="text-[11px] text-muted-foreground mt-0.5">
                  {s.rapidSessionCount} rapid · {s.conflictCount} conflicts · {s.singleFlagCount} zeroed/spikes
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Filter Bar + Search */}
      <div className="flex flex-col sm:flex-row gap-2 sm:items-center justify-between">
        <div className="flex flex-wrap items-center gap-1 bg-muted p-1 rounded-md text-xs">
          {[
            { id: 'all', label: `All (${conflicts.length + rapidSessions.length + singles.length})` },
            { id: 'conflicts', label: `Conflicts (${conflicts.length})` },
            { id: 'rapid', label: `Rapid-fire (${rapidSessions.length})` },
            { id: 'singles', label: `Zeroed / Spikes (${singles.length})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSection(tab.id as typeof section)}
              className={`px-2.5 py-1 rounded transition-colors ${
                section === tab.id ? 'bg-background font-semibold shadow-sm' : 'text-muted-foreground'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <input type="checkbox" checked={showReviewed} onChange={(e) => setShowReviewed(e.target.checked)} />
          Show reviewed ({report.totals.reviewedFlags})
        </label>

        <div className="relative sm:w-64">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search product, SKU, staff..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-8 h-9 text-xs"
          />
        </div>
      </div>

      {/* Conflicts List */}
      {(section === 'all' || section === 'conflicts') && conflicts.length > 0 && (
        <Card>
          <CardHeader className="p-4 pb-2">
            <CardTitle className="text-sm font-semibold">Count conflicts (&le;48h, shelf log doesn&apos;t explain)</CardTitle>
          </CardHeader>
          <CardContent className="p-4 pt-0 divide-y text-xs">
            {conflicts.map((c) => (
              <div key={c.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-semibold">{c.productName}</span>
                    <Badge variant="destructive" className="text-[10px]">
                      {CONFLICT_TYPE_LABEL[c.conflictType] || c.conflictType}
                    </Badge>
                    <Badge variant="outline" className="text-[10px]">
                      {CONFLICT_KIND_LABEL[c.conflictKind] || c.conflictKind}
                    </Badge>
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    <strong>{c.first.staffName}</strong> ({c.first.source}): <strong>{c.first.count}</strong> at{' '}
                    {phTime(c.first.createdAt)} &rarr; <strong>{c.second.staffName}</strong> ({c.second.source}):{' '}
                    <strong>{c.second.count}</strong> at {phTime(c.second.createdAt)} ({c.hoursApart}h apart;
                    shelf log {c.shelfChangeBetween >= 0 ? '+' : ''}{c.shelfChangeBetween}, so expected {c.expectedCount})
                  </div>
                </div>
                <IrregularFlagActions
                  flag={{ id: c.id, flaggedAt: c.second.createdAt, productId: c.productId }}
                  productId={c.productId}
                  productName={c.productName}
                  reviewed={c.reviewed}
                  busy={busyIds.has(c.id)}
                  onReviewed={onReviewed}
                  onRecount={onRequestRecount}
                />
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Rapid-Fire Sessions List */}
      {(section === 'all' || section === 'rapid') && rapidSessions.length > 0 && (
        <Card>
          <CardHeader className="p-4 pb-2">
            <CardTitle className="text-sm font-semibold">Rapid-fire Guardian sessions</CardTitle>
          </CardHeader>
          <CardContent className="p-4 pt-0 space-y-2 text-xs">
            {rapidSessions.map((rs) => (
              <div key={rs.id} className="rounded-md border p-2.5 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold">{rs.staffName}</span>
                    <span className="text-muted-foreground flex items-center gap-1">
                      <Clock className="h-3 w-3" /> {rs.date} ({phClock(rs.startTime)} &ndash; {phClock(rs.endTime)})
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Badge variant="outline" className="text-[10px]">
                      {rs.itemCount} items · avg {rs.avgSecPerItem}s/item · {Math.round((rs.zeroCount / rs.itemCount) * 100)}% zeros
                    </Badge>
                    {rs.zeroedStockCount > 0 && (
                      <Badge variant="destructive" className="text-[10px]">
                        {rs.zeroedStockCount} dropped stock
                      </Badge>
                    )}
                    <IrregularFlagActions
                      flag={{ id: rs.id, flaggedAt: rs.startTime }}
                      reviewed={rs.reviewed}
                      busy={busyIds.has(rs.id)}
                      onReviewed={onReviewed}
                    />
                  </div>
                </div>
                <details>
                <summary className="cursor-pointer text-[11px] text-muted-foreground">Show the {rs.itemCount} items</summary>
                <div className="mt-2 pt-2 border-t divide-y">
                  {rs.items.map((item) => (
                    <div key={item.id} className="py-1.5 flex items-center justify-between gap-2 text-[11px]">
                      <div>
                        <span className={item.discrepancy < 0 ? 'font-semibold text-rose-700 dark:text-rose-400' : ''}>
                          {item.productName}
                        </span>
                        <span className="text-muted-foreground ml-2">
                          Count: <strong>{item.physicalCount}</strong> (shelf before: {item.shelfBefore ?? '-'})
                          {item.gapSecFromPrev != null && ` · +${item.gapSecFromPrev}s`}
                        </span>
                      </div>
                      {item.discrepancy < 0 && renderItemRecountBtn(item.productId, item.productName)}
                    </div>
                  ))}
                </div>
                </details>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Zeroed Positive Stock & Extreme Spikes */}
      {(section === 'all' || section === 'singles') && singles.length > 0 && (
        <Card>
          <CardHeader className="p-4 pb-2">
            <CardTitle className="text-sm font-semibold">Zeroed positive shelf &amp; extreme spikes</CardTitle>
          </CardHeader>
          <CardContent className="p-4 pt-0 divide-y text-xs">
            {singles.map((s) => (
              <div key={s.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-semibold">{s.productName}</span>
                    <Badge variant={s.kind === 'zeroed_positive' ? 'destructive' : 'secondary'} className="text-[10px]">
                      {s.kind === 'zeroed_positive' ? 'Zeroed shelf' : 'Extreme spike'}
                    </Badge>
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    <strong>{s.staffName}</strong> ({s.source}) · Shelf before: <strong>{s.shelfBefore}</strong> &rarr; Count:{' '}
                    <strong>{s.physicalCount}</strong> · {phTime(s.createdAt)}
                  </div>
                </div>
                <IrregularFlagActions
                  flag={{ id: s.id, flaggedAt: s.createdAt, productId: s.productId }}
                  productId={s.productId}
                  productName={s.productName}
                  reviewed={s.reviewed}
                  busy={busyIds.has(s.id)}
                  onReviewed={onReviewed}
                  onRecount={onRequestRecount}
                />
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {conflicts.length === 0 && rapidSessions.length === 0 && singles.length === 0 && (
        <Card>
          <CardContent className="p-6 text-center text-xs text-muted-foreground">
            {report.totals.reviewedFlags > 0 && !showReviewed
              ? 'Nothing left to review. Tick "Show reviewed" to see the ones already handled.'
              : 'No irregular counts detected for the selected filters.'}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
