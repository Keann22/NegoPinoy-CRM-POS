'use client';

import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2 } from 'lucide-react';
import type { Order } from '@/app/dashboard/orders/page';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Textarea } from '@/components/ui/textarea';
import { useCustomerCredit } from '@/hooks/useCustomerCredit';
import { useGcashTransfer } from '@/hooks/useGcashTransfer';
import { useLogPaymentCopilot } from '@/hooks/useLogPaymentCopilot';
import {
  paymentSchema,
  submitStandardPayment,
  submitStoreCreditPayment,
  submitTransferPayment,
  type PaymentFormValues,
} from '@/hooks/useLogPaymentSubmission';
import { useToast } from '@/hooks/use-toast';
import { useUserProfile } from '@/hooks/useUserProfile';
import { useSupabase } from '@/lib/supabase/hooks';
import { cn } from '@/lib/utils';
import { useReceiptPreviewOcr } from '@/hooks/useReceiptPreviewOcr';
import { detectReceiptAmountMismatch } from '@/lib/payments/payment-fee-rules';
import { CopilotPaymentStrip } from './payments/copilot-payment-strip';
import { PaymentBasicFields } from './payments/payment-basic-fields';
import { PaymentExcessAndFeeSection } from './payments/PaymentExcessAndFeeSection';
import { PaymentPrecheckAlert } from './payments/payment-precheck-alert';
import { CopilotScreenshotPreview, PaymentProofField } from './payments/payment-proof-field';
import { PaymentSplitAndCashSection } from './payments/payment-split-and-cash-section';
import { ReceiptMismatchNotice } from './payments/ReceiptMismatchNotice';
import { SpxRemittanceWarning } from './payments/SpxRemittanceWarning';

interface LogPaymentDialogProps {
  order: Order;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess?: () => void;
  copilotActionId?: string | null;
}

const SPLIT_METHODS = ['GCash', 'Maya', 'Bank Transfer'];
const BASE_PAYMENT_METHODS = ['GCash', 'Maya', 'Bank Transfer', 'Cash', 'Shopee Platform Payouts', 'COD Payed', 'Credit Card', 'Other'];

export function LogPaymentDialog(props: LogPaymentDialogProps) {
  const { order, open, onOpenChange, copilotActionId } = props;
  const supabase = useSupabase();
  const { userProfile } = useUserProfile();
  const { toast } = useToast();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [splitMode, setSplitMode] = useState(false);
  const [presetShares, setPresetShares] = useState<Array<{ orderId: string; amount: number }> | null>(null);
  const [mismatchConfirmed, setMismatchConfirmed] = useState(false);
  const [mismatchReason, setMismatchReason] = useState('');

  const isManagement = Boolean(userProfile?.roles.some((r) => ['Owner', 'Admin'].includes(r)));
  const isCashierOrMgmt = Boolean(userProfile?.roles.some((r) => ['Cashier', 'Owner', 'Admin'].includes(r)));
  const isCashierOnly = Boolean(userProfile?.roles.includes('Cashier'));
  const { info: creditInfo } = useCustomerCredit(order?.id, open);

  const form = useForm<PaymentFormValues>({
    resolver: zodResolver(paymentSchema),
    defaultValues: {
      paymentDate: new Date(),
      amount: order.balanceDue > 0 ? order.balanceDue : 0,
      paymentMethod: 'GCash',
      referenceNumber: '',
      notes: '',
      proofOfPayment: [],
      existingProofUrl: null,
      isTip: false,
      excessDisposition: 'store_credit',
      partialFeeEnabled: false,
      partialFeeType: 'late_penalty',
      partialFeeAmount: 0,
      cashAlreadyInBox: isCashierOnly,
    },
  });

  const selectedMethod = form.watch('paymentMethod');
  const watchAmount = Number(form.watch('amount') || 0);
  const existingProofUrl = form.watch('existingProofUrl') ?? null;
  const proofFiles = form.watch('proofOfPayment') as File[] | undefined;
  const proofFile = Array.isArray(proofFiles) && proofFiles[0] instanceof File ? proofFiles[0] : null;
  const watchRef = form.watch('referenceNumber') || '';
  const isStoreCredit = selectedMethod === 'Store Credit';

  const customerCredit = creditInfo?.storeCredit || 0;
  const availableMethods = useMemo(
    () => (customerCredit > 0.009 ? ['Store Credit', ...BASE_PAYMENT_METHODS] : BASE_PAYMENT_METHODS),
    [customerCredit]
  );
  const maxStoreCreditUsable = useMemo(
    () => Math.min(customerCredit, Math.max(0, order.balanceDue || 0)),
    [customerCredit, order.balanceDue]
  );

  const [precheckIncludeIds, setPrecheckIncludeIds] = useState<string[]>([]);
  const isSplit = !isStoreCredit && splitMode && SPLIT_METHODS.includes(selectedMethod);
  const transferIncludeIds = useMemo(() => {
    const ids = new Set<string>(precheckIncludeIds);
    for (const s of presetShares || []) if (s.orderId) ids.add(s.orderId);
    return Array.from(ids);
  }, [precheckIncludeIds, presetShares]);
  const transfer = useGcashTransfer(order.id, open && isSplit, presetShares, transferIncludeIds);
  const extraAmount = isSplit ? watchAmount - transfer.sharesTotal : watchAmount - (order.balanceDue || 0);

  const copilot = useLogPaymentCopilot({
    order,
    supabase,
    open,
    copilotActionId,
    form,
    isSplit,
    transfer,
    setSplitMode,
    setPresetShares,
    onSuccess: props.onSuccess,
    onOpenChange,
    setIsSubmitting,
  });

  const receiptOcr = useReceiptPreviewOcr({
    open,
    selectedMethod,
    proofFile,
    existingProofUrl,
    copilotCard: copilot.activeCard,
    currentRef: watchRef,
    onAutoFillRef: (ref) => form.setValue('referenceNumber', ref),
  });
  const mismatch = useMemo(
    () => detectReceiptAmountMismatch(watchAmount, receiptOcr.result?.ocrAmount),
    [watchAmount, receiptOcr.result?.ocrAmount],
  );

  useEffect(() => {
    setMismatchConfirmed(false);
    setMismatchReason('');
  }, [watchAmount, receiptOcr.result?.ocrAmount]);

  useEffect(() => {
    if (copilot.precheck?.status === 'whole_amount_on_one_order') {
      setPrecheckIncludeIds([copilot.precheck.existingOrderId]);
    } else if (!copilot.precheck) {
      setPrecheckIncludeIds([]);
    }
  }, [copilot.precheck]);

  useEffect(() => {
    if (!order || !open) return;
    form.reset({
      paymentDate: new Date(),
      amount: order.balanceDue > 0 ? order.balanceDue : 0,
      paymentMethod: 'GCash',
      referenceNumber: '',
      notes: '',
      proofOfPayment: [],
      existingProofUrl: null,
      isTip: false,
      excessDisposition: 'store_credit',
      partialFeeEnabled: false,
      partialFeeType: 'late_penalty',
      partialFeeAmount: 0,
      cashAlreadyInBox: isCashierOnly,
    });
    setSplitMode(false);
    setPresetShares(null);
    setMismatchConfirmed(false);
    setMismatchReason('');
  }, [order, open, form, isCashierOnly]);

  const handleMethodChange = (value: string) => {
    form.setValue('paymentMethod', value as PaymentFormValues['paymentMethod']);
    if (value === 'Store Credit') {
      setSplitMode(false);
      form.setValue('amount', maxStoreCreditUsable);
    }
  };

  async function onSubmit(values: PaymentFormValues) {
    if (isStoreCredit) {
      if (values.amount > maxStoreCreditUsable + 0.009) {
        toast({
          variant: 'destructive',
          title: 'Amount too high',
          description: `Cannot exceed available store credit or balance due (max ₱${maxStoreCreditUsable.toFixed(2)}).`,
        });
        return;
      }
      setIsSubmitting(true);
      try {
        const { creditLeft } = await submitStoreCreditPayment(order.id, values.amount, values.notes);
        toast({ title: 'Store Credit Applied', description: `₱${values.amount.toFixed(2)} paid with store credit. ₱${creditLeft.toFixed(2)} credit left.` });
        props.onSuccess?.();
        onOpenChange(false);
      } catch (error: unknown) {
        toast({ variant: 'destructive', title: 'Save Failed', description: error instanceof Error ? error.message : 'Could not apply store credit.' });
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    if (isSplit) {
      if (transfer.shares.length < 2) {
        toast({ variant: 'destructive', title: 'Tick at least one other order', description: 'Or untick "This GCash also paid other orders".' });
        return;
      }
      if (transfer.sharesTotal > values.amount + 0.01) {
        toast({ variant: 'destructive', title: 'Orders add up to more than the GCash', description: "Lower an order's amount." });
        return;
      }
    } else if (extraAmount <= 0.009 && values.partialFeeEnabled) {
      if (!(values.partialFeeAmount > 0) || values.partialFeeAmount >= values.amount) {
        toast({ variant: 'destructive', title: 'Check the SF / Penalty amount', description: 'Fee amount must be greater than ₱0 and less than the payment.' });
        return;
      }
    }

    if (mismatch.status !== 'none') {
      if (!mismatchConfirmed || !mismatchReason.trim()) {
        toast({
          variant: 'destructive',
          title: 'Entered amount does not match screenshot',
          description: `Receipt shows ₱${mismatch.screenshotAmount.toFixed(2)}. Use the quick-fix buttons or tick the confirmation checkbox with a reason.`,
        });
        return;
      }
      values.notes = `${(values.notes || '').trim()} [Amount diff confirmed: receipt ₱${mismatch.screenshotAmount.toFixed(2)}, entered ₱${mismatch.enteredAmount.toFixed(2)} — ${mismatchReason.trim()}]`.trim();
    }

    const precheckRes = await copilot.runPrecheck(values, isManagement);
    if (!precheckRes.ok) return;
    if (precheckRes.notes !== undefined) values.notes = precheckRes.notes;

    setIsSubmitting(true);
    try {
      if (!supabase) return;
      if (isSplit) {
        const result = await submitTransferPayment(supabase, transfer, values, receiptOcr.result);
        await copilot.reportCopilotFormSave(values, { paymentIds: result.paymentIds, transferId: result.transferId });
        toast({ title: `Payment logged on ${result.transferCount} orders`, description: result.message });
        props.onSuccess?.();
        onOpenChange(false);
        return;
      }

      const { overpayment, paymentId } = await submitStandardPayment(supabase, order, values, receiptOcr.result);
      await copilot.reportCopilotFormSave(values, { paymentIds: paymentId ? [paymentId] : [] });
      toast(
        overpayment > 0
          ? { title: 'Overpayment Detected', description: `₱${overpayment.toFixed(2)} has been added to the customer's store credit balance.` }
          : { title: 'Payment Logged Successfully', description: `₱${values.amount.toFixed(2)} has been logged.` }
      );
      props.onSuccess?.();
      onOpenChange(false);
    } catch (error: unknown) {
      toast({ variant: 'destructive', title: 'Payment Save Failed', description: error instanceof Error ? error.message : 'Could not save the payment.' });
    } finally {
      setIsSubmitting(false);
    }
  }

  const previewPhotoUrl = copilot.activeCard?.attachmentUrl || existingProofUrl;

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!isSubmitting) onOpenChange(o); }}>
      <DialogContent className={cn('max-h-[90vh] overflow-y-auto', previewPhotoUrl ? 'sm:max-w-[780px]' : isSplit ? 'sm:max-w-[560px]' : 'sm:max-w-[440px]')}>
        <DialogHeader>
          <DialogTitle>Log Payment for Order #{order.id.substring(0, 7).toUpperCase()}</DialogTitle>
          <DialogDescription>Balance due: ₱{order.balanceDue.toFixed(2)}</DialogDescription>
        </DialogHeader>

        <CopilotPaymentStrip
          activeCard={copilot.activeCard}
          suggestedCard={copilot.suggestedCard}
          onAcceptSuggestion={copilot.applyCardToForm}
          onDismissSuggestion={() => copilot.setSuggestedCard(null)}
          onUnlinkActive={() => { copilot.setActiveCard(null); form.setValue('existingProofUrl', null); }}
        />

        {copilot.precheck && (
          <PaymentPrecheckAlert
            outcome={copilot.precheck}
            hasCopilotCard={Boolean(copilot.activeCard)}
            appendAmount={
              copilot.precheck.status === 'partly_logged'
                ? Math.min(watchAmount > 0 ? watchAmount : copilot.precheck.remainingAmount, copilot.precheck.remainingAmount)
                : undefined
            }
            isManagement={isManagement}
            busy={isSubmitting}
            overrideChecked={copilot.overrideChecked}
            overrideReason={copilot.overrideReason}
            onOverrideCheckedChange={copilot.setOverrideChecked}
            onOverrideReasonChange={copilot.setOverrideReason}
            onAppendShare={() => void copilot.handleAppendShare()}
            onCloseCard={() => void copilot.handleCloseAlreadyLoggedCard()}
            onSplitExisting={() => void copilot.handleSplitExisting()}
            onDismiss={() => copilot.setPrecheck(null)}
          />
        )}

        <div className={cn('grid gap-4', previewPhotoUrl ? 'md:grid-cols-[260px_1fr]' : 'grid-cols-1')}>
          {previewPhotoUrl && <CopilotScreenshotPreview url={previewPhotoUrl} />}

          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
              <PaymentBasicFields
                form={form}
                availableMethods={availableMethods}
                selectedMethod={selectedMethod}
                isStoreCredit={isStoreCredit}
                isSplit={isSplit}
                customerCredit={customerCredit}
                hasPendingCreditPayment={Boolean(creditInfo?.hasPendingPayment)}
                maxStoreCreditUsable={maxStoreCreditUsable}
                onMethodChange={handleMethodChange}
              />

              {!isStoreCredit && (
                <ReceiptMismatchNotice
                  isScanning={receiptOcr.isScanning}
                  ocrResult={receiptOcr.result}
                  mismatch={mismatch}
                  autoFilledRef={receiptOcr.autoFilledRef}
                  canSplit={SPLIT_METHODS.includes(selectedMethod)}
                  isSplit={isSplit}
                  mismatchConfirmed={mismatchConfirmed}
                  mismatchReason={mismatchReason}
                  onConfirmChange={setMismatchConfirmed}
                  onReasonChange={setMismatchReason}
                  onUseScreenshotAmount={(amt) => form.setValue('amount', amt)}
                  onSplitOrders={(amt) => {
                    form.setValue('amount', amt);
                    setSplitMode(true);
                  }}
                  onMarkDiffAsFee={(amt, diff) => {
                    form.setValue('amount', amt);
                    if (amt - Math.max(0, order.balanceDue || 0) > 0.009) {
                      form.setValue('excessDisposition', 'shipping_fee');
                    } else {
                      form.setValue('partialFeeEnabled', true);
                      form.setValue('partialFeeType', 'late_penalty');
                      form.setValue('partialFeeAmount', diff);
                    }
                  }}
                />
              )}

              {isStoreCredit ? (
                <div className="text-xs text-muted-foreground bg-muted/40 p-2 rounded border">
                  <span>Balance after: <b>₱{Math.max(0, (order.balanceDue || 0) - watchAmount).toFixed(2)}</b></span>
                  <span className="mx-2">·</span>
                  <span>Credit left: <b>₱{Math.max(0, customerCredit - watchAmount).toFixed(2)}</b></span>
                </div>
              ) : (
                <>
                  <SpxRemittanceWarning orderId={order.id} creditInfo={creditInfo} extraAmount={extraAmount} isStoreCredit={isStoreCredit} />
                  <PaymentExcessAndFeeSection
                    form={form}
                    extraAmount={extraAmount}
                    isSplit={isSplit}
                    watchAmount={watchAmount}
                  />
                </>
              )}

              <PaymentSplitAndCashSection
                form={form}
                selectedMethod={selectedMethod}
                isStoreCredit={isStoreCredit}
                splitMode={splitMode}
                onSplitModeChange={setSplitMode}
                isSplit={isSplit}
                transfer={transfer}
                mainOrderId={order.id}
                watchAmount={watchAmount}
                isCashierOrMgmt={isCashierOrMgmt}
              />

              {!isStoreCredit && (
                <PaymentProofField
                  control={form.control}
                  selectedMethod={selectedMethod}
                  copilotPhotoUrl={copilot.activeCard?.attachmentUrl ?? null}
                  existingProofUrl={existingProofUrl}
                  onUseCopilotPhoto={() => {
                    form.setValue('existingProofUrl', copilot.activeCard?.attachmentUrl ?? null);
                    form.setValue('proofOfPayment', []);
                    form.clearErrors('proofOfPayment');
                  }}
                  onClearCopilotPhoto={() => form.setValue('existingProofUrl', null)}
                />
              )}

              <FormField
                control={form.control}
                name="notes"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Notes</FormLabel>
                    <FormControl><Textarea placeholder="Add any notes here..." {...field} /></FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <DialogFooter className="pt-2">
                <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>Cancel</Button>
                <Button type="submit" disabled={isSubmitting}>
                  {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  {isStoreCredit ? 'Apply Store Credit' : 'Save Payment'}
                </Button>
              </DialogFooter>
            </form>
          </Form>
        </div>
      </DialogContent>
    </Dialog>
  );
}
