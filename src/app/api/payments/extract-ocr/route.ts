import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { afterReferenceRead, checkReceiver } from '@/lib/services/payments/payment-reference-check';
import { extractGcashRefFromNotes } from '@/lib/services/payments/payment-ref-utils';
import { scanReceiptInput } from '@/lib/services/payments/receipt-ocr-core';

export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { proofUrl, paymentId } = body;

    if (!proofUrl || !paymentId) {
      return NextResponse.json({ error: 'Missing proofUrl or paymentId' }, { status: 400 });
    }

    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
    );

    const { data: existingRow } = await supabase
      .from('payments')
      .select(
        'notes, payment_date, payment_method, reference_number, ocr_amount, ocr_payment_date, ocr_payment_time, receiver_check_status, receiver_matched_account',
      )
      .eq('id', paymentId)
      .maybeSingle();

    const rowMeta = existingRow as {
      notes?: string | null;
      payment_date?: string | null;
      payment_method?: string | null;
      reference_number?: string | null;
      ocr_amount?: number | string | null;
      ocr_payment_date?: string | null;
      ocr_payment_time?: string | null;
      receiver_check_status?: string | null;
      receiver_matched_account?: string | null;
    } | null;

    // If preview OCR already populated the core fields on save, skip re-running OCR
    // and go straight to reference deduplication & split propagation.
    if (
      rowMeta?.ocr_amount != null &&
      rowMeta?.reference_number &&
      rowMeta?.receiver_check_status &&
      rowMeta?.ocr_payment_date
    ) {
      const preOcrAmt = Number(rowMeta.ocr_amount);
      try {
        await afterReferenceRead(supabase, paymentId, rowMeta.reference_number, preOcrAmt);
      } catch (checkError) {
        console.warn('[OCR] Reference check failed:', checkError);
      }
      return NextResponse.json({
        success: true,
        referenceNumber: rowMeta.reference_number,
        ocrAmount: preOcrAmt,
        ocrPaymentDate: rowMeta.ocr_payment_date,
        ocrPaymentTime: rowMeta.ocr_payment_time ?? null,
        receiverCheckStatus: rowMeta.receiver_check_status,
        receiverMatchedAccount: rowMeta.receiver_matched_account ?? null,
        usedFallback: false,
        skippedReOcr: true,
      });
    }

    console.log(`[OCR] Scanning receipt for ${paymentId}`);
    const scanned = await scanReceiptInput({
      proofUrl,
      paymentMethod: rowMeta?.payment_method,
      fallbackDate: rowMeta?.payment_date,
    });

    let referenceNumber = scanned.referenceNumber;
    if (!referenceNumber) {
      const fromNotes = extractGcashRefFromNotes(rowMeta?.notes);
      if (fromNotes) referenceNumber = fromNotes;
    }

    let receiverCheckStatus = scanned.receiverCheckStatus;
    let receiverMatchedAccount = scanned.receiverMatchedAccount;
    try {
      const checked = await checkReceiver(supabase, paymentId, scanned.allText);
      receiverCheckStatus = checked.status;
      receiverMatchedAccount = checked.matchedAccount;
    } catch (checkError) {
      console.warn('[OCR] Receiver check failed:', checkError);
    }

    const effectiveRef = rowMeta?.reference_number || referenceNumber;
    if (effectiveRef || scanned.ocrAmount !== null || scanned.ocrPaymentDate) {
      const updates: Record<string, unknown> = {};
      if (referenceNumber && !rowMeta?.reference_number) updates.reference_number = referenceNumber;
      if (scanned.ocrAmount !== null) updates.ocr_amount = scanned.ocrAmount;
      if (scanned.ocrPaymentDate) updates.ocr_payment_date = scanned.ocrPaymentDate;
      if (scanned.ocrPaymentTime) updates.ocr_payment_time = scanned.ocrPaymentTime;

      if (Object.keys(updates).length > 0) {
        const { error } = await supabase.from('payments').update(updates).eq('id', paymentId);
        if (error) throw error;
      }

      if (effectiveRef || scanned.ocrAmount !== null) {
        try {
          await afterReferenceRead(supabase, paymentId, effectiveRef, scanned.ocrAmount);
        } catch (checkError) {
          console.warn('[OCR] Reference check failed:', checkError);
        }
      }

      return NextResponse.json({
        success: true,
        referenceNumber: effectiveRef,
        ocrAmount: scanned.ocrAmount,
        ocrPaymentDate: scanned.ocrPaymentDate,
        ocrPaymentTime: scanned.ocrPaymentTime,
        receiverCheckStatus,
        receiverMatchedAccount,
        usedFallback: scanned.usedFallback,
      });
    }

    return NextResponse.json({
      success: true,
      message: 'No reference number or amount found',
      receiverCheckStatus,
      receiverMatchedAccount,
      usedFallback: scanned.usedFallback,
    });
  } catch (error: unknown) {
    console.error('OCR Extraction Error:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to extract text' },
      { status: 500 },
    );
  }
}
