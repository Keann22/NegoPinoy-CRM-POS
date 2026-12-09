'use client';

import Link from 'next/link';
import { AlertTriangle } from 'lucide-react';
import type { CustomerCreditInfo } from '@/types/store-credit.types';

interface SpxRemittanceWarningProps {
  orderId: string;
  creditInfo: CustomerCreditInfo | null;
  extraAmount: number;
  isStoreCredit: boolean;
}

export function SpxRemittanceWarning({
  orderId,
  creditInfo,
  extraAmount,
  isStoreCredit,
}: SpxRemittanceWarningProps) {
  if (isStoreCredit) return null;

  const spxTotal = Number(creditInfo?.spxRemittanceTotal || 0);
  if (spxTotal <= 0.009) return null;

  const isInstallmentOrLayaway =
    creditInfo?.orderPaymentMethod === 'Installment' ||
    creditInfo?.orderPaymentMethod === 'Lay-away';

  if (extraAmount <= 0.009 && !isInstallmentOrLayaway) {
    return null;
  }

  return (
    <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 space-y-1.5 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-200">
      <div className="font-semibold flex items-center gap-1.5">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
        <span>SPX COD Remittance (₱{spxTotal.toFixed(2)}) is already logged on this order</span>
      </div>
      <p className="text-[11px] text-amber-900/85 dark:text-amber-200/85">
        {extraAmount > 0.009
          ? `Logging this payment will create ₱${extraAmount.toFixed(2)} store credit. Check if SPX only collected the shipping fee before saving.`
          : "Check the order's payments first to make sure SPX didn't deduct the shipping fee from the item balance."}
      </p>
      <Link
        href={`/dashboard/orders/${orderId}`}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-block font-semibold underline underline-offset-2 hover:opacity-80"
      >
        Inspect order payments →
      </Link>
    </div>
  );
}
