import Link from 'next/link';
import { TabsContent } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { RemittanceResult } from '@/types/accounting.types';

interface RemittanceAnomalyTabsProps {
  paginatedRts: RemittanceResult[];
  allRtsCount: number;
  paginatedSfOnly: RemittanceResult[];
  paginatedDuplicate: RemittanceResult[];
  openedRtsOrderIds: Set<string>;
  openingRtsIds: Set<string>;
  onOpenRtsCase: (res: RemittanceResult) => void;
  onOpenAllFullRts: () => void;
}

export function RemittanceAnomalyTabs({
  paginatedRts,
  allRtsCount,
  paginatedSfOnly,
  paginatedDuplicate,
  openedRtsOrderIds,
  openingRtsIds,
  onOpenRtsCase,
  onOpenAllFullRts,
}: RemittanceAnomalyTabsProps) {
  const hasPendingFullRts = paginatedRts.some(
    (r) => !r.isPartialRts && r.fullOrderId && !openedRtsOrderIds.has(r.fullOrderId),
  );

  return (
    <>
      <TabsContent value="rts_detected" className="space-y-3">
        {allRtsCount > 0 && hasPendingFullRts && (
          <div className="flex justify-end">
            <Button size="sm" variant="destructive" onClick={onOpenAllFullRts}>
              Open All Full-RTS Cases
            </Button>
          </div>
        )}
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Order</TableHead>
                <TableHead>Tracking No.</TableHead>
                <TableHead>Type</TableHead>
                <TableHead className="text-right">Refund</TableHead>
                <TableHead>Details</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {paginatedRts.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="h-24 text-center text-muted-foreground">
                    No RTS refunds detected in this remittance file.
                  </TableCell>
                </TableRow>
              ) : (
                paginatedRts.map((res, i) => {
                  const isOpened = Boolean(res.fullOrderId && openedRtsOrderIds.has(res.fullOrderId));
                  const isOpening = Boolean(res.fullOrderId && openingRtsIds.has(res.fullOrderId));
                  return (
                    <TableRow key={i}>
                      <TableCell>
                        {res.fullOrderId ? (
                          <Link href={`/dashboard/orders/${res.fullOrderId}`} className="font-mono font-semibold text-primary hover:underline">
                            #{res.orderId}
                          </Link>
                        ) : (
                          <span className="font-mono">#{res.orderId}</span>
                        )}
                        {res.customerName && <div className="text-xs text-muted-foreground">{res.customerName}</div>}
                      </TableCell>
                      <TableCell className="font-mono text-xs">{res.trackingNumber}</TableCell>
                      <TableCell>
                        <Badge variant={res.isPartialRts ? 'secondary' : 'destructive'}>
                          {res.isPartialRts ? 'Partial Box RTS' : 'Full RTS'}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right font-medium text-emerald-700">
                        ₱{(res.refundAmount || 0).toLocaleString()}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground max-w-xs">{res.message}</TableCell>
                      <TableCell className="text-right">
                        {res.fullOrderId && (
                          <Button
                            size="sm"
                            variant={isOpened ? 'outline' : 'destructive'}
                            disabled={isOpened || isOpening}
                            onClick={() => onOpenRtsCase(res)}
                          >
                            {isOpened ? 'Case Opened' : isOpening ? 'Opening...' : 'Open RTS Case'}
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      </TabsContent>

      <TabsContent value="sf_only_unpaid">
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Order</TableHead>
                <TableHead>Tracking No.</TableHead>
                <TableHead className="text-right">SPX SF Remitted</TableHead>
                <TableHead className="text-right">Balance Due</TableHead>
                <TableHead>Details</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {paginatedSfOnly.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="h-24 text-center text-muted-foreground">
                    No SF-only unpaid anomalies detected.
                  </TableCell>
                </TableRow>
              ) : (
                paginatedSfOnly.map((res, i) => (
                  <TableRow key={i}>
                    <TableCell>
                      {res.fullOrderId ? (
                        <Link href={`/dashboard/orders/${res.fullOrderId}`} className="font-mono font-semibold text-primary hover:underline">
                          #{res.orderId}
                        </Link>
                      ) : (
                        <span className="font-mono">#{res.orderId}</span>
                      )}
                      {res.customerName && <div className="text-xs text-muted-foreground">{res.customerName}</div>}
                    </TableCell>
                    <TableCell className="font-mono text-xs">{res.trackingNumber}</TableCell>
                    <TableCell className="text-right font-medium">₱{res.codAmount.toLocaleString()}</TableCell>
                    <TableCell className="text-right font-semibold text-amber-700">
                      ₱{(res.balanceDue || 0).toLocaleString()}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground max-w-xs">{res.message}</TableCell>
                    <TableCell className="text-right">
                      {res.fullOrderId && (
                        <Button size="sm" variant="outline" asChild>
                          <Link href={`/dashboard/orders/${res.fullOrderId}`}>Log Payment</Link>
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </TabsContent>

      <TabsContent value="duplicate_tracking">
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Tracking No.</TableHead>
                <TableHead>Conflicting Orders</TableHead>
                <TableHead className="text-right">SPX COD</TableHead>
                <TableHead>Details</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {paginatedDuplicate.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={4} className="h-24 text-center text-muted-foreground">
                    No duplicate tracking conflicts detected.
                  </TableCell>
                </TableRow>
              ) : (
                paginatedDuplicate.map((res, i) => (
                  <TableRow key={i}>
                    <TableCell className="font-mono text-xs font-semibold">{res.trackingNumber}</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-2">
                        {(res.duplicateOrderIds || []).map((id) => (
                          <Link
                            key={id}
                            href={`/dashboard/orders/${id}`}
                            className="font-mono text-xs font-semibold text-primary hover:underline"
                          >
                            #{id.substring(0, 7).toUpperCase()}
                          </Link>
                        ))}
                      </div>
                    </TableCell>
                    <TableCell className="text-right font-medium">₱{res.codAmount.toLocaleString()}</TableCell>
                    <TableCell className="text-xs text-destructive font-medium">{res.message}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </TabsContent>
    </>
  );
}
