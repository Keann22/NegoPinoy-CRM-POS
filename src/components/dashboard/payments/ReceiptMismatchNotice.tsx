'use client';

import { AlertTriangle, CheckCircle2, Loader2, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { ReceiptAmountMismatch, ReceiptPreviewOcrResult } from '@/types/payment-fee.types';

const peso = (n: number) => `₱${n.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

interface ReceiptMismatchNoticeProps {
  isScanning: boolean;
  ocrResult: ReceiptPreviewOcrResult | null;
  mismatch: ReceiptAmountMismatch;
  autoFilledRef: boolean;
  canSplit: boolean;
  isSplit: boolean;
  mismatchConfirmed: boolean;
  mismatchReason: string;
  onConfirmChange: (checked: boolean) => void;
  onReasonChange: (reason: string) => void;
  onUseScreenshotAmount: (amount: number) => void;
  onSplitOrders: (amount: number) => void;
  onMarkDiffAsFee: (screenshotAmount: number, diff: number) => void;
}

export function ReceiptMismatchNotice({
  isScanning,
  ocrResult,
  mismatch,
  autoFilledRef,
  canSplit,
  isSplit,
  mismatchConfirmed,
  mismatchReason,
  onConfirmChange,
  onReasonChange,
  onUseScreenshotAmount,
  onSplitOrders,
  onMarkDiffAsFee,
}: ReceiptMismatchNoticeProps) {
  return (
    <div className="space-y-2">
      {isScanning && (
        <div className="flex items-center gap-2 rounded-md border bg-muted/40 px-2.5 py-1.5 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
          <span>Reading receipt screenshot…</span>
        </div>
      )}

      {autoFilledRef && !isScanning && (
        <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
          ✓ Reference # auto-filled from screenshot
        </p>
      )}

      {ocrResult?.receiverCheckStatus === 'wrong_account' && (
        <div className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 p-2.5 text-xs text-red-800 dark:border-red-500/40 dark:bg-red-950/30 dark:text-red-300">
          <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Screenshot may be sent to a different account</p>
            {ocrResult.receiverDetectedValue && (
              <p className="text-[11px] opacity-90">Detected receiver: {ocrResult.receiverDetectedValue}</p>
            )}
          </div>
        </div>
      )}

      {!isScanning && ocrResult?.ocrAmount != null && mismatch.status === 'none' && (
        <div className="inline-flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50/70 px-2.5 py-1 text-[11px] font-medium text-emerald-800 dark:border-emerald-700/40 dark:bg-emerald-950/30 dark:text-emerald-300">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          <span>Matches receipt ({peso(ocrResult.ocrAmount)})</span>
        </div>
      )}

      {!isScanning && mismatch.status !== 'none' && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 space-y-2.5 dark:border-amber-500/40 dark:bg-amber-950/30 dark:text-amber-200">
          <div className="flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-semibold">
                {mismatch.status === 'entered_less'
                  ? `Receipt shows ${peso(mismatch.screenshotAmount)}, but you entered ${peso(mismatch.enteredAmount)} (${peso(mismatch.diff)} short)`
                  : `Receipt shows ${peso(mismatch.screenshotAmount)}, less than ${peso(mismatch.enteredAmount)} entered`}
              </p>
              <p className="text-[11px] opacity-85">
                Always enter the full amount on the screenshot so GCash verification matches.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="h-7 text-xs bg-white hover:bg-amber-100 text-amber-950 border border-amber-300"
              onClick={() => onUseScreenshotAmount(mismatch.screenshotAmount)}
            >
              {mismatch.status === 'entered_less'
                ? `Use ${peso(mismatch.screenshotAmount)}`
                : `Fix to ${peso(mismatch.screenshotAmount)}`}
            </Button>

            {mismatch.status === 'entered_less' && canSplit && !isSplit && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="h-7 text-xs bg-white hover:bg-amber-100 text-amber-950 border border-amber-300"
                onClick={() => onSplitOrders(mismatch.screenshotAmount)}
              >
                Split across orders ({peso(mismatch.screenshotAmount)})
              </Button>
            )}

            {mismatch.status === 'entered_less' && !isSplit && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="h-7 text-xs bg-white hover:bg-amber-100 text-amber-950 border border-amber-300"
                onClick={() => onMarkDiffAsFee(mismatch.screenshotAmount, mismatch.diff)}
              >
                {peso(mismatch.diff)} is SF / Penalty
              </Button>
            )}
          </div>

          <div className="space-y-1.5 border-t border-amber-300/70 pt-2">
            <label className="flex items-start gap-2 cursor-pointer text-[11px] font-medium">
              <input
                type="checkbox"
                className="mt-0.5 h-3.5 w-3.5 rounded accent-amber-600"
                checked={mismatchConfirmed}
                onChange={(e) => onConfirmChange(e.target.checked)}
              />
              <span>
                Screenshot really is {peso(mismatch.enteredAmount)} (OCR misread) or intentional partial — save anyway
              </span>
            </label>
            {mismatchConfirmed && (
              <Input
                value={mismatchReason}
                onChange={(e) => onReasonChange(e.target.value)}
                placeholder="Short reason (e.g. OCR misread blurry digit)"
                className="h-7 text-xs bg-background"
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
