'use client';

import React, { useMemo, useState } from 'react';
import { DateRange } from 'react-day-picker';
import { endOfMonth, startOfMonth } from 'date-fns';
import { EyeOff, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ReportDateFilter } from '@/components/dashboard/reports/report-date-filter';
import { SalesPerformanceDrilldowns } from '@/components/dashboard/reports/sales-performance-drilldowns';
import { useSalesPerformance } from '@/hooks/useSalesPerformance';
import type { ReceivableHealthSummary, SalesAgentScorecardRow } from '@/types';

interface SalesPerformanceReportProps {
  date?: DateRange | undefined;
  setDate?: (date: DateRange | undefined) => void;
}

function fmtPeso(value: number): string {
  return `₱${Math.round(value).toLocaleString('en-PH')}`;
}

function fmtPct(value: number | null): string {
  return value === null ? '—' : `${value}%`;
}

function fmtMins(mins: number | null): string {
  if (mins === null) return '—';
  if (mins < 60) return `${mins}m`;
  const hrs = Math.round((mins / 60) * 10) / 10;
  return `${hrs}h`;
}

function HealthBadge({ summary }: { summary: ReceivableHealthSummary }) {
  if (summary.totalOrders === 0) return <span className="text-xs text-muted-foreground">₱0</span>;
  const pct = summary.healthPct ?? 0;
  const color =
    pct >= 75
      ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
      : pct >= 55
        ? 'border-amber-300 bg-amber-50 text-amber-800'
        : 'border-rose-300 bg-rose-50 text-rose-800';
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1.5">
        <span className="font-semibold text-sm">{fmtPeso(summary.totalAmount)}</span>
        <Badge variant="outline" className={`text-[10px] px-1.5 py-0 ${color}`}>
          {pct}% Green
        </Badge>
      </div>
      <div className="text-[11px] text-muted-foreground">
        <span className="text-emerald-700">G:{summary.greenCount}</span>
        {' · '}
        <span className="text-amber-700">A:{summary.amberCount}</span>
        {' · '}
        <span className="text-rose-700">R:{summary.redCount}</span>
      </div>
    </div>
  );
}

export function SalesPerformanceReport({
  date: externalDate,
  setDate: externalSetDate,
}: SalesPerformanceReportProps = {}) {
  const [internalDate, setInternalDate] = useState<DateRange | undefined>(() => ({
    from: startOfMonth(new Date()),
    to: endOfMonth(new Date()),
  }));
  const date = externalDate ?? internalDate;
  const setDate = externalSetDate ?? setInternalDate;

  const { data, isLoading, error, reload } = useSalesPerformance(date, true);
  const [selectedAgentKey, setSelectedAgentKey] = useState<string | null>(null);

  const selectedAgentName = useMemo(() => {
    if (!selectedAgentKey || !data) return null;
    return data.agents.find((a) => a.personKey === selectedAgentKey)?.name ?? null;
  }, [data, selectedAgentKey]);

  const toggleAgent = (row: SalesAgentScorecardRow) => {
    setSelectedAgentKey((prev) => (prev === row.personKey ? null : row.personKey));
  };

  return (
    <div className="space-y-6">
      {/* Owner-only Silent Baseline Notice */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-500/25 bg-indigo-500/5 px-4 py-3 text-xs text-indigo-900 dark:text-indigo-200">
        <div className="flex items-start gap-2">
          <EyeOff className="h-4 w-4 shrink-0 mt-0.5 text-indigo-600" />
          <span>
            <b>Owner-Only Silent Baseline:</b> Hidden from Sales &amp; Inventory while calibrating metrics.
            Messenger AI Copilot checks are <b>not graded</b> here — this tracks human-only outcomes (receivables health, suki retention, and chat handover responsiveness).
          </span>
        </div>
        <div className="flex items-center gap-2">
          <ReportDateFilter date={date} setDate={setDate} className="mb-0" />
          <Button variant="outline" size="sm" onClick={() => void reload()} disabled={isLoading}>
            <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${isLoading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-700">
          {error}
        </div>
      )}

      {/* 4 Team Summary KPI Cards */}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Unshipped Lay-away AR Health</CardDescription>
            <CardTitle className="text-2xl">
              {isLoading ? (
                <Skeleton className="h-8 w-32" />
              ) : (
                fmtPct(data?.summary.unshippedReceivables.healthPct ?? null)
              )}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground space-y-0.5">
            <div>
              Total: <b>{fmtPeso(data?.summary.unshippedReceivables.totalAmount ?? 0)}</b> ({data?.summary.unshippedReceivables.totalOrders ?? 0} orders)
            </div>
            <div>
              Delivered Inst. AR: <b>{fmtPeso(data?.summary.deliveredInstallments.totalAmount ?? 0)}</b> ({data?.summary.deliveredInstallments.totalOrders ?? 0})
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Suki Retention &amp; Re-Pitch</CardDescription>
            <CardTitle className="text-2xl">
              {isLoading ? (
                <Skeleton className="h-8 w-24" />
              ) : (
                `${fmtPct(data?.summary.repeatOrderRate ?? null)} repeat`
              )}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground space-y-0.5">
            <div>
              Post-layaway re-order (90d): <b>{fmtPct(data?.summary.postLayawayReorderRate ?? null)}</b>
            </div>
            <div>
              Finished lay-aways ready to pitch: <b>{data?.summary.readyToRepitchCount ?? 0}</b>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>
              Chat Handovers {data ? `(since ${data.chatWindowStart})` : ''}
            </CardDescription>
            <CardTitle className="text-2xl">
              {isLoading ? (
                <Skeleton className="h-8 w-28" />
              ) : (
                `${fmtMins(data?.summary.medianChatReplyMins ?? null)} median`
              )}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground space-y-0.5">
            <div>
              Unanswered &lt;24h: <b className="text-amber-700">{data?.summary.unansweredChatsOpen ?? 0}</b>
              {' · '}
              Missed &gt;24h: <b className="text-rose-700">{data?.summary.unansweredChats24h ?? 0}</b>
            </div>
            <div>
              Tasks: <b>{data?.summary.tasksCompleted ?? 0}/{data?.summary.tasksAssigned ?? 0}</b> done ({data?.summary.tasksLate ?? 0} late)
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Shipped Sales &amp; Current Incentive Est.</CardDescription>
            <CardTitle className="text-2xl">
              {isLoading ? (
                <Skeleton className="h-8 w-32" />
              ) : (
                fmtPeso(data?.summary.shippedSales ?? 0)
              )}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground space-y-0.5">
            <div>
              Big Items (₱1.6k+, excl. Gold): <b>{fmtPeso(data?.summary.bigItemsShippedAmount ?? 0)}</b>
            </div>
            <div>
              Est. current incentive: <b>{fmtPeso(data?.summary.estimatedTotalIncentive ?? 0)}</b>
              {' · '}
              AR collected: <b>{fmtPeso(data?.summary.collectionsInPeriod ?? 0)}</b>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Per-Agent Comparison Table */}
      <Card>
        <CardHeader>
          <CardTitle className="font-headline">Sales Agent Baseline Scorecard</CardTitle>
          <CardDescription>
            Click any agent row to filter the drill-down lists below. Chat speed counts shifting hours (8:00 AM – 9:00 PM PH).
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Agent</TableHead>
                  <TableHead className="text-right">Shipped Sales / AOV</TableHead>
                  <TableHead className="text-right">Big Items &amp; Est. Incentive</TableHead>
                  <TableHead className="text-right">New Hulugan</TableHead>
                  <TableHead>Unshipped Lay-away AR</TableHead>
                  <TableHead>Delivered Inst. AR</TableHead>
                  <TableHead className="text-right">AR Collected &amp; Completion</TableHead>
                  <TableHead className="text-right">Suki Repeat / Cancel</TableHead>
                  <TableHead className="text-right">Chat Speed &amp; Unanswered</TableHead>
                  <TableHead className="text-right">Tasks</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading &&
                  Array.from({ length: 4 }).map((_, i) => (
                    <TableRow key={i}>
                      {Array.from({ length: 10 }).map((__, j) => (
                        <TableCell key={j}>
                          <Skeleton className="h-5 w-20" />
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}

                {!isLoading && data?.agents.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={10} className="text-center py-8 text-muted-foreground">
                      No sales agent activity found in this period.
                    </TableCell>
                  </TableRow>
                )}

                {!isLoading &&
                  data?.agents.map((row) => {
                    const selected = selectedAgentKey === row.personKey;
                    const isOwner = row.roles.includes('Owner') || row.roles.includes('Admin');
                    return (
                      <TableRow
                        key={row.personKey}
                        onClick={() => toggleAgent(row)}
                        className={`cursor-pointer transition-colors ${
                          selected ? 'bg-primary/5 hover:bg-primary/10' : 'hover:bg-muted/50'
                        }`}
                      >
                        <TableCell className="font-medium whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span>{row.name}</span>
                            {isOwner && (
                              <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                                Owner/Admin
                              </Badge>
                            )}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {row.ordersCreated} created · {row.shippedOrders} shipped
                          </div>
                        </TableCell>
                        <TableCell className="text-right whitespace-nowrap">
                          <div className="font-semibold">{fmtPeso(row.shippedSales)}</div>
                          <div className="text-[11px] text-muted-foreground">
                            AOV {fmtPeso(row.avgOrderValue)}
                          </div>
                        </TableCell>
                        <TableCell className="text-right whitespace-nowrap">
                          <div className="font-medium">{fmtPeso(row.bigItemsShippedAmount)}</div>
                          <div className="text-[11px] text-muted-foreground">
                            Est. {fmtPeso(row.incentiveEstimate.totalEstimate)}
                            {row.perfumeKitQty > 0 ? ` (${row.perfumeKitQty} kits)` : ''}
                          </div>
                        </TableCell>
                        <TableCell className="text-right whitespace-nowrap">
                          <div className="font-medium">{fmtPeso(row.newHuluganAmount)}</div>
                          <div className="text-[11px] text-muted-foreground">
                            {row.newHuluganCount} orders
                          </div>
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <HealthBadge summary={row.unshippedReceivables} />
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <HealthBadge summary={row.deliveredInstallments} />
                        </TableCell>
                        <TableCell className="text-right whitespace-nowrap">
                          <div className="font-medium">{fmtPeso(row.collectionsInPeriod)}</div>
                          <div className="text-[11px] text-muted-foreground">
                            Finish rate: {fmtPct(row.layawayCompletionRate)} ({row.layawayCompletedCount}/{row.layawayCohortCount})
                          </div>
                        </TableCell>
                        <TableCell className="text-right whitespace-nowrap">
                          <div className="font-medium">{fmtPct(row.repeatOrderRate)} suki</div>
                          <div className="text-[11px] text-muted-foreground">
                            Cancel/RTS: {fmtPct(row.cancelOrRtsRate)} ({row.cancelOrRtsCount})
                          </div>
                        </TableCell>
                        <TableCell className="text-right whitespace-nowrap">
                          <div className="font-medium">{fmtMins(row.medianChatReplyMins)}</div>
                          <div className="text-[11px] text-muted-foreground">
                            Open: {row.unansweredChatsOpen} · Missed: {row.unansweredChats24h}
                          </div>
                        </TableCell>
                        <TableCell className="text-right whitespace-nowrap">
                          <div className="font-medium">
                            {row.tasksCompleted}/{row.tasksAssigned}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {row.tasksLate} late
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}

                {!isLoading && data && data.unassignedChats.transferredChats > 0 && (
                  <TableRow className="bg-muted/30">
                    <TableCell colSpan={8} className="text-xs text-muted-foreground">
                      Shared Inbox (Meta transfers with no assigned agent or linked open-order agent)
                    </TableCell>
                    <TableCell className="text-right whitespace-nowrap text-xs">
                      <div>{fmtMins(data.unassignedChats.medianChatReplyMins)}</div>
                      <div className="text-[11px] text-muted-foreground">
                        Open: {data.unassignedChats.unansweredChatsOpen} · Missed: {data.unassignedChats.unansweredChats24h}
                      </div>
                    </TableCell>
                    <TableCell />
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {data && (
        <SalesPerformanceDrilldowns
          overdueReceivables={data.overdueReceivables}
          unansweredTransfers={data.unansweredTransfers}
          readyToRepitch={data.readyToRepitch}
          selectedAgentKey={selectedAgentKey}
          selectedAgentName={selectedAgentName}
          onClearAgentFilter={() => setSelectedAgentKey(null)}
        />
      )}
    </div>
  );
}
