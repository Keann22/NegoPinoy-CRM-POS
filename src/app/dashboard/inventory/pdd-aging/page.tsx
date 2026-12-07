'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { ArrowLeft, Link2, Loader2, RefreshCw, Search, ShieldAlert, X } from 'lucide-react';
import { useRoleCheck } from '@/hooks/useRoleCheck';
import { usePddAging } from '@/hooks/usePddAging';
import { PddQuickLinkDialog } from '@/components/dashboard/pdd/PddQuickLinkDialog';
import { PlatformBadge, PlatformFilterPills, type PlatformFilterValue } from '@/components/dashboard/pdd/PlatformFilterPills';
import { PddOrderLinks } from '@/components/dashboard/pdd/PddOrderLinks';
import type { AgingRadarRow, AgingRadarTab } from '@/types';

const TABS: { key: AgingRadarTab; label: string }[] = [
  { key: 'all_open', label: 'All Open' },
  { key: 'overdue_eta', label: 'Overdue Past ETA' },
  { key: 'no_tracking_3d', label: 'No Tracking > 3d' },
  { key: 'partial_split_waiting', label: 'Split-Box Waiting' },
  { key: 'in_ph_bag_pending', label: 'In PH Bag — Pending Unbox' },
  { key: 'on_track', label: 'On Track' },
  { key: 'box_missing', label: 'Box # Missing' },
];

const BUCKET_BADGE: Record<AgingRadarRow['tab'], { label: string; cls: string }> = {
  overdue_eta: { label: 'Overdue', cls: 'bg-red-100 text-red-800' },
  no_tracking_3d: { label: 'No Tracking > 3d', cls: 'bg-amber-100 text-amber-800' },
  partial_split_waiting: { label: 'Split-Box', cls: 'bg-orange-100 text-orange-800' },
  in_ph_bag_pending: { label: 'In PH Bag', cls: 'bg-indigo-100 text-indigo-800' },
  on_track: { label: 'On Track', cls: 'bg-emerald-100 text-emerald-800' },
};

export default function PddAgingPage() {
  const { isManagement, isLoading: roleLoading } = useRoleCheck();
  const { data, loading, saving, error, refresh, linkTracking } = usePddAging();
  const [activeTab, setActiveTab] = useState<AgingRadarTab>('all_open');
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [quickLinkOpen, setQuickLinkOpen] = useState(false);
  const [platformFilter, setPlatformFilter] = useState<PlatformFilterValue>('all');

  if (!roleLoading && !isManagement) {
    return (
      <div className="max-w-lg mx-auto py-16 text-center space-y-3">
        <ShieldAlert className="w-10 h-10 mx-auto text-red-600" />
        <h2 className="text-lg font-bold">Owners / Admin Only</h2>
        <p className="text-sm text-muted-foreground">
          Unarrived Aging Radar is restricted to management.
        </p>
        <Button asChild variant="outline">
          <Link href="/dashboard/inventory/pdd-unbox">Go to Scan-to-Unbox</Link>
        </Button>
      </div>
    );
  }

  const q = search.trim().toLowerCase();
  const platformRows = data.rows.filter(
    (r) => platformFilter === 'all' || (r.platform || 'Pinduoduo') === platformFilter
  );
  const platformCounts = {
    all: data.rows.length,
    Pinduoduo: data.rows.filter((r) => (r.platform || 'Pinduoduo') === 'Pinduoduo').length,
    Shopee: data.rows.filter((r) => r.platform === 'Shopee').length,
  };
  const filteredTabCounts: Record<AgingRadarTab, number> = {
    all_open: platformRows.length,
    overdue_eta: platformRows.filter((r) => r.tab === 'overdue_eta').length,
    no_tracking_3d: platformRows.filter((r) => r.tab === 'no_tracking_3d').length,
    partial_split_waiting: platformRows.filter((r) => r.tab === 'partial_split_waiting').length,
    in_ph_bag_pending: platformRows.filter((r) => r.tab === 'in_ph_bag_pending').length,
    on_track: platformRows.filter((r) => r.tab === 'on_track').length,
    box_missing: platformRows.filter((r) => r.boxMissing).length,
  };
  const rows = platformRows.filter((r) => {
    if (activeTab === 'box_missing' ? !r.boxMissing : activeTab !== 'all_open' && r.tab !== activeTab) return false;
    if (!q) return true;
    return (
      r.itemsSummary.toLowerCase().includes(q) ||
      (r.platformOrderNo || '').toLowerCase().includes(q) ||
      (r.trackingNo || '').toLowerCase().includes(q) ||
      (r.supplierName || '').toLowerCase().includes(q) ||
      r.chinaTrackingNos.some((c) => c.toLowerCase().includes(q)) ||
      r.phTrackingNos.some((p) => p.toLowerCase().includes(q))
    );
  });

  const toggleSelect = (poId: string) => {
    setSelectedIds((prev) =>
      prev.includes(poId) ? prev.filter((id) => id !== poId) : [...prev, poId]
    );
  };

  return (
    <div className="max-w-5xl mx-auto space-y-4 pb-16">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Button asChild variant="ghost" size="icon" className="h-9 w-9">
            <Link href="/dashboard/reports/procurement">
              <ArrowLeft className="w-5 h-5" />
            </Link>
          </Button>
          <div>
            <h1 className="text-xl font-bold font-headline">Unarrived Aging Radar (PDD &amp; Shopee)</h1>
            <p className="text-xs text-muted-foreground">All open online orders, split boxes, and PH waybills</p>
          </div>
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="outline" size="sm" onClick={refresh} disabled={loading}>
            <RefreshCw className={`w-4 h-4 mr-1 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={selectedIds.length === 0}
            onClick={() => setQuickLinkOpen(true)}
            className="bg-indigo-600 hover:bg-indigo-700"
          >
            <Link2 className="w-4 h-4 mr-1" /> Quick-Link ({selectedIds.length})
          </Button>
        </div>
      </div>

      <PlatformFilterPills value={platformFilter} onChange={setPlatformFilter} counts={platformCounts} />

      {/* Tabs */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-2">
        {TABS.map((t) => (
          <Button
            key={t.key}
            type="button"
            variant={activeTab === t.key ? 'default' : 'outline'}
            onClick={() => {
              setActiveTab(t.key);
              setSelectedIds([]);
            }}
            className="h-auto py-2.5 px-3 flex flex-col items-start gap-1 text-left"
          >
            <span className="text-xs font-semibold leading-tight">{t.label}</span>
            <Badge variant={activeTab === t.key ? 'secondary' : 'outline'} className="text-xs">
              {filteredTabCounts[t.key] || 0}
            </Badge>
          </Button>
        ))}
      </div>

      {activeTab === 'box_missing' && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          These Pinduoduo orders have no China box # saved, so their boxes can&apos;t be matched when
          they&apos;re scanned. Open each order in Pinduoduo (logistics page) with the NegoPinoy extension on,
          then press <b>Sync Now</b>.
        </div>
      )}

      {/* Search Bar */}
      <div className="relative">
        <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by item, PDD Order #, China tracking #, PH bag #, or supplier..."
          className="pl-9 pr-9 h-10 bg-white"
        />
        {search && (
          <button
            type="button"
            onClick={() => setSearch('')}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-slate-900"
            aria-label="Clear search"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>
      )}

      {loading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="w-7 h-7 animate-spin text-muted-foreground" />
        </div>
      ) : rows.length === 0 ? (
        <Card>
          <CardContent className="p-8 text-center text-sm text-muted-foreground">
            {q ? 'No matching orders found.' : 'No orders in this bucket.'}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-2.5">
          {rows.map((row) => {
            const checked = selectedIds.includes(row.poId);
            const bucket = BUCKET_BADGE[row.tab];
            return (
              <Card key={row.poId} className={checked ? 'border-indigo-400 bg-indigo-50/30' : ''}>
                <CardContent className="p-3 sm:p-4 flex items-start gap-3">
                  <Checkbox
                    checked={checked}
                    onCheckedChange={() => toggleSelect(row.poId)}
                    className="mt-1"
                  />
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <PlatformBadge platform={row.platform} />
                        <p className="font-semibold text-sm">{row.itemsSummary}</p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {activeTab === 'all_open' && (
                          <Badge className={`${bucket.cls} text-[11px]`}>{bucket.label}</Badge>
                        )}
                        <Badge variant="outline" className="text-xs font-bold">
                          {row.daysWaiting}d waiting
                        </Badge>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
                      <span>{row.openQty} pcs open</span>
                      <span>· ₱{Math.round(row.estimatedValuePhp).toLocaleString('en-PH')}</span>
                      {row.supplierName && <span>· {row.supplierName}</span>}
                      {row.expectedArrival && <span>· ETA {row.expectedArrival}</span>}
                    </div>
                    <div className="flex flex-wrap gap-1.5 text-[11px] text-slate-600">
                      {row.platformOrderNo && <Badge variant="secondary">Order: {row.platformOrderNo}</Badge>}
                      {row.boxMissing && row.platformOrderNo && (
                        <PddOrderLinks orderNo={row.platformOrderNo} />
                      )}
                      {row.chinaTrackingNos.map((cn) => (
                        <Badge key={cn} variant="secondary">CN: {cn}</Badge>
                      ))}
                      {row.phTrackingNos.map((ph) => (
                        <Badge key={ph} className="bg-indigo-100 text-indigo-800">
                          {row.platform === 'Shopee' ? 'Waybill:' : 'PH Bag:'} {ph}
                        </Badge>
                      ))}
                      {row.chinaTrackingNos.length === 0 && row.phTrackingNos.length === 0 && row.trackingNo && (
                        <Badge variant="outline">Track: {row.trackingNo}</Badge>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <PddQuickLinkDialog
        open={quickLinkOpen}
        onOpenChange={setQuickLinkOpen}
        selectedPoIds={selectedIds}
        saving={saving}
        onSave={async (input) => {
          await linkTracking(input);
          setSelectedIds([]);
        }}
      />
    </div>
  );
}
