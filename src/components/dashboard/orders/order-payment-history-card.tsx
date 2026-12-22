'use client';

import { useState } from 'react';
import { format } from 'date-fns';
import { FileText } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { OrderDetailPayment } from '@/hooks/useOrderDetail';
import { cn } from '@/lib/utils';
import { OrderAiPaymentRows } from './order-ai-payment-rows';

interface OrderPaymentHistoryCardProps {
  payments: OrderDetailPayment[];
  orderId?: string;
  canEdit?: boolean;
  onOpenLogPayment?: (actionId: string) => void;
  onChanged?: () => void;
}

const FEE_LABELS: Record<string, string> = {
  tip: 'Tip',
  shipping_fee: 'SF',
  late_penalty: 'Penalty',
};

/** Displays an order's logged payments, clearly flagging Rejected entries. */
export function OrderPaymentHistoryCard({
  payments,
  orderId,
  canEdit,
  onOpenLogPayment,
  onChanged,
}: OrderPaymentHistoryCardProps) {
  const [hasAiRows, setHasAiRows] = useState(false);

  return (
    <Card className="md:col-span-3">
      <CardHeader>
        <CardTitle>Payment History</CardTitle>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Date</TableHead>
              <TableHead>Method</TableHead>
              <TableHead className="text-right">Amount</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <OrderAiPaymentRows
              orderId={orderId}
              canEdit={canEdit}
              onOpenLogPayment={onOpenLogPayment}
              onChanged={onChanged}
              onHasAiRowsChange={setHasAiRows}
            />
            {payments.length > 0 ? (
              payments.map((p) => {
                const isRejected = p.status === 'Rejected';
                const feeLabel = !isRejected && p.feeType ? FEE_LABELS[p.feeType] ?? p.feeType : null;
                return (
                  <TableRow key={p.id} className={cn(isRejected && 'opacity-60 bg-muted/20')}>
                    <TableCell>
                      <span className={cn(isRejected && 'line-through')}>
                        {format(new Date(p.paymentDate), 'PPp')}
                      </span>
                      {p.proofUrl && (
                        <div className="mt-1">
                          <a
                            href={p.proofUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="text-xs text-blue-500 hover:underline inline-flex items-center gap-1"
                          >
                            <FileText className="h-3 w-3" />
                            View Proof
                          </a>
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={cn(isRejected && 'line-through')}>{p.paymentMethod}</span>
                        {isRejected && (
                          <Badge variant="destructive" className="text-[10px] px-1.5 py-0">
                            Rejected
                          </Badge>
                        )}
                        {feeLabel && (
                          <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                            {feeLabel}
                          </Badge>
                        )}
                      </div>
                      {isRejected && p.notes && (
                        <p className="mt-0.5 text-[11px] text-muted-foreground truncate max-w-[240px]" title={p.notes}>
                          {p.notes}
                        </p>
                      )}
                    </TableCell>
                    <TableCell className={cn('text-right font-medium', isRejected && 'line-through text-muted-foreground')}>
                      ₱{(p.amount || 0).toFixed(2)}
                    </TableCell>
                  </TableRow>
                );
              })
            ) : !hasAiRows ? (
              <TableRow>
                <TableCell colSpan={3} className="h-24 text-center">
                  No payments logged yet.
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
