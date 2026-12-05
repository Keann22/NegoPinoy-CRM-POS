'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ArrowLeft, Loader2, RefreshCw, ShieldAlert } from 'lucide-react';
import { useRoleCheck } from '@/hooks/useRoleCheck';
import { usePddDisputes } from '@/hooks/usePddDisputes';
import { PddDisputeCard } from '@/components/dashboard/pdd/PddDisputeCard';
import { PlatformFilterPills, type PlatformFilterValue } from '@/components/dashboard/pdd/PlatformFilterPills';

export default function PddDisputesPage() {
  const { isManagement, isLoading: roleLoading } = useRoleCheck();
  const { claims, loading, savingId, error, refresh, updateClaim } = usePddDisputes();
  const [filter, setFilter] = useState<'open' | 'all'>('open');
  const [platformFilter, setPlatformFilter] = useState<PlatformFilterValue>('all');

  if (!roleLoading && !isManagement) {
    return (
      <div className="max-w-lg mx-auto py-16 text-center space-y-3">
        <ShieldAlert className="w-10 h-10 mx-auto text-red-600" />
        <h2 className="text-lg font-bold">Owners / Admin Only</h2>
        <p className="text-sm text-muted-foreground">
          Pinduoduo refund claims contain supplier and cost details restricted to management.
        </p>
        <Button asChild variant="outline">
          <Link href="/dashboard/inventory/pdd-unbox">Go to Scan-to-Unbox</Link>
        </Button>
      </div>
    );
  }

  const platformCounts = {
    all: claims.length,
    Pinduoduo: claims.filter((c) => (c.platform || 'Pinduoduo') === 'Pinduoduo').length,
    Shopee: claims.filter((c) => c.platform === 'Shopee').length,
  };
  const platformClaims = claims.filter(
    (c) => platformFilter === 'all' || (c.platform || 'Pinduoduo') === platformFilter
  );
  const openList = platformClaims.filter((c) => ['open', 'submitted_pdd', 'escalated'].includes(c.status));
  const nowMs = Date.now();
  const filteredKpis = {
    openCount: openList.length,
    phpAtRisk: openList.reduce((s, c) => s + Number(c.estimatedLossPhp || 0), 0),
    urgentUnder48hCount: openList.filter((c) => (new Date(c.disputeDeadlineAt).getTime() - nowMs) / 3600000 < 48).length,
    phpRecovered: platformClaims.filter((c) => c.status === 'refunded').reduce((s, c) => s + Number(c.refundedAmountPhp || 0), 0),
  };
  const visibleClaims = filter === 'open' ? openList : platformClaims;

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
            <h1 className="text-xl font-bold font-headline">Refund &amp; Dispute Guard (PDD &amp; Shopee)</h1>
            <p className="text-xs text-muted-foreground">7-day after-delivery refund window tracker</p>
          </div>
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="outline" size="sm" onClick={refresh} disabled={loading}>
            <RefreshCw className={`w-4 h-4 mr-1 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </Button>
          <Button asChild size="sm" className="bg-indigo-600 hover:bg-indigo-700">
            <Link href="/dashboard/inventory/pdd-unbox">Open Scan-to-Unbox</Link>
          </Button>
        </div>
      </div>

      <PlatformFilterPills value={platformFilter} onChange={setPlatformFilter} counts={platformCounts} />

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <Card>
          <CardContent className="p-3">
            <p className="text-[11px] text-muted-foreground">Open Claims</p>
            <p className="text-xl font-bold">{filteredKpis.openCount}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3">
            <p className="text-[11px] text-muted-foreground">₱ at Risk</p>
            <p className="text-xl font-bold text-amber-700">
              ₱{Math.round(filteredKpis.phpAtRisk).toLocaleString('en-PH')}
            </p>
          </CardContent>
        </Card>
        <Card className={filteredKpis.urgentUnder48hCount > 0 ? 'border-red-300 bg-red-50/50' : ''}>
          <CardContent className="p-3">
            <p className="text-[11px] text-muted-foreground">Urgent (&lt; 48h)</p>
            <p className="text-xl font-bold text-red-700">{filteredKpis.urgentUnder48hCount}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3">
            <p className="text-[11px] text-muted-foreground">₱ Recovered</p>
            <p className="text-xl font-bold text-emerald-700">
              ₱{Math.round(filteredKpis.phpRecovered).toLocaleString('en-PH')}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Filter Pills */}
      <div className="flex gap-2">
        <Button
          type="button"
          size="sm"
          variant={filter === 'open' ? 'default' : 'outline'}
          onClick={() => setFilter('open')}
        >
          Open Queue <Badge variant="secondary" className="ml-1.5">{filteredKpis.openCount}</Badge>
        </Button>
        <Button
          type="button"
          size="sm"
          variant={filter === 'all' ? 'default' : 'outline'}
          onClick={() => setFilter('all')}
        >
          All Claims <Badge variant="secondary" className="ml-1.5">{platformClaims.length}</Badge>
        </Button>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>
      )}

      {loading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="w-7 h-7 animate-spin text-muted-foreground" />
        </div>
      ) : visibleClaims.length === 0 ? (
        <Card>
          <CardContent className="p-8 text-center text-sm text-muted-foreground">
            {filter === 'open'
              ? 'No open Pinduoduo refund claims right now.'
              : 'No dispute claims recorded yet.'}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {visibleClaims.map((claim) => (
            <PddDisputeCard
              key={claim.id}
              claim={claim}
              saving={savingId === claim.id}
              onUpdate={updateClaim}
            />
          ))}
        </div>
      )}
    </div>
  );
}
