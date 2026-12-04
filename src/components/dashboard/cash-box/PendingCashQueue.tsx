'use client';

import { useState } from 'react';
import Link from 'next/link';
import { format, isValid } from 'date-fns';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CheckCircle2, AlertTriangle, Eye } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import type { CashBoxWalkInPayment } from '@/types/cash-box.types';

const peso = (n: number) => `₱${n.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function PendingCashQueue({
  items,
  isMutating,
  onConfirm,
  onDispute,
}: {
  items: CashBoxWalkInPayment[];
  isMutating: boolean;
  onConfirm: (paymentId: string) => void;
  onDispute: (paymentId: string, reason: string) => void;
}) {
  const [disputeId, setDisputeId] = useState<string | null>(null);
  const [reasonDraft, setReasonDraft] = useState('');

  if (items.length === 0) {
    return (
      <div className="rounded-lg border-2 border-dashed p-10 text-center text-sm text-muted-foreground">
        No pending walk-in cash payments waiting for confirmation.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {items.map((p) => {
        const d = new Date(p.paymentDate);
        const isDisputed = p.cashierStatus === 'disputed';
        return (
          <div
            key={p.id}
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border p-3.5 bg-card"
          >
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                {p.orderId ? (
                  <Link href={`/dashboard/orders/${p.orderId}`} className="font-semibold text-primary hover:underline">
                    #{p.orderShortId}
                  </Link>
                ) : (
                  <span className="font-semibold">-</span>
                )}
                <span className="font-medium">{p.customerName}</span>
                <Badge variant={isDisputed ? 'destructive' : 'secondary'} className="text-[11px]">
                  {isDisputed ? 'Disputed' : 'Awaiting Cash Receipt'}
                </Badge>
              </div>
              <div className="text-xs text-muted-foreground flex flex-wrap gap-x-3 gap-y-0.5">
                <span>Logged by {p.salesPersonName}</span>
                <span>{isValid(d) ? format(d, 'MMM d, yyyy h:mm a') : ''}</span>
                {p.notes && <span className="truncate max-w-xs" title={p.notes}>Note: {p.notes}</span>}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <span className="text-base font-bold mr-2">{peso(p.amount)}</span>

              {p.proofUrl && (
                <Dialog>
                  <DialogTrigger asChild>
                    <Button variant="outline" size="sm" className="h-8">
                      <Eye className="h-3.5 w-3.5 mr-1" /> Proof
                    </Button>
                  </DialogTrigger>
                  <DialogContent className="max-w-2xl">
                    <DialogHeader>
                      <DialogTitle>Cash Proof — #{p.orderShortId}</DialogTitle>
                    </DialogHeader>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p.proofUrl} alt="Cash Proof" className="max-h-[70vh] mx-auto object-contain rounded" />
                  </DialogContent>
                </Dialog>
              )}

              <Button
                size="sm"
                className="h-8"
                disabled={isMutating}
                onClick={() => onConfirm(p.id)}
              >
                <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                Confirm Cash Received
              </Button>

              {!isDisputed && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 text-destructive border-destructive/40"
                  disabled={isMutating}
                  onClick={() => {
                    setDisputeId(disputeId === p.id ? null : p.id);
                    setReasonDraft('');
                  }}
                >
                  <AlertTriangle className="h-3.5 w-3.5 mr-1" />
                  Didn&apos;t Receive
                </Button>
              )}
            </div>

            {disputeId === p.id && (
              <div className="w-full flex flex-wrap items-center gap-2 pt-2 border-t sm:col-span-2">
                <Input
                  value={reasonDraft}
                  onChange={(e) => setReasonDraft(e.target.value)}
                  placeholder="Why? e.g. Customer paid GCash instead / not handed over"
                  className="h-8 flex-1 min-w-[200px] text-xs"
                />
                <Button
                  size="sm"
                  variant="destructive"
                  className="h-8"
                  disabled={isMutating}
                  onClick={() => {
                    onDispute(p.id, reasonDraft || 'Cash not received');
                    setDisputeId(null);
                  }}
                >
                  Submit Dispute
                </Button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
