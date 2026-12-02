import { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { DispatchGateResult } from '@/lib/services/shipping/dispatch-payment-guard';

interface DispatchPaymentGateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orderShortId: string;
  customerName?: string | null;
  targetStatus: 'Shipped' | 'Completed';
  gate: DispatchGateResult | null;
  isManagement: boolean;
  onLogPayment: () => void;
  onProceedConfirmed: (logReason: string) => Promise<void> | void;
}

export function DispatchPaymentGateDialog({
  open,
  onOpenChange,
  orderShortId,
  customerName,
  targetStatus,
  gate,
  isManagement,
  onLogPayment,
  onProceedConfirmed,
}: DispatchPaymentGateDialogProps) {
  const [riderConfirm, setRiderConfirm] = useState(false);
  const [overrideConfirm, setOverrideConfirm] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!gate) return null;

  const canProceed =
    (gate.allowRiderCodConfirm && riderConfirm) ||
    (isManagement && overrideConfirm && overrideReason.trim().length >= 3);

  const handleProceed = async () => {
    if (!canProceed) return;
    setSubmitting(true);
    try {
      const reason = riderConfirm
        ? `Rider/carrier COD/COP confirmed (${gate.channel})`
        : `Owner/Admin override: ${overrideReason.trim()}`;
      await onProceedConfirmed(reason);
      setRiderConfirm(false);
      setOverrideConfirm(false);
      setOverrideReason('');
      onOpenChange(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!submitting) onOpenChange(v); }}>
      <DialogContent className="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-amber-700">
            <AlertTriangle className="h-5 w-5" />
            Payment Required Before {targetStatus}
          </DialogTitle>
          <DialogDescription>
            Order #{orderShortId}{customerName ? ` · ${customerName}` : ''}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 text-sm">
          <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
            {gate.message}
          </p>

          {gate.allowRiderCodConfirm && (
            <div className="flex items-center space-x-2 rounded-md border p-3">
              <Checkbox
                id="riderCodConfirm"
                checked={riderConfirm}
                onCheckedChange={(c) => setRiderConfirm(c === true)}
              />
              <Label htmlFor="riderCodConfirm" className="cursor-pointer text-xs font-medium">
                Confirm rider/carrier will collect ₱{gate.itemBalanceDue.toFixed(2)} COD/COP on delivery
              </Label>
            </div>
          )}

          {isManagement && (
            <div className="space-y-2 rounded-md border p-3">
              <div className="flex items-center space-x-2">
                <Checkbox
                  id="dispatchOverride"
                  checked={overrideConfirm}
                  onCheckedChange={(c) => setOverrideConfirm(c === true)}
                />
                <Label htmlFor="dispatchOverride" className="cursor-pointer text-xs font-semibold">
                  Owner/Admin override: proceed without logging payment now
                </Label>
              </div>
              {overrideConfirm && (
                <Input
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  placeholder="Required reason (min 3 chars)"
                  className="h-8 text-xs"
                />
              )}
            </div>
          )}
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>
            Cancel
          </Button>
          <Button
            onClick={() => {
              onOpenChange(false);
              onLogPayment();
            }}
          >
            Log Payment Now
          </Button>
          {canProceed && (
            <Button variant="secondary" onClick={handleProceed} disabled={submitting}>
              {submitting ? 'Saving...' : 'Proceed'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
