import { useMemo, useState } from 'react';
import Link from 'next/link';
import { format } from 'date-fns';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { AuditChannel, AuditUnremittedOrder } from '@/types';

interface UnremittedShippedTabProps {
  orders: AuditUnremittedOrder[];
  busyId: string | null;
  onSettleSingle: (order: AuditUnremittedOrder) => void;
  onBatchSettle: (orders: AuditUnremittedOrder[]) => void;
  onOpenRts: (orderId: string) => void;
}

const CHANNEL_LABELS: Record<'all' | AuditChannel, string> = {
  all: 'All',
  spx: 'SPX',
  other_courier: 'J&T / Flash / LBC',
  walkin_bus_lalamove: 'Walk-In / Bus / Lalamove',
  installment_layaway: 'Installment / Lay-away',
};

export function UnremittedShippedTab({
  orders,
  busyId,
  onSettleSingle,
  onBatchSettle,
  onOpenRts,
}: UnremittedShippedTabProps) {
  const [channel, setChannel] = useState<'all' | AuditChannel>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(1);
  const perPage = 20;

  const filtered = useMemo(
    () => (channel === 'all' ? orders : orders.filter((o) => o.channel === channel)),
    [orders, channel],
  );

  const totalPages = Math.max(1, Math.ceil(filtered.length / perPage));
  const paginated = useMemo(
    () => filtered.slice((page - 1) * perPage, page * perPage),
    [filtered, page],
  );

  const selectedOrders = useMemo(
    () => filtered.filter((o) => selectedIds.has(o.id)),
    [filtered, selectedIds],
  );

  const toggleAll = (checked: boolean) => {
    const next = new Set(selectedIds);
    for (const o of paginated) {
      if (checked) next.add(o.id);
      else next.delete(o.id);
    }
    setSelectedIds(next);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {(Object.keys(CHANNEL_LABELS) as Array<'all' | AuditChannel>).map((key) => {
            const count = key === 'all' ? orders.length : orders.filter((o) => o.channel === key).length;
            return (
              <Button
                key={key}
                size="sm"
                variant={channel === key ? 'default' : 'outline'}
                onClick={() => { setChannel(key); setPage(1); }}
              >
                {CHANNEL_LABELS[key]} ({count})
              </Button>
            );
          })}
        </div>
        {selectedOrders.length > 0 && (
          <Button
            size="sm"
            disabled={busyId === 'batch'}
            onClick={() => {
              onBatchSettle(selectedOrders);
              setSelectedIds(new Set());
            }}
          >
            {busyId === 'batch' ? 'Settling...' : `Batch Settle Selected (${selectedOrders.length})`}
          </Button>
        )}
      </div>

      <div className="rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10">
                <Checkbox
                  checked={paginated.length > 0 && paginated.every((o) => selectedIds.has(o.id))}
                  onCheckedChange={(c) => toggleAll(c === true)}
                />
              </TableHead>
              <TableHead>Customer / Order</TableHead>
              <TableHead>Channel</TableHead>
              <TableHead>Shipped</TableHead>
              <TableHead>Tracking #</TableHead>
              <TableHead className="text-right">Balance Due</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {paginated.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="h-24 text-center text-muted-foreground">
                  No overdue unremitted shipped orders in this channel.
                </TableCell>
              </TableRow>
            ) : (
              paginated.map((o) => (
                <TableRow key={o.id}>
                  <TableCell>
                    <Checkbox
                      checked={selectedIds.has(o.id)}
                      onCheckedChange={(c) => {
                        const next = new Set(selectedIds);
                        if (c === true) next.add(o.id);
                        else next.delete(o.id);
                        setSelectedIds(next);
                      }}
                    />
                  </TableCell>
                  <TableCell>
                    <div className="font-medium">{o.customerName}</div>
                    <Link href={`/dashboard/orders/${o.id}`} className="font-mono text-xs text-primary hover:underline">
                      #{o.shortId}
                    </Link>
                    <span className="ml-2 text-xs text-muted-foreground">{o.paymentMethod}</span>
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline">{CHANNEL_LABELS[o.channel]}</Badge>
                  </TableCell>
                  <TableCell>
                    <div className="text-xs">{format(new Date(o.shippedAt), 'MMM d, yyyy')}</div>
                    <Badge variant="destructive" className="mt-0.5 text-[10px]">{o.daysSinceShipped}d ago</Badge>
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground max-w-[160px] truncate">
                    {o.trackingNumber || '—'}
                  </TableCell>
                  <TableCell className="text-right font-semibold">₱{o.balanceDue.toFixed(2)}</TableCell>
                  <TableCell className="text-right space-x-1 whitespace-nowrap">
                    <Button size="sm" variant="outline" onClick={() => onSettleSingle(o)}>
                      Settle COD
                    </Button>
                    {o.channel === 'spx' && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-destructive"
                        disabled={busyId === o.id}
                        onClick={() => onOpenRts(o.id)}
                      >
                        Open RTS
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      {filtered.length > perPage && (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span>
            Showing {(page - 1) * perPage + 1}–{Math.min(page * perPage, filtered.length)} of {filtered.length}
          </span>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              Previous
            </Button>
            <Button size="sm" variant="outline" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
              Next
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
