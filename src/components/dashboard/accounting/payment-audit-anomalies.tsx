import { useMemo, useState } from 'react';
import Link from 'next/link';
import { format } from 'date-fns';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type {
  AuditDuplicateTrackingGroup,
  AuditStoreCreditOrder,
  AuditZeroPaymentOrder,
} from '@/types';

export function ZeroPaymentAnomaliesTab({ orders }: { orders: AuditZeroPaymentOrder[] }) {
  const [query, setQuery] = useState('');
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return orders;
    return orders.filter(
      (o) =>
        o.shortId.toLowerCase().includes(q) ||
        o.customerName.toLowerCase().includes(q) ||
        (o.salesPersonName || '').toLowerCase().includes(q),
    );
  }, [orders, query]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter by order #, customer, or sales agent..."
          className="max-w-sm"
        />
        <span className="text-xs text-muted-foreground">{filtered.length} order(s)</span>
      </div>

      <div className="rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Order / Customer</TableHead>
              <TableHead>Sales Agent</TableHead>
              <TableHead>Issue</TableHead>
              <TableHead>Date</TableHead>
              <TableHead className="text-right">Total</TableHead>
              <TableHead className="text-right">Balance Due</TableHead>
              <TableHead className="text-right">Action</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="h-24 text-center text-muted-foreground">
                  No zero-payment or SF-only anomalies found.
                </TableCell>
              </TableRow>
            ) : (
              filtered.slice(0, 100).map((o) => (
                <TableRow key={o.id}>
                  <TableCell>
                    <Link href={`/dashboard/orders/${o.id}`} className="font-mono text-xs font-semibold text-primary hover:underline">
                      #{o.shortId}
                    </Link>
                    <div className="text-sm font-medium">{o.customerName}</div>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">{o.salesPersonName || '—'}</TableCell>
                  <TableCell>
                    <Badge variant={o.anomalyType === 'sf_only_unpaid' ? 'destructive' : 'secondary'}>
                      {o.anomalyType === 'sf_only_unpaid' ? 'Shipped SF-Only / Unpaid' : 'Balance ₱0 / No Payment'}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-xs">{format(new Date(o.orderDate), 'MMM d, yyyy')}</TableCell>
                  <TableCell className="text-right">₱{o.totalAmount.toFixed(2)}</TableCell>
                  <TableCell className="text-right font-semibold">₱{o.balanceDue.toFixed(2)}</TableCell>
                  <TableCell className="text-right">
                    <Button size="sm" variant="outline" asChild>
                      <Link href={`/dashboard/orders/${o.id}`}>Inspect / Log</Link>
                    </Button>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

export function UnappliedStoreCreditTab({
  orders,
  busyId,
  onApplyCredit,
}: {
  orders: AuditStoreCreditOrder[];
  busyId: string | null;
  onApplyCredit: (orderId: string, amount: number) => void;
}) {
  return (
    <div className="rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Order / Customer</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="text-right">Order Balance</TableHead>
            <TableHead className="text-right">Available Credit</TableHead>
            <TableHead className="text-right">Apply Now</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {orders.length === 0 ? (
            <TableRow>
              <TableCell colSpan={5} className="h-24 text-center text-muted-foreground">
                No unpaid orders with unapplied customer store credit.
              </TableCell>
            </TableRow>
          ) : (
            orders.map((o) => (
              <TableRow key={o.id}>
                <TableCell>
                  <Link href={`/dashboard/orders/${o.id}`} className="font-mono text-xs font-semibold text-primary hover:underline">
                    #{o.shortId}
                  </Link>
                  <div className="text-sm font-medium">{o.customerName}</div>
                </TableCell>
                <TableCell>
                  <Badge variant="outline">{o.orderStatus}</Badge>
                </TableCell>
                <TableCell className="text-right font-medium">₱{o.balanceDue.toFixed(2)}</TableCell>
                <TableCell className="text-right text-emerald-700 font-semibold">₱{o.customerStoreCredit.toFixed(2)}</TableCell>
                <TableCell className="text-right">
                  <Button
                    size="sm"
                    disabled={busyId === o.id}
                    onClick={() => onApplyCredit(o.id, o.applicableAmount)}
                  >
                    {busyId === o.id ? 'Applying...' : `Apply ₱${o.applicableAmount.toFixed(2)}`}
                  </Button>
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  );
}

export function DuplicateTrackingTab({ groups }: { groups: AuditDuplicateTrackingGroup[] }) {
  return (
    <div className="space-y-3">
      {groups.length === 0 ? (
        <div className="rounded-md border p-12 text-center text-muted-foreground">
          No duplicate courier tracking numbers found across active orders.
        </div>
      ) : (
        groups.map((g) => (
          <div key={g.trackingNumber} className="rounded-md border p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-mono text-sm font-bold text-destructive">{g.trackingNumber}</span>
              <Badge variant="destructive">{g.orders.length} orders sharing tracking</Badge>
            </div>
            <div className="grid gap-2 md:grid-cols-2">
              {g.orders.map((o) => (
                <div key={o.id} className="flex items-center justify-between rounded border p-2.5 text-xs">
                  <div>
                    <Link href={`/dashboard/orders/${o.id}`} className="font-mono font-semibold text-primary hover:underline">
                      #{o.shortId}
                    </Link>
                    <span className="ml-2 font-medium">{o.customerName}</span>
                    <div className="text-muted-foreground mt-0.5">
                      {o.orderStatus} · Total ₱{o.totalAmount.toFixed(2)} · Paid ₱{o.amountPaid.toFixed(2)} · Bal ₱{o.balanceDue.toFixed(2)}
                    </div>
                  </div>
                  <Button size="sm" variant="outline" asChild>
                    <Link href={`/dashboard/orders/${o.id}`}>Open</Link>
                  </Button>
                </div>
              ))}
            </div>
          </div>
        ))
      )}
    </div>
  );
}
