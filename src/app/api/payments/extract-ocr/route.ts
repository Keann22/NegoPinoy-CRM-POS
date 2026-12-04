import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { createWorker } from 'tesseract.js';
import { afterReferenceRead, checkReceiver } from '@/lib/services/payments/payment-reference-check';
import { inspectPaymentReceiver, type ReceiverCheckStatus } from '@/lib/services/payments/official-accounts';
import { extractGcashRefFromNotes, isOwnPhoneNumberRef } from '@/lib/services/payments/payment-ref-utils';
import { extractReceiptDateTime } from '@/lib/services/payments/payment-date-ocr';

export const maxDuration = 60;

/**
 * Receipt apps commonly put a date/time on the same visual row as "Ref No."
 * (label + first digit chunk on the left, date on the right), which flat
 * OCR text output interleaves into one line and splits the digit run in
 * two. Anchor on the label and strip the date/time fragment before
 * concatenating digits, falling back to a blind scan otherwise.
 */
function extractReferenceNumber(fullText: string): string | null {
  const labelIdx = fullText.search(/ref\.?\s*no\.?/i);
  if (labelIdx !== -1) {
    const window = fullText.slice(labelIdx, labelIdx + 150);
    const stripped = window.replace(
      /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*\.?\s*\d{1,2},?\s*\d{4}(?:\s*\d{1,2}:\d{2}\s*(?:am|pm)?)?/gi,
      ' '
    );
    const digits = stripped.replace(/\D/g, '');
    if (digits.length >= 13) {
      const candidate = digits.slice(0, 13);
      if (!isOwnPhoneNumberRef(candidate)) {
        return candidate;
      }
    }
  }
  const cleaned = fullText.replace(/[\s\-]/g, '');
  for (const match of cleaned.matchAll(/\d{13}/g)) {
    if (!isOwnPhoneNumberRef(match[0])) {
      return match[0];
    }
  }
  return null;
}

const IGNORE_AMOUNT_LINE_RE =
  /\b(?:available|wallet|new|current|ending|previous|remaining)\s*balance\b|\bbalance\b|(?:convenience|service|transaction|transfer)\s*fee\b/i;

function parseMoneyMatches(text: string, regex: RegExp): number[] {
  const out: number[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const val = parseFloat(match[1].replace(/,/g, ''));
    if (Number.isFinite(val) && val > 0) out.push(val);
  }
  return out;
}

function extractOcrAmount(fullText: string): number | null {
  const cleanLines = fullText
    .split(/\r?\n/)
    .filter((line) => !IGNORE_AMOUNT_LINE_RE.test(line))
    .join('\n');

  // 1a. Highest priority: explicit "Total Amount Sent" / "Amount Sent" / "Transfer Amount"
  const sentMatches = parseMoneyMatches(
    cleanLines,
    /(?:total\s+amount\s+sent|amount\s+sent|total\s+sent|sent\s+amount|transfer\s+amount|you\s+sent|paid\s+amount)\s*[:\-]?\s*(?:PHP|Php|₱|P|\$)?\s*([0-9,]+\.\d{2})/gi,
  );
  if (sentMatches.length > 0) return sentMatches[0];

  // 1b. Next: labeled "Total Amount" / "Amount"
  const labeledMatches = parseMoneyMatches(
    cleanLines,
    /(?:total\s+amount|\bamount)\s*[:\-]?\s*(?:PHP|Php|₱|P|\$)?\s*([0-9,]+\.\d{2})/gi,
  );
  if (labeledMatches.length > 0) return labeledMatches[0];

  // 2. Currency-prefixed numbers on non-balance, non-fee lines
  const currencyMatches = parseMoneyMatches(
    cleanLines,
    /(?:PHP|Php|₱|P)\s*([0-9,]+\.\d{2})/gi,
  );
  if (currencyMatches.length > 0) return Math.max(...currencyMatches);

  // 3. Fallback: bare decimal amounts on non-balance, non-fee lines
  const floatMatches = parseMoneyMatches(cleanLines, /\b([0-9,]+\.\d{2})\b/g);
  if (floatMatches.length > 0) return Math.max(...floatMatches);

  return null;
}

async function runTesseract(proofUrl: string): Promise<string> {
  const worker = await createWorker('eng', undefined, {
    cachePath: '/tmp',
    cacheMethod: 'readWrite',
    logger: () => {},
  });
  try {
    const { data } = await worker.recognize(proofUrl);
    return data.text || '';
  } finally {
    await worker.terminate();
  }
}

/**
 * Google Cloud Vision has a far more robust text model than Tesseract for
 * real-world photos (glare, angle, background clutter), but it costs money
 * per call. Used only as a fallback when Tesseract can't find what we need.
 * Returns null (rather than throwing) on any failure so a bad/missing key
 * doesn't take down the whole request — the caller still has Tesseract's
 * partial result to fall back on.
 */
async function runGoogleVision(proofUrl: string): Promise<string | null> {
  const visionApiKey = process.env.GOOGLE_CLOUD_VISION_API_KEY;
  if (!visionApiKey) {
    console.warn('[OCR] Vision fallback skipped: GOOGLE_CLOUD_VISION_API_KEY is not set');
    return null;
  }

  try {
    const visionResponse = await fetch(`https://vision.googleapis.com/v1/images:annotate?key=${visionApiKey}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requests: [
          {
            image: { source: { imageUri: proofUrl } },
            features: [{ type: 'TEXT_DETECTION' }],
          },
        ],
      }),
    });
    const visionData = await visionResponse.json();
    if (!visionResponse.ok) {
      console.warn('[OCR] Vision fallback failed:', visionData);
      return null;
    }
    return visionData.responses?.[0]?.textAnnotations?.[0]?.description || null;
  } catch (err) {
    console.warn('[OCR] Vision fallback threw:', err);
    return null;
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { proofUrl, paymentId } = body;

    if (!proofUrl || !paymentId) {
      return NextResponse.json({ error: 'Missing proofUrl or paymentId' }, { status: 400 });
    }

    console.log(`[OCR] Using Tesseract.js for ${paymentId}`);
    const tesseractText = await runTesseract(proofUrl);

    let referenceNumber = extractReferenceNumber(tesseractText);
    let ocrAmount = extractOcrAmount(tesseractText);
    let usedFallback = false;
    let allText = tesseractText;

    if (!referenceNumber || ocrAmount === null) {
      console.log(`[OCR] Tesseract incomplete (ref=${referenceNumber}, amount=${ocrAmount}) for ${paymentId}, trying Google Vision fallback`);
      const visionText = await runGoogleVision(proofUrl);
      if (visionText) {
        usedFallback = true;
        allText = `${tesseractText}\n${visionText}`;
        if (!referenceNumber) referenceNumber = extractReferenceNumber(visionText);
        if (ocrAmount === null) ocrAmount = extractOcrAmount(visionText);
      }
    }

    if (referenceNumber) {
      console.log(`[OCR] Found Ref: ${referenceNumber}${usedFallback ? ' (via Vision fallback)' : ''}`);
    }
    if (ocrAmount !== null) {
      console.log(`[OCR] Found Amount: ${ocrAmount}${usedFallback ? ' (via Vision fallback)' : ''}`);
    }

    const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

    const { data: existingRow } = await supabase
      .from('payments')
      .select('notes, payment_date, payment_method')
      .eq('id', paymentId)
      .maybeSingle();
    const rowMeta = existingRow as { notes?: string | null; payment_date?: string | null; payment_method?: string | null } | null;

    if (!referenceNumber) {
      const fromNotes = extractGcashRefFromNotes(rowMeta?.notes);
      if (fromNotes) referenceNumber = fromNotes;
    }

    // All digital payment proofs must go to one of our official accounts (GCash, Maya, BPI, BDO).
    // Tesseract misses small or blurry numbers, so try Vision once before flagging.
    let receiverCheckStatus: ReceiverCheckStatus | null = null;
    let receiverMatchedAccount: string | null = null;
    try {
      const preCheck = inspectPaymentReceiver(allText, rowMeta?.payment_method);
      if (!usedFallback && preCheck.status === 'receiver_not_shown') {
        const visionText = await runGoogleVision(proofUrl);
        if (visionText) {
          usedFallback = true;
          allText = `${allText}\n${visionText}`;
          if (!referenceNumber) referenceNumber = extractReferenceNumber(visionText);
          if (ocrAmount === null) ocrAmount = extractOcrAmount(visionText);
        }
      }
      const checked = await checkReceiver(supabase, paymentId, allText);
      receiverCheckStatus = checked.status;
      receiverMatchedAccount = checked.matchedAccount;
    } catch (checkError) {
      console.warn('[OCR] Receiver check failed:', checkError);
    }

    let receiptDt = extractReceiptDateTime(allText, rowMeta?.payment_date);
    if (!receiptDt.date && !usedFallback) {
      const visionText = await runGoogleVision(proofUrl);
      if (visionText) {
        usedFallback = true;
        allText = `${allText}\n${visionText}`;
        if (!referenceNumber) referenceNumber = extractReferenceNumber(visionText);
        if (ocrAmount === null) ocrAmount = extractOcrAmount(visionText);
        receiptDt = extractReceiptDateTime(allText, rowMeta?.payment_date);
      }
    }

    if (referenceNumber || ocrAmount !== null || receiptDt.date) {
      const updates: Record<string, unknown> = {};
      if (referenceNumber) updates.reference_number = referenceNumber;
      if (ocrAmount !== null) updates.ocr_amount = ocrAmount;
      if (receiptDt.date) updates.ocr_payment_date = receiptDt.date;
      if (receiptDt.time) updates.ocr_payment_time = receiptDt.time;

      const { error } = await supabase
        .from('payments')
        .update(updates)
        .eq('id', paymentId);

      if (error) throw error;

      // Copy the reference to the rest of a several-orders transfer, and warn the
      // owners if it was already used on another payment. Never fails the OCR.
      if (referenceNumber || ocrAmount !== null) {
        try {
          await afterReferenceRead(supabase, paymentId, referenceNumber, ocrAmount);
        } catch (checkError) {
          console.warn('[OCR] Reference check failed:', checkError);
        }
      }

      console.log(`[OCR] Finished. Saved to DB.`);
      return NextResponse.json({
        success: true,
        referenceNumber,
        ocrAmount,
        ocrPaymentDate: receiptDt.date,
        ocrPaymentTime: receiptDt.time,
        receiverCheckStatus,
        receiverMatchedAccount,
        usedFallback,
      });
    }

    return NextResponse.json({
      success: true,
      message: 'No reference number or amount found',
      receiverCheckStatus,
      receiverMatchedAccount,
      usedFallback,
    });

  } catch (error: any) {
    console.error('OCR Extraction Error:', error);
    return NextResponse.json({ error: error.message || 'Failed to extract text' }, { status: 500 });
  }
}
