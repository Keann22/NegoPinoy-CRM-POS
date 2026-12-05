'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { format, isValid } from 'date-fns';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { AlertTriangle, CheckCircle2, Eye } from 'lucide-react';
import type {
  PaymentStatus,
  StatementDateAmountCandidate,
  VerifyPdfResponse,
} from '@/types/payment-log.types';

const peso = (n: number) =>
  `₱${n.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function formatTime12(hhmm: string | null | undefined): string {
  if (!hhmm) return '';
  const m = hhmm.match(/^(\d{2}):(\d{2})$/);
  if (!m) return hhmm;
  const h24 = Number(m[1]);
  const ap = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${m[2]} ${ap}`;
}

type ConfidenceFilter = 'all' | 'high' | 'other';

function confidenceBadgeClass(score: number, isAmbiguous: boolean): string {
  if (score >= 85 && !isAmbiguous) return 'bg-emerald-600 text-white hover:bg-emerald-600';
  if (score >= 60) return 'border-amber-400 bg-amber-50 text-amber-800 hover:bg-amber-50';
  return 'bg-muted text-muted-foreground hover:bg-muted';
}

const candidateKey = (c: StatementDateAmountCandidate) => `${c.paymentId}|${c.statementTxIndex}`;
const isHigh = (c: StatementDateAmountCandidate) => (c.confidenceScore ?? 0) >= 85 && !c.isAmbiguous;

export function VerifyStatementResults({
  result,
  onResetResult,
  onConfirmMatches,
  onVerifyMismatchPayments,
  isMutating,
}: {
  result: VerifyPdfResponse;
  onResetResult: () => void;
  onConfirmMatches: (candidates: StatementDateAmountCandidate[]) => Promise<string[] | null>;
  onVerifyMismatchPayments: (paymentIds: string[], status: PaymentStatus) => Promise<void>;
  isMutating: boolean;
}) {
  // Selection is per pair (payment + statement line). One statement line pays one
  // payment, and one payment takes one line: picking a pair unpicks the others that
  // share its payment or its line (found 2026-12-05: one ₱1,000 line had verified
  // 2-4 customers' payments).
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [confirmedIds, setConfirmedIds] = useState<Set<string>>(new Set());
  const [usedLines, setUsedLines] = useState<Set<number>>(new Set());
  const [resolvedMismatchRefs, setResolvedMismatchRefs] = useState<Set<string>>(new Set());
  const [confFilter, setConfFilter] = useState<ConfidenceFilter>('all');

  useEffect(() => {
    setSelectedKeys(new Set(result.suggestedMatches.filter(isHigh).map(candidateKey)));
    setConfirmedIds(new Set());
    setUsedLines(new Set());
    setResolvedMismatchRefs(new Set());
    setConfFilter('all');
  }, [result]);

  const visibleCandidates = useMemo(
    () =>
      result.suggestedMatches.filter(
        (c) => !confirmedIds.has(c.paymentId) && !usedLines.has(c.statementTxIndex),
      ),
    [result, confirmedIds, usedLines],
  );

  const highCount = useMemo(
    () => visibleCandidates.filter((c) => (c.confidenceScore ?? 0) >= 85 && !c.isAmbiguous).length,
    [visibleCandidates],
  );

  const filteredCandidates = useMemo(() => {
    if (confFilter === 'high') {
      return visibleCandidates.filter((c) => (c.confidenceScore ?? 0) >= 85 && !c.isAmbiguous);
    }
    if (confFilter === 'other') {
      return visibleCandidates.filter((c) => (c.confidenceScore ?? 0) < 85 || c.isAmbiguous);
    }
    return visibleCandidates;
  }, [visibleCandidates, confFilter]);

  const visibleMismatches = useMemo(
    () => result.amountMismatches.filter((m) => !resolvedMismatchRefs.has(m.refNo)),
    [result, resolvedMismatchRefs],
  );

  const toggleCandidate = (c: StatementDateAmountCandidate) => {
    const key = candidateKey(c);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
        return next;
      }
      for (const other of visibleCandidates) {
        if (other.paymentId === c.paymentId || other.statementTxIndex === c.statementTxIndex) {
          next.delete(candidateKey(other));
        }
      }
      next.add(key);
      return next;
    });
  };

  const selectAllHigh = () => {
    setSelectedKeys(new Set(visibleCandidates.filter(isHigh).map(candidateKey)));
  };

  const handleConfirmSelected = async () => {
    const chosen = visibleCandidates.filter((c) => selectedKeys.has(candidateKey(c)));
    if (chosen.length === 0) return;
    const updatedIds = await onConfirmMatches(chosen);
    if (updatedIds) {
      const done = new Set(updatedIds);
      setConfirmedIds((prev) => new Set([...prev, ...done]));
      setUsedLines((prev) => {
        const next = new Set(prev);
        for (const c of chosen) if (done.has(c.paymentId)) next.add(c.statementTxIndex);
        return next;
      });
      setSelectedKeys(new Set());
    }
  };

  const selectedCount = visibleCandidates.filter((c) => selectedKeys.has(candidateKey(c))).length;

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3">
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/40 p-3 text-sm">
        <div className="flex items-center gap-2">
          <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
          <div>
            <p className="font-semibold">
              Auto-verified {result.verifiedCount} payment{result.verifiedCount === 1 ? '' : 's'} by Reference No.
            </p>
            <p className="text-xs text-muted-foreground">
              Scanned {result.statementRowCount} statement rows
              {result.statementDateRange.min && result.statementDateRange.max
                ? ` (${result.statementDateRange.min} to ${result.statementDateRange.max})`
                : ''}
              .
            </p>
          </div>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onResetResult}>
          Upload Another PDF
        </Button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto pr-2 space-y-5">
        {visibleCandidates.length > 0 && (
          <div className="space-y-2.5">
            <div className="sticky top-0 z-10 bg-background/95 backdrop-blur py-1.5 border-b space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-semibold">
                    Possible Bank / Remittance Matches ({visibleCandidates.length})
                  </h4>
                  <p className="text-xs text-muted-foreground">
                    Matched by amount (±₱1) and date (±2 days). High-confidence (≥85%) matches are pre-selected.
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  disabled={isMutating || selectedCount === 0}
                  onClick={handleConfirmSelected}
                >
                  Verify Selected ({selectedCount})
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={confFilter === 'all' ? 'default' : 'outline'}
                  className="h-6 text-[11px] px-2"
                  onClick={() => setConfFilter('all')}
                >
                  All ({visibleCandidates.length})
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={confFilter === 'high' ? 'default' : 'outline'}
                  className="h-6 text-[11px] px-2"
                  onClick={() => setConfFilter('high')}
                >
                  High ≥85% ({highCount})
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={confFilter === 'other' ? 'default' : 'outline'}
                  className="h-6 text-[11px] px-2"
                  onClick={() => setConfFilter('other')}
                >
                  Medium / Low ({visibleCandidates.length - highCount})
                </Button>
                <span className="mx-1 text-muted-foreground text-xs">|</span>
                <Button type="button" variant="link" size="sm" className="h-6 p-0 text-xs" onClick={selectAllHigh}>
                  Select all high
                </Button>
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="h-6 p-0 text-xs text-muted-foreground"
                  onClick={() => setSelectedKeys(new Set())}
                >
                  Clear
                </Button>
              </div>
            </div>

            <div className="space-y-2">
              {filteredCandidates.map((c) => {
                const checked = selectedKeys.has(candidateKey(c));
                const payD = new Date(c.paymentDate);
                const score = c.confidenceScore ?? (c.confidence === 'high' ? 90 : 60);
                return (
                  <div
                    key={candidateKey(c)}
                    className="flex items-start gap-3 rounded-md border p-2.5 text-xs"
                  >
                    <Checkbox
                      checked={checked}
                      onCheckedChange={() => toggleCandidate(c)}
                      className="mt-0.5"
                    />
                    <div className="flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {c.orderId && (
                          <Link
                            href={`/dashboard/orders/${c.orderId}`}
                            className="font-semibold text-primary hover:underline"
                          >
                            #{c.orderShortId}
                          </Link>
                        )}
                        <span className="font-medium">{c.customerName}</span>
                        <Badge variant="outline" className="text-[10px]">
                          {c.paymentMethod}
                        </Badge>
                        <span className="font-semibold">{peso(c.amount)}</span>
                        <span className="text-muted-foreground">
                          {c.receiptDate
                            ? `(Receipt: ${c.receiptDate}${c.receiptTime ? ` ${formatTime12(c.receiptTime)}` : ''})`
                            : `(Logged: ${isValid(payD) ? format(payD, 'MMM d, yyyy') : c.paymentDate})`}
                        </span>
                        {c.channelLabel && (
                          <Badge className="text-[10px] bg-blue-600 hover:bg-blue-600">
                            {c.channelLabel}
                          </Badge>
                        )}
                        <Badge
                          variant="outline"
                          className={`text-[10px] font-semibold ${confidenceBadgeClass(score, c.isAmbiguous)}`}
                        >
                          {score}%{c.isAmbiguous ? ' · Ambiguous' : ' match'}
                        </Badge>
                        {c.matchReason && (
                          <span className="text-[11px] text-muted-foreground">{c.matchReason}</span>
                        )}
                      </div>
                      <p className="text-muted-foreground break-words">
                        Statement: <strong>{c.statementDate}{c.statementTime ? ` ${formatTime12(c.statementTime)}` : ''}</strong> •{' '}
                        <strong>{peso(c.statementAmount)}</strong>
                        {c.statementRef ? ` • Ref ${c.statementRef}` : ''} • {c.statementDesc}
                      </p>
                    </div>
                    {c.proofUrl && (
                      <a
                        href={c.proofUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded border px-2 py-1 text-xs hover:bg-muted shrink-0"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Proof
                      </a>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {visibleMismatches.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center gap-1.5">
              <AlertTriangle className="h-4 w-4 text-amber-600" />
              <h4 className="text-sm font-semibold">
                Ref Found on Statement, Amount Differs ({visibleMismatches.length})
              </h4>
            </div>
            <p className="text-xs text-muted-foreground">
              These reference numbers appeared on the statement, but the recorded amount differs by more than ₱5 (e.g. penalty, shipping fee, or split payment).
            </p>
            <div className="space-y-2">
              {visibleMismatches.map((m) => (
                <div key={m.refNo} className="rounded-md border border-amber-200 bg-amber-50/40 p-2.5 text-xs space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-mono font-semibold">Ref {m.refNo}</span>
                      {m.statementDate && <span className="text-muted-foreground"> ({m.statementDate})</span>}
                      <span className="ml-2">
                        Statement: <strong>{peso(m.statementAmount)}</strong> vs Recorded:{' '}
                        <strong className="text-destructive">{peso(m.recordedSum)}</strong>
                      </span>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs"
                      disabled={isMutating}
                      onClick={async () => {
                        if (!window.confirm(`Mark ${m.payments.length} payment(s) for Ref ${m.refNo} as Verified anyway?`)) return;
                        await onVerifyMismatchPayments(
                          m.payments.map((p) => p.id),
                          'Verified',
                        );
                        setResolvedMismatchRefs((prev) => new Set(prev).add(m.refNo));
                      }}
                    >
                      Mark Verified
                    </Button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {m.payments.map((p) => (
                      <span key={p.id} className="inline-flex items-center gap-1 rounded bg-background px-2 py-0.5 border">
                        {p.orderId ? (
                          <Link href={`/dashboard/orders/${p.orderId}`} className="font-semibold text-primary hover:underline">
                            #{p.orderShortId}
                          </Link>
                        ) : `#${p.orderShortId}`}
                        <span>{p.customerName}</span>
                        <strong>{peso(p.amount)}</strong>
                        {p.proofUrl && (
                          <a href={p.proofUrl} target="_blank" rel="noreferrer" className="text-primary underline ml-1">
                            proof
                          </a>
                        )}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {visibleCandidates.length === 0 && visibleMismatches.length === 0 && (
          <p className="text-xs text-muted-foreground">
            No remaining date/amount bank candidates or reference mismatches to review from this PDF.
          </p>
        )}
      </div>
    </div>
  );
}
