'use client';

import { format, isValid } from 'date-fns';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Check, Eye, X } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import type { CashBoxCount, CashBoxTurnover } from '@/types/cash-box.types';

const peso = (n: number) => `₱${n.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function CashTurnoversTab({
  turnovers,
  counts,
  isManagement,
  isMutating,
  onReviewTurnover,
  onAcknowledgeCount,
}: {
  turnovers: CashBoxTurnover[];
  counts: CashBoxCount[];
  isManagement: boolean;
  isMutating: boolean;
  onReviewTurnover: (turnoverId: string, decision: 'confirm' | 'reject') => void;
  onAcknowledgeCount: (countId: string) => void;
}) {
  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <h3 className="text-sm font-semibold">Cash Turnovers &amp; Bank Deposits</h3>
        {turnovers.length === 0 ? (
          <div className="rounded-lg border-2 border-dashed p-8 text-center text-sm text-muted-foreground">
            No turnovers or deposits submitted yet.
          </div>
        ) : (
          <div className="space-y-2.5">
            {turnovers.map((t) => {
              const d = new Date(t.submittedAt);
              return (
                <div
                  key={t.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border p-3.5 bg-card"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-base">{peso(t.amount)}</span>
                      <span className="text-sm font-medium">→ {t.destination}</span>
                      <Badge
                        variant={
                          t.status === 'confirmed'
                            ? 'default'
                            : t.status === 'rejected'
                              ? 'destructive'
                              : 'secondary'
                        }
                        className="text-[11px]"
                      >
                        {t.status === 'confirmed'
                          ? 'Confirmed ✓'
                          : t.status === 'rejected'
                            ? 'Rejected'
                            : 'Awaiting Owner'}
                      </Badge>
                    </div>
                    <div className="text-xs text-muted-foreground flex flex-wrap gap-x-3">
                      <span>Submitted by {t.submittedByName}</span>
                      <span>{isValid(d) ? format(d, 'MMM d, yyyy h:mm a') : ''}</span>
                      {t.coveredPaymentIds.length > 0 && (
                        <span>Covers {t.coveredPaymentIds.length} walk-in payment(s)</span>
                      )}
                      {t.notes && <span>Note: {t.notes}</span>}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {t.proofUrl && (
                      <Dialog>
                        <DialogTrigger asChild>
                          <Button variant="outline" size="sm" className="h-8">
                            <Eye className="h-3.5 w-3.5 mr-1" /> Deposit Slip
                          </Button>
                        </DialogTrigger>
                        <DialogContent className="max-w-2xl">
                          <DialogHeader>
                            <DialogTitle>Turnover / Deposit Slip</DialogTitle>
                          </DialogHeader>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={t.proofUrl} alt="Deposit Slip" className="max-h-[70vh] mx-auto object-contain rounded" />
                        </DialogContent>
                      </Dialog>
                    )}

                    {t.status === 'pending_owner' && isManagement && (
                      <>
                        <Button
                          size="sm"
                          className="h-8"
                          disabled={isMutating}
                          onClick={() => onReviewTurnover(t.id, 'confirm')}
                        >
                          <Check className="h-3.5 w-3.5 mr-1" /> Confirm Received
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 text-destructive"
                          disabled={isMutating}
                          onClick={() => onReviewTurnover(t.id, 'reject')}
                        >
                          <X className="h-3.5 w-3.5 mr-1" /> Reject
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="space-y-3">
        <h3 className="text-sm font-semibold">Drawer Cash Counts</h3>
        {counts.length === 0 ? (
          <div className="rounded-lg border-2 border-dashed p-8 text-center text-sm text-muted-foreground">
            No cash counts recorded yet.
          </div>
        ) : (
          <div className="space-y-2">
            {counts.map((c) => {
              const d = new Date(c.countedAt);
              const isMatch = Math.abs(c.variance) < 1;
              return (
                <div key={c.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border p-3 text-xs">
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-sm">Actual: {peso(c.actualBalance)}</span>
                      <span className="text-muted-foreground">(Expected: {peso(c.expectedBalance)})</span>
                      <Badge
                        variant={isMatch ? 'outline' : 'destructive'}
                        className={isMatch ? 'border-emerald-400 text-emerald-700' : ''}
                      >
                        {isMatch
                          ? 'Match ✓'
                          : c.variance < 0
                            ? `Short ${peso(Math.abs(c.variance))}`
                            : `Over +${peso(c.variance)}`}
                      </Badge>
                    </div>
                    <div className="text-muted-foreground">
                      Counted by {c.countedByName} · {isValid(d) ? format(d, 'MMM d, yyyy h:mm a') : ''}
                      {c.notes ? ` · ${c.notes}` : ''}
                    </div>
                  </div>
                  {isManagement && !c.ownerAcknowledgedAt && !isMatch && (
                    <Button size="sm" variant="outline" className="h-7" disabled={isMutating} onClick={() => onAcknowledgeCount(c.id)}>
                      Acknowledge
                    </Button>
                  )}
                  {c.ownerAcknowledgedAt && (
                    <span className="text-emerald-700 font-medium">Acknowledged by {c.ownerAcknowledgedByName}</span>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
