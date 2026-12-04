'use client';

import { format, isValid } from 'date-fns';
import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Eye, Receipt } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import type { CashBoxLedgerEntry, CashLedgerEntryType } from '@/types/cash-box.types';

const peso = (n: number) => `₱${n.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const TYPE_LABEL: Record<CashLedgerEntryType, string> = {
  opening_balance: 'Opening Float',
  walkin_cash_in: 'Walk-In Cash',
  cash_topup: 'Cash Top-Up',
  cash_expense: 'Cash Out / Expense',
  owner_turnover: 'Turnover / Deposit',
  count_adjustment: 'Count Adjustment',
};

export function CashLedgerTab({
  entries,
  isManagement,
  isMutating,
  onReviewExpense,
}: {
  entries: CashBoxLedgerEntry[];
  isManagement: boolean;
  isMutating: boolean;
  onReviewExpense: (ledgerId: string, decision: 'post_to_expenses' | 'cash_box_only') => void;
}) {
  if (entries.length === 0) {
    return (
      <div className="rounded-lg border-2 border-dashed p-10 text-center text-sm text-muted-foreground">
        No cash movements recorded yet.
      </div>
    );
  }

  return (
    <div className="overflow-x-auto rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Date</TableHead>
            <TableHead>Type</TableHead>
            <TableHead>Details</TableHead>
            <TableHead>Recorded By</TableHead>
            <TableHead className="text-right">In / Out</TableHead>
            <TableHead className="text-right">Balance</TableHead>
            <TableHead className="text-right">Status / Action</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {entries.map((e) => {
            const d = new Date(e.entryDate);
            const isIn = e.direction === 'in';
            return (
              <TableRow key={e.id}>
                <TableCell className="whitespace-nowrap text-xs">
                  {isValid(d) ? format(d, 'MMM d, h:mm a') : '-'}
                </TableCell>
                <TableCell className="text-xs font-medium whitespace-nowrap">
                  {TYPE_LABEL[e.entryType] || e.entryType}
                </TableCell>
                <TableCell className="text-xs max-w-[240px]">
                  <div className="font-medium truncate" title={e.description || undefined}>
                    {e.category ? `${e.category} · ` : ''}{e.description || '-'}
                  </div>
                  {e.orderId && (
                    <Link href={`/dashboard/orders/${e.orderId}`} className="text-primary hover:underline text-[11px]">
                      Order #{e.orderId.slice(0, 7).toUpperCase()}
                    </Link>
                  )}
                  {e.proofUrl && (
                    <Dialog>
                      <DialogTrigger asChild>
                        <button type="button" className="ml-2 inline-flex items-center text-[11px] text-primary hover:underline">
                          <Eye className="h-3 w-3 mr-0.5" /> Receipt
                        </button>
                      </DialogTrigger>
                      <DialogContent className="max-w-2xl">
                        <DialogHeader>
                          <DialogTitle>Cash Box Receipt</DialogTitle>
                        </DialogHeader>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={e.proofUrl} alt="Receipt" className="max-h-[70vh] mx-auto object-contain rounded" />
                      </DialogContent>
                    </Dialog>
                  )}
                </TableCell>
                <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                  {e.recordedByName}
                </TableCell>
                <TableCell className={`text-right font-semibold whitespace-nowrap ${isIn ? 'text-emerald-600' : 'text-destructive'}`}>
                  {isIn ? '+' : '−'}{peso(e.amount)}
                </TableCell>
                <TableCell className="text-right font-mono text-xs whitespace-nowrap">
                  {peso(e.runningBalance)}
                </TableCell>
                <TableCell className="text-right whitespace-nowrap">
                  {e.entryType === 'cash_expense' && e.ownerExpenseStatus === 'pending' ? (
                    isManagement ? (
                      <div className="flex justify-end gap-1">
                        <Button
                          size="sm"
                          className="h-7 text-[11px] px-2"
                          disabled={isMutating}
                          onClick={() => onReviewExpense(e.id, 'post_to_expenses')}
                        >
                          <Receipt className="h-3 w-3 mr-1" /> Post to Expenses
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 text-[11px] px-2"
                          disabled={isMutating}
                          onClick={() => onReviewExpense(e.id, 'cash_box_only')}
                        >
                          Cash-Box Only
                        </Button>
                      </div>
                    ) : (
                      <Badge variant="outline" className="border-amber-400 text-amber-700 text-[10px]">
                        Pending Owner Review
                      </Badge>
                    )
                  ) : e.entryType === 'cash_expense' && e.ownerExpenseStatus === 'posted' ? (
                    <Badge variant="outline" className="border-emerald-400 text-emerald-700 text-[10px]">
                      Posted to Expenses ✓
                    </Badge>
                  ) : e.entryType === 'cash_expense' && e.ownerExpenseStatus === 'cash_box_only' ? (
                    <Badge variant="secondary" className="text-[10px]">
                      {/cash\s*advance|vale/i.test(e.category || '') ? 'Cash Advance (Salary Deduction)' : 'Cash-Box Only'}
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="text-[10px]">Recorded</Badge>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
