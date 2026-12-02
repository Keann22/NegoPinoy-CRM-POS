'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { ArrowLeft, Link2, Loader2, RefreshCw, ShieldAlert } from 'lucide-react';
import { useRoleCheck } from '@/hooks/useRoleCheck';
import { usePddAging } from '@/hooks/usePddAging';
import { PddQuickLinkDialog } from '@/components/dashboard/pdd/PddQuickLinkDialog';
import type { AgingRadarTab } from '@/types';

const TABS: { key: AgingRadarTab; label: string }[] = [
  { key: 'overdue_eta', label: 'Overdue Past ETA' },
  { key: 'no_tracking_3d', label: 'No Tracking > 3d' },
  { key: 'partial_split_waiting', label: 'Split-Box Waiting' },
  { key: 'in_ph_bag_pending', label: 'In PH Bag — Pending Unbox' },
];

export default function PddAgingPage() {
  const { isManagement, isLoading: roleLoading } = useRoleCheck();
  const { data, loading, saving, error, refresh, linkTracking } = usePddAging();
  const [activeTab, setActiveTab] = useState<AgingRadarTab>('overdue_eta');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [quickLinkOpen, setQuickLinkOpen] = useState(false);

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

  const rows = data.rows.filter((r) => r.tab === activeTab);

  const toggleSelect = (poId: string) => {
    setSelectedIds((prev) =>
      prev.includes(poId) ? prev.filter((id) => id !== poId) : [...prev, poId]
    );
  };

  return (
    <div className="max-w-4xl mx-auto space-y-4 pb-16">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Button asChild variant="ghost" size="icon" className="h-9 w-9">
            <Link href="/dashboard/reports/procurement">
              <ArrowLeft className="w-5 h-5" />
            </Link>
          </Button>
          <div>
            <h1 className="text-xl font-bold font-headline">Unarrived Aging Radar</h1>
            <p className="text-xs text-muted-foreground">Open China import orders needing follow-up or waybill links</p>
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

      {/* 4 Actionable Tabs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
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
              {data.counts[t.key] || 0}
            </Badge>
          </Button>
        ))}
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
            No orders in this bucket.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-2.5">
          {rows.map((row) => {
            const checked = selectedIds.includes(row.poId);
            return (
              <Card key={row.poId} className={checked ? 'border-indigo-400 bg-indigo-50/30' : ''}>
                <CardContent className="p-3 sm:p-4 flex items-start gap-3">
                  <Checkbox
                    checked={checked}
                    onCheckedChange={() => toggleSelect(row.poId)}
                    className="mt-1"
                  />
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-semibold text-sm">{row.itemsSummary}</p>
                      <Badge variant="outline" className="text-xs font-bold">
                        {row.daysWaiting}d waiting
                      </Badge>
                    </div>
                    <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
                      <span>{row.openQty} pcs open</span>
                      <span>· ₱{Math.round(row.estimatedValuePhp).toLocaleString('en-PH')}</span>
                      {row.supplierName && <span>· {row.supplierName}</span>}
                      {row.expectedArrival && <span>· ETA {row.expectedArrival}</span>}
                    </div>
                    <div className="flex flex-wrap gap-2 text-[11px] text-slate-600">
                      {row.platformOrderNo && <Badge variant="secondary">Order: {row.platformOrderNo}</Badge>}
                      {row.chinaTrackingNo && <Badge variant="secondary">CN: {row.chinaTrackingNo}</Badge>}
                      {row.phTrackingNo && <Badge className="bg-indigo-100 text-indigo-800">PH Bag: {row.phTrackingNo}</Badge>}
                      {!row.phTrackingNo && row.trackingNo && <Badge variant="outline">Track: {row.trackingNo}</Badge>}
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
