'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { format } from 'date-fns';
import { AlertTriangle, ExternalLink, MessageSquareWarning, Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type {
  OverdueReceivableItem,
  ReadyToRepitchCustomerItem,
  UnansweredTransferChatItem,
} from '@/types';

interface SalesPerformanceDrilldownsProps {
  overdueReceivables: OverdueReceivableItem[];
  unansweredTransfers: UnansweredTransferChatItem[];
  readyToRepitch: ReadyToRepitchCustomerItem[];
  selectedAgentKey: string | null;
  selectedAgentName: string | null;
  onClearAgentFilter: () => void;
}

function fmtPeso(value: number): string {
  return `₱${Math.round(value).toLocaleString('en-PH')}`;
}

export function SalesPerformanceDrilldowns({
  overdueReceivables,
  unansweredTransfers,
  readyToRepitch,
  selectedAgentKey,
  selectedAgentName,
  onClearAgentFilter,
}: SalesPerformanceDrilldownsProps) {
  const [arBandFilter, setArBandFilter] = useState<'all' | 'red' | 'amber'>('all');

  const filteredOverdue = useMemo(() => {
    return overdueReceivables.filter((item) => {
      if (selectedAgentKey && item.personKey !== selectedAgentKey) return false;
      if (arBandFilter !== 'all' && item.band !== arBandFilter) return false;
      return true;
    });
  }, [overdueReceivables, selectedAgentKey, arBandFilter]);

  const filteredChats = useMemo(() => {
    if (!selectedAgentKey) return unansweredTransfers;
    return unansweredTransfers.filter((c) => c.personKey === selectedAgentKey);
  }, [unansweredTransfers, selectedAgentKey]);

  const filteredRepitch = useMemo(() => {
    if (!selectedAgentKey) return readyToRepitch;
    return readyToRepitch.filter((r) => r.personKey === selectedAgentKey);
  }, [readyToRepitch, selectedAgentKey]);

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base font-headline">Actionable Drill-Downs</CardTitle>
            <CardDescription>
              Spot-check real orders, overdue accounts, unanswered Meta-transferred chats, and finished lay-aways ready for a new pitch.
            </CardDescription>
          </div>
          {selectedAgentName && (
            <Button variant="outline" size="sm" onClick={onClearAgentFilter}>
              Filtered: {selectedAgentName} ✕
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent>
        <Tabs defaultValue="receivables" className="space-y-4">
          <TabsList className="flex-wrap h-auto">
            <TabsTrigger value="receivables" className="gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
              At-Risk &amp; Stalled Receivables ({filteredOverdue.length})
            </TabsTrigger>
            <TabsTrigger value="chats" className="gap-1.5">
              <MessageSquareWarning className="h-3.5 w-3.5 text-rose-600" />
              Unanswered Transferred Chats ({filteredChats.length})
            </TabsTrigger>
            <TabsTrigger value="repitch" className="gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-emerald-600" />
              Finished Lay-aways to Re-Pitch ({filteredRepitch.length})
            </TabsTrigger>
          </TabsList>

          {/* Tab 1: Overdue Receivables */}
          <TabsContent value="receivables" className="space-y-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { key: 'all', label: 'All At-Risk' },
                  { key: 'red', label: 'Red / Stalled (45d+ or 15d+ past due)' },
                  { key: 'amber', label: 'Amber / Needs Nudge (31–45d)' },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.key}
                  type="button"
                  onClick={() => setArBandFilter(pill.key)}
                  className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors ${
                    arBandFilter === pill.key
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'bg-background text-muted-foreground border-border hover:bg-muted'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            {filteredOverdue.length === 0 ? (
              <p className="text-sm text-muted-foreground py-8 text-center">
                No Amber or Red receivables in this view.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Customer / Order</TableHead>
                      <TableHead>Agent</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead>Health</TableHead>
                      <TableHead>Last Payment / Due</TableHead>
                      <TableHead className="text-right">Balance Due</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredOverdue.map((row) => (
                      <TableRow key={row.orderId}>
                        <TableCell>
                          <Link
                            href={`/dashboard/customers/${row.customerId}`}
                            className="font-medium text-primary hover:underline"
                          >
                            {row.customerName}
                          </Link>
                          <div className="text-xs text-muted-foreground font-mono">
                            <Link href={`/dashboard/orders/${row.orderId}`} className="hover:underline">
                              {row.shortId}
                            </Link>
                            {' · '}
                            {row.orderStatus}
                          </div>
                        </TableCell>
                        <TableCell className="text-sm">{row.agentName}</TableCell>
                        <TableCell>
                          <Badge
                            variant="outline"
                            className={
                              row.bucket === 'delivered_installment'
                                ? 'border-purple-300 bg-purple-50 text-purple-800'
                                : 'border-blue-300 bg-blue-50 text-blue-800'
                            }
                          >
                            {row.bucket === 'delivered_installment'
                              ? 'Delivered Installment'
                              : `Unshipped ${row.paymentMethod}`}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant="outline"
                            className={
                              row.band === 'red'
                                ? 'border-rose-300 bg-rose-50 text-rose-800'
                                : 'border-amber-300 bg-amber-50 text-amber-800'
                            }
                          >
                            {row.band === 'red' ? 'Red' : 'Amber'} · {row.daysOverdueOrSilent}d
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {row.nextDueDate
                            ? `Due ${format(new Date(row.nextDueDate), 'MMM d, yyyy')}`
                            : row.lastPaymentDate
                              ? `Last paid ${format(new Date(row.lastPaymentDate), 'MMM d, yyyy')}`
                              : 'No payment logged'}
                        </TableCell>
                        <TableCell className="text-right font-semibold">{fmtPeso(row.balanceDue)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </TabsContent>

          {/* Tab 2: Unanswered Transferred Chats */}
          <TabsContent value="chats">
            {filteredChats.length === 0 ? (
              <p className="text-sm text-muted-foreground py-8 text-center">
                No unanswered Meta-transferred chats in this window.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Customer</TableHead>
                      <TableHead>Assigned / Owner</TableHead>
                      <TableHead>Transfer Reason</TableHead>
                      <TableHead>Waiting</TableHead>
                      <TableHead>Last Customer Message</TableHead>
                      <TableHead className="text-right">Spot-Check</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredChats.map((chat) => (
                      <TableRow key={chat.psid}>
                        <TableCell className="font-medium">
                          {chat.customerId ? (
                            <Link
                              href={`/dashboard/customers/${chat.customerId}`}
                              className="text-primary hover:underline"
                            >
                              {chat.customerName}
                            </Link>
                          ) : (
                            chat.customerName
                          )}
                          <div className="text-[11px] text-muted-foreground">
                            {format(new Date(chat.transferAt), 'MMM d, h:mm a')}
                          </div>
                        </TableCell>
                        <TableCell className="text-sm">
                          {chat.assignedAgentName || (
                            <span className="text-muted-foreground">Shared Inbox</span>
                          )}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-xs">
                            {chat.transferReason.replace(/_/g, ' ')}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant="outline"
                            className={
                              chat.windowExpired24h
                                ? 'border-rose-300 bg-rose-50 text-rose-800'
                                : 'border-amber-300 bg-amber-50 text-amber-800'
                            }
                          >
                            {chat.hoursWaiting}h {chat.windowExpired24h ? '(>24h Missed)' : '(<24h Open)'}
                          </Badge>
                        </TableCell>
                        <TableCell className="max-w-xs truncate text-xs text-muted-foreground">
                          {chat.lastCustomerSnippet}
                        </TableCell>
                        <TableCell className="text-right">
                          <Link
                            href={`/dashboard/chat?psid=${encodeURIComponent(chat.psid)}`}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
                          >
                            Open Chat <ExternalLink className="h-3 w-3" />
                          </Link>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </TabsContent>

          {/* Tab 3: Finished Lay-aways Ready for Next Pitch */}
          <TabsContent value="repitch">
            {filteredRepitch.length === 0 ? (
              <p className="text-sm text-muted-foreground py-8 text-center">
                No recently completed lay-aways waiting for a follow-up pitch.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Suki Customer</TableHead>
                      <TableHead>Agent</TableHead>
                      <TableHead>Finished Order</TableHead>
                      <TableHead>Finished</TableHead>
                      <TableHead className="text-right">Completed Amount</TableHead>
                      <TableHead className="text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredRepitch.map((item) => (
                      <TableRow key={item.completedOrderId}>
                        <TableCell className="font-medium">
                          <Link
                            href={`/dashboard/customers/${item.customerId}`}
                            className="text-primary hover:underline"
                          >
                            {item.customerName}
                          </Link>
                        </TableCell>
                        <TableCell className="text-sm">{item.agentName}</TableCell>
                        <TableCell className="font-mono text-xs">
                          <Link
                            href={`/dashboard/orders/${item.completedOrderId}`}
                            className="hover:underline"
                          >
                            {item.completedOrderShortId}
                          </Link>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {item.daysSinceFinished}d ago ({format(new Date(item.completedAt), 'MMM d')})
                        </TableCell>
                        <TableCell className="text-right font-semibold">
                          {fmtPeso(item.completedAmount)}
                        </TableCell>
                        <TableCell className="text-right">
                          {item.psid ? (
                            <Link
                              href={`/dashboard/chat?psid=${encodeURIComponent(item.psid)}`}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
                            >
                              Open Chat <ExternalLink className="h-3 w-3" />
                            </Link>
                          ) : (
                            <Link
                              href={`/dashboard/customers/${item.customerId}`}
                              className="text-xs font-semibold text-primary hover:underline"
                            >
                              View Profile
                            </Link>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}
