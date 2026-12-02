import Link from 'next/link';
import { AlertTriangle } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { suggestedItemCod } from '@/lib/services/shipping/courier-cod';
import type { Order } from '@/types';

export function hasUnpaidCodShortfall(order: Order, plannedCod: number) {
  const expectedCod = suggestedItemCod(order);
  const shortfall = Math.round((expectedCod - Math.max(0, plannedCod)) * 100) / 100;
  return {
    expectedCod,
    shortfall,
    blocked: shortfall > 0.99,
  };
}

interface VerifyShippingCodGuardProps {
  order: Order;
  plannedCod: number;
  customerStoreCredit: number;
  isManagement: boolean;
  overrideChecked: boolean;
  onOverrideChange: (checked: boolean) => void;
  overrideReason: string;
  onOverrideReasonChange: (reason: string) => void;
}

export function VerifyShippingCodGuard({
  order,
  plannedCod,
  customerStoreCredit,
  isManagement,
  overrideChecked,
  onOverrideChange,
  overrideReason,
  onOverrideReasonChange,
}: VerifyShippingCodGuardProps) {
  const { expectedCod, shortfall, blocked } = hasUnpaidCodShortfall(order, plannedCod);
  if (!blocked) return null;

  return (
    <div className="col-span-2 rounded-md border border-red-300 bg-red-50 p-3 text-xs text-red-900 space-y-2 dark:border-red-500/40 dark:bg-red-500/10 dark:text-red-200">
      <div className="flex items-start gap-2 font-semibold">
        <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
        <span>
          Unpaid balance guard: Customer still owes ₱{expectedCod.toFixed(2)}, but planned courier COD is ₱
          {plannedCod.toFixed(2)} (short by ₱{shortfall.toFixed(2)}).
        </span>
      </div>
      <p>
        Log the GCash/Bank payment or apply Store Credit on the order before shipping as SF-only or reduced COD.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Link
          href={`/dashboard/orders/${order.id}`}
          target="_blank"
          rel="noreferrer"
          className="font-semibold underline text-red-800 dark:text-red-300"
        >
          Open Order #{order.id.substring(0, 7).toUpperCase()} to Log Payment / Credit
        </Link>
        {customerStoreCredit > 0.99 && (
          <span className="rounded bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200">
            Customer has ₱{customerStoreCredit.toFixed(2)} store credit available
          </span>
        )}
      </div>

      {isManagement ? (
        <div className="mt-2 space-y-2 border-t border-red-200 pt-2 dark:border-red-500/30">
          <div className="flex items-center space-x-2">
            <Checkbox
              id="codShortfallOverride"
              checked={overrideChecked}
              onCheckedChange={(checked) => onOverrideChange(checked === true)}
            />
            <Label htmlFor="codShortfallOverride" className="cursor-pointer text-xs font-semibold">
              Owner/Admin override: proceed with reduced COD
            </Label>
          </div>
          {overrideChecked && (
            <Input
              value={overrideReason}
              onChange={(e) => onOverrideReasonChange(e.target.value)}
              placeholder="Required reason (e.g. Verified GCash ref #1234, defect discount approved)"
              className="h-8 bg-white text-xs dark:bg-background"
            />
          )}
        </div>
      ) : (
        <p className="font-medium text-red-800 dark:text-red-300">
          Only an Owner or Admin can override this guard.
        </p>
      )}
    </div>
  );
}
