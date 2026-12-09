'use client';

import { useEffect, useRef, useState } from 'react';
import type { MessengerAiAction } from '@/types';
import type { ReceiptPreviewOcrResult } from '@/types/payment-fee.types';

const SKIP_METHODS = new Set(['Cash', 'Store Credit']);

export function useReceiptPreviewOcr({
  open,
  selectedMethod,
  proofFile,
  existingProofUrl,
  copilotCard,
  currentRef,
  onAutoFillRef,
}: {
  open: boolean;
  selectedMethod: string;
  proofFile: File | null;
  existingProofUrl: string | null;
  copilotCard: MessengerAiAction | null;
  currentRef: string;
  onAutoFillRef: (ref: string) => void;
}) {
  const [isScanning, setIsScanning] = useState(false);
  const [result, setResult] = useState<ReceiptPreviewOcrResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [autoFilledRef, setAutoFilledRef] = useState(false);

  const cacheRef = useRef<Map<string, ReceiptPreviewOcrResult>>(new Map());
  const currentRefRef = useRef(currentRef);
  currentRefRef.current = currentRef;
  const onAutoFillRefCb = useRef(onAutoFillRef);
  onAutoFillRefCb.current = onAutoFillRef;

  const copilotPayload =
    copilotCard?.proposedPayload.kind === 'payment_proof' ? copilotCard.proposedPayload : null;
  const copilotAmount =
    copilotPayload && Number(copilotPayload.totalAmount) > 0 ? Number(copilotPayload.totalAmount) : null;

  useEffect(() => {
    if (!open || SKIP_METHODS.has(selectedMethod)) {
      setIsScanning(false);
      setResult(null);
      setError(null);
      setAutoFilledRef(false);
      return;
    }

    // Copilot card already carries the parsed receipt total when no new file is uploaded.
    if (!proofFile && copilotAmount !== null) {
      setIsScanning(false);
      setError(null);
      setResult({
        ocrAmount: copilotAmount,
        referenceNumber: copilotPayload?.referenceNumber ?? null,
        ocrPaymentDate: null,
        ocrPaymentTime: null,
        receiverCheckStatus: copilotPayload?.receiverVerified ? 'matched' : null,
        receiverMatchedAccount: null,
        receiverDetectedValue: null,
        source: 'copilot',
      });
      return;
    }

    const cacheKey = proofFile
      ? `file:${proofFile.name}:${proofFile.size}:${proofFile.lastModified}:${selectedMethod}`
      : existingProofUrl
        ? `url:${existingProofUrl}:${selectedMethod}`
        : null;

    if (!cacheKey) {
      setIsScanning(false);
      setResult(null);
      setError(null);
      return;
    }

    const cached = cacheRef.current.get(cacheKey);
    if (cached) {
      setIsScanning(false);
      setError(null);
      setResult(cached);
      if (cached.referenceNumber && !currentRefRef.current.trim()) {
        onAutoFillRefCb.current(cached.referenceNumber);
        setAutoFilledRef(true);
      }
      return;
    }

    const controller = new AbortController();
    setIsScanning(true);
    setError(null);

    const run = async () => {
      try {
        let res: Response;
        if (proofFile) {
          const fd = new FormData();
          fd.append('file', proofFile);
          fd.append('paymentMethod', selectedMethod);
          res = await fetch('/api/payments/preview-ocr', {
            method: 'POST',
            body: fd,
            signal: controller.signal,
          });
        } else {
          res = await fetch('/api/payments/preview-ocr', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ proofUrl: existingProofUrl, paymentMethod: selectedMethod }),
            signal: controller.signal,
          });
        }
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Could not scan screenshot');
        if (controller.signal.aborted) return;

        const parsed: ReceiptPreviewOcrResult = {
          ocrAmount: data.ocrAmount ?? null,
          referenceNumber: data.referenceNumber ?? null,
          ocrPaymentDate: data.ocrPaymentDate ?? null,
          ocrPaymentTime: data.ocrPaymentTime ?? null,
          receiverCheckStatus: data.receiverCheckStatus ?? null,
          receiverMatchedAccount: data.receiverMatchedAccount ?? null,
          receiverDetectedValue: data.receiverDetectedValue ?? null,
          usedFallback: Boolean(data.usedFallback),
          source: 'ocr',
        };
        cacheRef.current.set(cacheKey, parsed);
        setResult(parsed);
        if (parsed.referenceNumber && !currentRefRef.current.trim()) {
          onAutoFillRefCb.current(parsed.referenceNumber);
          setAutoFilledRef(true);
        }
      } catch (err: unknown) {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Could not scan receipt');
        setResult(null);
      } finally {
        if (!controller.signal.aborted) setIsScanning(false);
      }
    };

    void run();
    return () => controller.abort();
  }, [open, selectedMethod, proofFile, existingProofUrl, copilotAmount, copilotPayload, copilotCard]);

  return { isScanning, result, error, autoFilledRef };
}
