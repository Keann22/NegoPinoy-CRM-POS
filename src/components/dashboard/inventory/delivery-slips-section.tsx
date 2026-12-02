'use client';

import { useState } from 'react';
import { ChevronDown, ChevronRight, FileText, Loader2, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useDeliverySlips } from '@/hooks/useDeliverySlips';
import type { DeliverySlipDaysOption, DeliverySlipItem } from '@/types';
import { DeliverySlipDialog } from './delivery-slip-dialog';

const timeOf = (iso: string) =>
  new Date(iso).toLocaleString('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

function SlipStatusBadge({ slip }: { slip: DeliverySlipItem }) {
  if (slip.shortCount > 0) {
    return <Badge className="bg-red-100 text-red-800 hover:bg-red-100">{slip.shortCount} short</Badge>;
  }
  if (slip.unmatchedCount > 0 || slip.notInListCount > 0) {
    const waiting = slip.unmatchedCount + slip.notInListCount;
    return <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">{waiting} to match</Badge>;
  }
  if (slip.pendingCount > 0) {
    return <Badge variant="secondary">{slip.totalReceivedQty}/{slip.totalQty} pcs</Badge>;
  }
  if (slip.totalReceivedQty >= slip.totalQty && slip.totalQty > 0) {
    return <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100">All received ✓</Badge>;
  }
  return <Badge variant="secondary">{slip.totalReceivedQty}/{slip.totalQty} pcs</Badge>;
}

/**
 * Staff-safe Delivery Slips generated from snapped receipts.
 * Shows item names and expected quantities only — never suppliers or prices.
 */
export function DeliverySlipsSection({ refreshKey = 0 }: { refreshKey?: number }) {
  const { days, setDays, slips, loading, error, reload } = useDeliverySlips(refreshKey);
  const [open, setOpen] = useState(true);
  const [activeSlip, setActiveSlip] = useState<DeliverySlipItem | null>(null);

  return (
    <Card className="border-indigo-200">
      <CardHeader className="pb-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <button type="button" onClick={() => setOpen((o) => !o)} className="flex items-start gap-2 text-left">
            {open ? (
              <ChevronDown className="mt-0.5 h-5 w-5 text-indigo-600" />
            ) : (
              <ChevronRight className="mt-0.5 h-5 w-5 text-indigo-600" />
            )}
            <div>
              <CardTitle className="flex items-center gap-2 text-lg">
                <FileText className="h-5 w-5 text-indigo-600" />
                Delivery Slips
                {!loading && (
                  <span className="text-sm font-normal text-muted-foreground">
                    ({slips.length} {slips.length === 1 ? 'slip' : 'slips'})
                  </span>
                )}
              </CardTitle>
              <CardDescription>
                Clean item-and-quantity slips generated from uploaded receipts. Tap a slip to check off what arrived.
              </CardDescription>
            </div>
          </button>

          <div className="flex items-center gap-2 self-start sm:self-auto">
            <select
              className="h-8 rounded-md border bg-white px-2 text-xs"
              value={days}
              onChange={(e) => setDays(e.target.value as DeliverySlipDaysOption)}
            >
              <option value="3">Last 3 days</option>
              <option value="7">Last 7 days</option>
              <option value="14">Last 14 days</option>
              <option value="30">Last 30 days</option>
            </select>
            <Button type="button" size="sm" variant="outline" className="h-8 px-2" onClick={reload} disabled={loading}>
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </Button>
          </div>
        </div>
      </CardHeader>

      {open && (
        <CardContent>
          {loading ? (
            <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading delivery slips…
            </div>
          ) : error ? (
            <p className="text-sm text-red-600">{error}</p>
          ) : slips.length === 0 ? (
            <p className="text-sm text-muted-foreground">No delivery slips in the last {days} days.</p>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {slips.map((slip) => (
                <button
                  key={slip.id}
                  type="button"
                  onClick={() => setActiveSlip(slip)}
                  className="flex flex-col justify-between rounded-lg border bg-white p-3 text-left transition-colors hover:border-indigo-300 hover:bg-indigo-50/40"
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">{slip.slipLabel}</span>
                    <SlipStatusBadge slip={slip} />
                  </div>
                  <p className="mt-1 text-xs text-slate-500">{timeOf(slip.createdAt)}</p>
                  <p className="mt-2 text-xs font-medium text-slate-700">
                    {slip.totalItems} {slip.totalItems === 1 ? 'item' : 'items'} · {slip.totalQty} pcs expected
                  </p>
                </button>
              ))}
            </div>
          )}
        </CardContent>
      )}

      <DeliverySlipDialog
        open={!!activeSlip}
        slip={activeSlip}
        onClose={() => setActiveSlip(null)}
      />
    </Card>
  );
}
