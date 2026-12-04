'use client';

import { useMemo, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Skeleton } from '@/components/ui/skeleton';
import { useUserProfile } from '@/hooks/useUserProfile';
import { useCashBox } from '@/hooks/useCashBox';
import { PendingCashQueue } from '@/components/dashboard/cash-box/PendingCashQueue';
import { CashLedgerTab } from '@/components/dashboard/cash-box/CashLedgerTab';
import { CashTurnoversTab } from '@/components/dashboard/cash-box/CashTurnoversTab';
import {
  CashCountDialog,
  CashExpenseDialog,
  CashTopUpDialog,
  CashTurnoverDialog,
} from '@/components/dashboard/cash-box/CashActionDialogs';
import { ArrowDownCircle, ArrowUpCircle, Calculator, PlusCircle, RefreshCw } from 'lucide-react';

const peso = (n: number) => `₱${(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function OfficeCashBoxPage() {
  const { userProfile } = useUserProfile();
  const isManagement = useMemo(
    () => Boolean(userProfile?.roles.some((r) => ['Owner', 'Admin'].includes(r))),
    [userProfile],
  );
  const isCashier = useMemo(
    () => Boolean(userProfile?.roles.some((r) => r === 'Cashier')),
    [userProfile],
  );
  const canAccess = isManagement || isCashier;

  const { data, isLoading, isMutating, refresh, uploadOptionalProof, postAction } = useCashBox(canAccess);

  const [expenseOpen, setExpenseOpen] = useState(false);
  const [turnoverOpen, setTurnoverOpen] = useState(false);
  const [countOpen, setCountOpen] = useState(false);
  const [topUpOpen, setTopUpOpen] = useState(false);

  if (userProfile && !canAccess) {
    return (
      <Card className="m-6 border-destructive/20 bg-destructive/5">
        <CardHeader>
          <CardTitle className="text-destructive">Access Denied</CardTitle>
          <CardDescription>Only Cashiers (Czary / Jas) and Owners can access the Office Cash Box.</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <CardTitle className="font-headline">Office Cash Box</CardTitle>
            <CardDescription>
              Walk-in cash intake, office cash-outs, turnovers to Owners/Bank, and drawer counts (Czary · backup Jas).
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={refresh} disabled={isLoading || isMutating}>
              <RefreshCw className={`h-4 w-4 mr-1.5 ${isLoading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
            {isManagement && (
              <Button size="sm" variant="outline" onClick={() => setTopUpOpen(true)} disabled={isMutating}>
                <PlusCircle className="h-4 w-4 mr-1.5" />
                Float / Top-Up
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={() => setExpenseOpen(true)} disabled={isMutating}>
              <ArrowUpCircle className="h-4 w-4 mr-1.5" />
              Record Cash Out
            </Button>
            <Button size="sm" variant="outline" onClick={() => setCountOpen(true)} disabled={isMutating}>
              <Calculator className="h-4 w-4 mr-1.5" />
              Count Drawer
            </Button>
            <Button size="sm" onClick={() => setTurnoverOpen(true)} disabled={isMutating}>
              <ArrowDownCircle className="h-4 w-4 mr-1.5" />
              Turn Over / Deposit
            </Button>
          </div>
        </CardHeader>

        <CardContent className="space-y-5">
          {isLoading || !data ? (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-24 w-full" />
              ))}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="rounded-lg border p-3.5 bg-card">
                  <div className="text-xs text-muted-foreground">Cash on Hand</div>
                  <div className="text-2xl font-bold mt-1">{peso(data.cashOnHand)}</div>
                  <div className="text-[11px] text-muted-foreground mt-1">
                    {data.heldPaymentsCount} held walk-in payment(s) ({peso(data.heldPaymentsTotal)})
                  </div>
                </div>
                <div className="rounded-lg border p-3.5 bg-card">
                  <div className="text-xs text-muted-foreground">Pending Walk-In Cash</div>
                  <div className="text-2xl font-bold mt-1 text-amber-600">{peso(data.pendingWalkInTotal)}</div>
                  <div className="text-[11px] text-muted-foreground mt-1">
                    {data.pendingWalkInCount} waiting confirmation
                  </div>
                </div>
                <div className="rounded-lg border p-3.5 bg-card">
                  <div className="text-xs text-muted-foreground">Pending Turnovers</div>
                  <div className="text-2xl font-bold mt-1">{peso(data.pendingTurnoverTotal)}</div>
                  <div className="text-[11px] text-muted-foreground mt-1">
                    {data.pendingTurnoverCount} awaiting Owner confirm
                  </div>
                </div>
                <div className="rounded-lg border p-3.5 bg-card">
                  <div className="text-xs text-muted-foreground">Today In / Out</div>
                  <div className="text-sm font-semibold mt-1.5">
                    <span className="text-emerald-600">+{peso(data.todayCashIn)}</span>
                    <span className="mx-1.5 text-muted-foreground">/</span>
                    <span className="text-destructive">−{peso(data.todayCashOut)}</span>
                  </div>
                  <div className="text-[11px] text-muted-foreground mt-1">
                    {data.pendingExpenseApprovalCount > 0
                      ? `${data.pendingExpenseApprovalCount} cash expense(s) for Owner`
                      : 'All expenses reviewed'}
                  </div>
                </div>
              </div>

              <Tabs defaultValue="pending">
                <TabsList className="flex-wrap h-auto">
                  <TabsTrigger value="pending">
                    Pending Walk-In ({data.pendingWalkInPayments.length})
                  </TabsTrigger>
                  <TabsTrigger value="ledger">
                    Cash Ledger ({data.ledgerEntries.length})
                  </TabsTrigger>
                  <TabsTrigger value="turnovers">
                    Turnovers &amp; Counts ({data.turnovers.length})
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="pending" className="mt-4">
                  <PendingCashQueue
                    items={data.pendingWalkInPayments}
                    isMutating={isMutating}
                    onConfirm={(paymentId) =>
                      postAction({ action: 'confirm_walkin_cash', paymentId }, 'Cash Confirmed', 'Added to Cash on Hand.')
                    }
                    onDispute={(paymentId, reason) =>
                      postAction({ action: 'dispute_walkin_cash', paymentId, reason }, 'Cash Disputed', 'Owners have been alerted.')
                    }
                  />
                </TabsContent>

                <TabsContent value="ledger" className="mt-4">
                  <CashLedgerTab
                    entries={data.ledgerEntries}
                    isManagement={isManagement}
                    isMutating={isMutating}
                    onReviewExpense={(ledgerId, decision) =>
                      postAction(
                        { action: 'review_expense', ledgerId, decision },
                        decision === 'post_to_expenses' ? 'Posted to Expenses' : 'Marked Cash-Box Only',
                      )
                    }
                  />
                </TabsContent>

                <TabsContent value="turnovers" className="mt-4">
                  <CashTurnoversTab
                    turnovers={data.turnovers}
                    counts={data.counts}
                    isManagement={isManagement}
                    isMutating={isMutating}
                    onReviewTurnover={(turnoverId, decision) =>
                      postAction(
                        { action: 'review_turnover', turnoverId, decision },
                        decision === 'confirm' ? 'Turnover Confirmed' : 'Turnover Rejected',
                        decision === 'confirm' ? 'Cash on Hand updated and covered Cash payments verified.' : undefined,
                      )
                    }
                    onAcknowledgeCount={(countId) =>
                      postAction({ action: 'acknowledge_count', countId }, 'Count Acknowledged')
                    }
                  />
                </TabsContent>
              </Tabs>
            </>
          )}
        </CardContent>
      </Card>

      <CashExpenseDialog
        open={expenseOpen}
        onOpenChange={setExpenseOpen}
        isMutating={isMutating}
        onSubmit={async (v) => {
          const proofUrl = await uploadOptionalProof(v.file);
          const ok = await postAction(
            { action: 'record_cash_expense', amount: v.amount, category: v.category, description: v.description, proofUrl },
            'Cash Out Recorded',
            'Deducted from Cash on Hand.',
          );
          if (ok) setExpenseOpen(false);
        }}
      />

      <CashTurnoverDialog
        open={turnoverOpen}
        onOpenChange={setTurnoverOpen}
        cashOnHand={data?.cashOnHand ?? 0}
        heldPayments={data?.heldPayments ?? []}
        isMutating={isMutating}
        onSubmit={async (v) => {
          const proofUrl = await uploadOptionalProof(v.file);
          const ok = await postAction(
            {
              action: 'submit_turnover',
              amount: v.amount,
              destination: v.destination,
              notes: v.notes,
              coveredPaymentIds: v.coveredPaymentIds,
              proofUrl,
            },
            'Turnover Submitted',
            'Waiting for Owner confirmation.',
          );
          if (ok) setTurnoverOpen(false);
        }}
      />

      <CashCountDialog
        open={countOpen}
        onOpenChange={setCountOpen}
        expectedBalance={data?.cashOnHand ?? 0}
        isMutating={isMutating}
        onSubmit={async (v) => {
          const ok = await postAction(
            { action: 'record_count', actualBalance: v.actualBalance, notes: v.notes },
            'Cash Count Saved',
          );
          if (ok) setCountOpen(false);
        }}
      />

      <CashTopUpDialog
        open={topUpOpen}
        onOpenChange={setTopUpOpen}
        isMutating={isMutating}
        onSubmit={async (v) => {
          const ok = await postAction(
            { action: 'record_topup', entryType: v.entryType, amount: v.amount, description: v.description },
            'Cash Added',
          );
          if (ok) setTopUpOpen(false);
        }}
      />
    </div>
  );
}
