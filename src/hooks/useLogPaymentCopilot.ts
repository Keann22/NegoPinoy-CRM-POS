'use client';

import { useCallback, useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { UseFormReturn } from 'react-hook-form';
import type { Order } from '@/app/dashboard/orders/page';
import { notifyMessengerAiChanged } from '@/hooks/useMessengerAiActions';
import type { PaymentFormValues } from '@/hooks/useLogPaymentSubmission';
import { uploadProof, type GcashTransferState } from '@/hooks/useGcashTransfer';
import { useToast } from '@/hooks/use-toast';
import type { PaymentPrecheckOutcome } from '@/lib/payments/payment-precheck-rules';
import type { MessengerAiAction, PaymentProofPayload } from '@/types';

const SPLIT_METHODS = ['GCash', 'Maya', 'Bank Transfer'];
const round2 = (n: number) => Math.round(n * 100) / 100;

export function useLogPaymentCopilot({
  order,
  supabase,
  open,
  copilotActionId,
  form,
  isSplit,
  transfer,
  setSplitMode,
  setPresetShares,
  onSuccess,
  onOpenChange,
  setIsSubmitting,
}: {
  order: Order;
  supabase: SupabaseClient | null | undefined;
  open: boolean;
  copilotActionId?: string | null;
  form: UseFormReturn<PaymentFormValues>;
  isSplit: boolean;
  transfer: GcashTransferState;
  setSplitMode: (v: boolean) => void;
  setPresetShares: (s: Array<{ orderId: string; amount: number }> | null) => void;
  onSuccess?: () => void;
  onOpenChange: (o: boolean) => void;
  setIsSubmitting: (v: boolean) => void;
}) {
  const { toast } = useToast();
  const [activeCard, setActiveCard] = useState<MessengerAiAction | null>(null);
  const [suggestedCard, setSuggestedCard] = useState<MessengerAiAction | null>(null);
  const [precheck, setPrecheck] = useState<PaymentPrecheckOutcome | null>(null);
  const [precheckedRef, setPrecheckedRef] = useState<string | null>(null);
  const [overrideChecked, setOverrideChecked] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const watchRef = form.watch('referenceNumber') || '';

  useEffect(() => {
    setPrecheck(null);
    setPrecheckedRef(null);
    setOverrideChecked(false);
    setOverrideReason('');
  }, [watchRef]);

  const applyCardToForm = useCallback(
    (card: MessengerAiAction) => {
      if (card.proposedPayload.kind !== 'payment_proof') return;
      const p = card.proposedPayload;
      setActiveCard(card);
      setSuggestedCard(null);
      setPrecheck(null);
      setPrecheckedRef(null);
      setOverrideChecked(false);
      setOverrideReason('');
      const cardDate = card.createdAt ? new Date(card.createdAt) : new Date();
      form.setValue('paymentDate', Number.isNaN(cardDate.getTime()) ? new Date() : cardDate);
      form.setValue('paymentMethod', p.paymentMethod);
      form.setValue('referenceNumber', p.referenceNumber || '');
      form.setValue('notes', p.note || '');
      // 1-click receipt + photo pre-fill: staff can still clear or replace the photo before saving.
      form.setValue(
        'existingProofUrl',
        card.attachmentUrl && /^https?:\/\//i.test(card.attachmentUrl) ? card.attachmentUrl : null
      );
      if (p.shares.length >= 2 && SPLIT_METHODS.includes(p.paymentMethod)) {
        form.setValue('amount', p.totalAmount > 0 ? p.totalAmount : order.balanceDue);
        setPresetShares(p.shares);
        setSplitMode(true);
      } else {
        const shareForThis = p.shares.find((s) => s.orderId === order.id)?.amount;
        form.setValue('amount', shareForThis || p.totalAmount || order.balanceDue);
        setPresetShares(null);
        setSplitMode(false);
      }
    },
    [form, order.balanceDue, order.id, setPresetShares, setSplitMode]
  );

  useEffect(() => {
    if (!order || !open) return;
    setActiveCard(null);
    setSuggestedCard(null);
    setPrecheck(null);
    setPrecheckedRef(null);
    setOverrideChecked(false);
    setOverrideReason('');

    let cancelled = false;
    const qs = new URLSearchParams({ orderId: order.id, persistProof: '1' });
    if (copilotActionId) qs.set('actionId', copilotActionId);
    fetch(`/api/messenger-ai/for-order?${qs.toString()}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { primary?: MessengerAiAction[]; hints?: MessengerAiAction[]; selectedAction?: MessengerAiAction | null } | null) => {
        if (cancelled || !data) return;
        if (copilotActionId && data.selectedAction?.proposedPayload.kind === 'payment_proof') {
          applyCardToForm(data.selectedAction);
          return;
        }
        const candidate = [...(data.primary ?? []), ...(data.hints ?? [])].find((a) => a.actionType === 'payment_proof');
        if (candidate) setSuggestedCard(candidate);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [order, open, copilotActionId, applyCardToForm]);

  const reportCopilotFormSave = async (
    values: PaymentFormValues,
    formResult: { paymentIds?: string[]; transferId?: string | null; summary?: string },
    overrides?: { totalAmount?: number; shares?: Array<{ orderId: string; amount: number }> }
  ) => {
    if (!activeCard) return;
    const method = (['GCash', 'Bank Transfer', 'Cash'].includes(values.paymentMethod)
      ? values.paymentMethod
      : 'Other') as PaymentProofPayload['paymentMethod'];
    const shares = overrides?.shares ?? (isSplit ? transfer.shares : [{ orderId: order.id, amount: Number(values.amount || 0) }]);
    const finalPayload: PaymentProofPayload = {
      kind: 'payment_proof',
      orderId: order.id,
      totalAmount: overrides?.totalAmount ?? Number(values.amount || 0),
      paymentMethod: method,
      referenceNumber: values.referenceNumber?.trim() || null,
      shares,
      note: values.notes || null,
    };
    await fetch('/api/messenger-ai/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actionId: activeCard.id, verdict: 'correct', appliedVia: 'form', finalPayload, formResult }),
    }).catch(() => undefined);
    notifyMessengerAiChanged();
  };

  const runPrecheck = async (values: PaymentFormValues, isManagement: boolean): Promise<{ ok: boolean; notes?: string }> => {
    const ref = values.referenceNumber?.trim() || '';
    if (!ref) return { ok: true };
    const overrideAllowed =
      precheck?.status === 'other_customer' &&
      precheckedRef === ref &&
      isManagement &&
      overrideChecked &&
      overrideReason.trim().length > 0;
    if (overrideAllowed) {
      return { ok: true, notes: `${(values.notes || '').trim()} [Owner override: reused ref — ${overrideReason.trim()}]`.trim() };
    }
    setIsSubmitting(true);
    try {
      const checkRes = await fetch('/api/payments/precheck', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          referenceNumber: ref,
          totalAmount: values.amount,
          shares: isSplit ? transfer.shares : [{ orderId: order.id, amount: values.amount }],
          orderId: order.id,
        }),
      });
      if (!checkRes.ok) {
        const errJson = (await checkRes.json().catch(() => null)) as { error?: string } | null;
        throw new Error(errJson?.error || 'Could not verify payment reference');
      }
      const outcome = (await checkRes.json()) as PaymentPrecheckOutcome;
      if (outcome.status !== 'ok') {
        setPrecheckedRef(ref);
        setPrecheck(outcome);
        return { ok: false };
      }
      return { ok: true };
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Could not verify payment reference — try again',
        description: err instanceof Error ? err.message : String(err),
      });
      return { ok: false };
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAppendShare = async () => {
    if (precheck?.status !== 'partly_logged') return;
    setIsSubmitting(true);
    try {
      const vals = form.getValues();
      const addedAmount = Math.min(vals.amount > 0 ? vals.amount : precheck.remainingAmount, precheck.remainingAmount);
      const hasNewFile = Array.isArray(vals.proofOfPayment) && vals.proofOfPayment.length > 0;
      const proofUrl = hasNewFile && supabase
        ? await uploadProof(supabase, vals.proofOfPayment[0])
        : (vals.existingProofUrl || null);
      const res = await fetch('/api/payments/transfer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'append_share',
          existingPaymentId: precheck.existingPaymentId,
          existingTransferId: precheck.transferId,
          targetOrderId: order.id,
          amount: addedAmount,
          transferAmount: precheck.screenshotTotal,
          paymentDate: vals.paymentDate.toISOString(),
          paymentMethod: vals.paymentMethod,
          referenceNumber: vals.referenceNumber?.trim() || null,
          proofUrl,
          notes: vals.notes,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not add share');
      await reportCopilotFormSave(
        vals,
        { paymentIds: [json.paymentId], transferId: json.transferId },
        {
          totalAmount: precheck.screenshotTotal,
          shares: [
            ...precheck.existingShares.map((s) => ({ orderId: s.orderId, amount: s.amount })),
            { orderId: order.id, amount: addedAmount },
          ],
        }
      );
      toast({ title: 'Remaining share added', description: 'Linked to the existing GCash transfer.' });
      onSuccess?.();
      onOpenChange(false);
    } catch (err: unknown) {
      toast({ variant: 'destructive', title: 'Could not add share', description: err instanceof Error ? err.message : String(err) });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCloseAlreadyLoggedCard = async () => {
    if (!activeCard) return;
    setIsSubmitting(true);
    try {
      const res = await fetch('/api/messenger-ai/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actionId: activeCard.id, handledReason: 'already_logged' }),
      });
      const json = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) throw new Error(json?.error || 'Could not close card');
      notifyMessengerAiChanged();
      toast({ title: 'Card closed as already logged' });
      onSuccess?.();
      onOpenChange(false);
    } catch (err: unknown) {
      toast({
        variant: 'destructive',
        title: 'Could not close card',
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSplitExisting = async () => {
    if (precheck?.status !== 'whole_amount_on_one_order') return;
    if (!isSplit || transfer.shares.length < 2 || !transfer.shares.some((s) => s.orderId === precheck.existingOrderId)) {
      if (precheck.existingOrderId === order.id) {
        setPresetShares([{ orderId: precheck.existingOrderId, amount: precheck.existingAmount }]);
      } else {
        const thisOrderAmt = round2(
          Math.min(
            order.balanceDue > 0 ? order.balanceDue : round2(precheck.existingAmount / 2),
            Math.max(0.01, precheck.existingAmount - 0.01)
          )
        );
        const origOrderAmt = round2(precheck.existingAmount - thisOrderAmt);
        setPresetShares([
          { orderId: precheck.existingOrderId, amount: origOrderAmt },
          { orderId: order.id, amount: thisOrderAmt },
        ]);
      }
      setSplitMode(true);
      form.setValue('amount', precheck.existingAmount);
      toast({ title: 'Adjust the split below', description: 'Check the amounts for each order, then click Split this payment again.' });
      return;
    }
    setIsSubmitting(true);
    try {
      const vals = form.getValues();
      const hasNewFile = Array.isArray(vals.proofOfPayment) && vals.proofOfPayment.length > 0;
      const proofUrl = hasNewFile && supabase
        ? await uploadProof(supabase, vals.proofOfPayment[0])
        : (vals.existingProofUrl || null);
      const res = await fetch('/api/payments/transfer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'convert_to_transfer',
          existingPaymentId: precheck.existingPaymentId,
          transferAmount: vals.amount,
          shares: transfer.shares,
          referenceNumber: vals.referenceNumber?.trim() || null,
          proofUrl,
          notes: vals.notes,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not split payment');
      await reportCopilotFormSave(vals, { paymentIds: json.paymentIds, transferId: json.transferId });
      toast({ title: 'Payment split across orders' });
      onSuccess?.();
      onOpenChange(false);
    } catch (err: unknown) {
      toast({ variant: 'destructive', title: 'Split failed', description: err instanceof Error ? err.message : String(err) });
    } finally {
      setIsSubmitting(false);
    }
  };

  return {
    activeCard,
    setActiveCard,
    suggestedCard,
    setSuggestedCard,
    precheck,
    setPrecheck,
    overrideChecked,
    setOverrideChecked,
    overrideReason,
    setOverrideReason,
    applyCardToForm,
    runPrecheck,
    reportCopilotFormSave,
    handleAppendShare,
    handleCloseAlreadyLoggedCard,
    handleSplitExisting,
  };
}
