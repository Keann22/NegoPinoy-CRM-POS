import { createWorker } from 'tesseract.js';
import { inspectPaymentReceiver, type ReceiverCheckStatus } from './official-accounts';
import { isOwnPhoneNumberRef } from './payment-ref-utils';
import { extractReceiptDateTime } from './payment-date-ocr';

export function extractReferenceNumber(fullText: string): string | null {
  const labelIdx = fullText.search(/ref\.?\s*no\.?/i);
  if (labelIdx !== -1) {
    const window = fullText.slice(labelIdx, labelIdx + 150);
    const stripped = window.replace(
      /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*\.?\s*\d{1,2},?\s*\d{4}(?:\s*\d{1,2}:\d{2}\s*(?:am|pm)?)?/gi,
      ' ',
    );
    const digits = stripped.replace(/\D/g, '');
    if (digits.length >= 13) {
      const candidate = digits.slice(0, 13);
      if (!isOwnPhoneNumberRef(candidate)) return candidate;
    }
  }
  const cleaned = fullText.replace(/[\s\-]/g, '');
  for (const match of cleaned.matchAll(/\d{13}/g)) {
    if (!isOwnPhoneNumberRef(match[0])) return match[0];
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

export function extractOcrAmount(fullText: string): number | null {
  const cleanLines = fullText
    .split(/\r?\n/)
    .filter((line) => !IGNORE_AMOUNT_LINE_RE.test(line))
    .join('\n');

  const sentMatches = parseMoneyMatches(
    cleanLines,
    /(?:total\s+amount\s+sent|amount\s+sent|total\s+sent|sent\s+amount|transfer\s+amount|you\s+sent|paid\s+amount)\s*[:\-]?\s*(?:PHP|Php|₱|P|\$)?\s*([0-9,]+\.\d{2})/gi,
  );
  if (sentMatches.length > 0) return sentMatches[0];

  const labeledMatches = parseMoneyMatches(
    cleanLines,
    /(?:total\s+amount|\bamount)\s*[:\-]?\s*(?:PHP|Php|₱|P|\$)?\s*([0-9,]+\.\d{2})/gi,
  );
  if (labeledMatches.length > 0) return labeledMatches[0];

  const currencyMatches = parseMoneyMatches(cleanLines, /(?:PHP|Php|₱|P)\s*([0-9,]+\.\d{2})/gi);
  if (currencyMatches.length > 0) return Math.max(...currencyMatches);

  const floatMatches = parseMoneyMatches(cleanLines, /\b([0-9,]+\.\d{2})\b/g);
  if (floatMatches.length > 0) return Math.max(...floatMatches);

  return null;
}

export async function runTesseract(input: Buffer | string): Promise<string> {
  const worker = await createWorker('eng', undefined, {
    cachePath: '/tmp',
    cacheMethod: 'readWrite',
    logger: () => {},
  });
  try {
    const { data } = await worker.recognize(input);
    return data.text || '';
  } finally {
    await worker.terminate();
  }
}

export async function runGoogleVision(input: { buffer?: Buffer; proofUrl?: string }): Promise<string | null> {
  const visionApiKey = process.env.GOOGLE_CLOUD_VISION_API_KEY;
  if (!visionApiKey) {
    console.warn('[OCR] Vision fallback skipped: GOOGLE_CLOUD_VISION_API_KEY is not set');
    return null;
  }

  const image = input.buffer
    ? { content: input.buffer.toString('base64') }
    : input.proofUrl
      ? { source: { imageUri: input.proofUrl } }
      : null;
  if (!image) return null;

  try {
    const visionResponse = await fetch(`https://vision.googleapis.com/v1/images:annotate?key=${visionApiKey}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requests: [{ image, features: [{ type: 'TEXT_DETECTION' }] }],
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

export interface ScannedReceiptOutput {
  referenceNumber: string | null;
  ocrAmount: number | null;
  ocrPaymentDate: string | null;
  ocrPaymentTime: string | null;
  receiverCheckStatus: ReceiverCheckStatus;
  receiverMatchedAccount: string | null;
  receiverDetectedValue: string | null;
  usedFallback: boolean;
  allText: string;
}

export async function scanReceiptInput(params: {
  buffer?: Buffer;
  proofUrl?: string;
  paymentMethod?: string | null;
  fallbackDate?: string | null;
}): Promise<ScannedReceiptOutput> {
  const tessInput = params.buffer ?? params.proofUrl;
  if (!tessInput) {
    throw new Error('Missing receipt image input');
  }

  const tesseractText = await runTesseract(tessInput);
  let referenceNumber = extractReferenceNumber(tesseractText);
  let ocrAmount = extractOcrAmount(tesseractText);
  let usedFallback = false;
  let allText = tesseractText;

  let receiver = inspectPaymentReceiver(allText, params.paymentMethod);
  let receiptDt = extractReceiptDateTime(allText, params.fallbackDate);

  const needsVision =
    !referenceNumber ||
    ocrAmount === null ||
    receiver.status === 'receiver_not_shown' ||
    !receiptDt.date;

  if (needsVision) {
    const visionText = await runGoogleVision({ buffer: params.buffer, proofUrl: params.proofUrl });
    if (visionText) {
      usedFallback = true;
      allText = `${tesseractText}\n${visionText}`;
      if (!referenceNumber) referenceNumber = extractReferenceNumber(visionText);
      if (ocrAmount === null) ocrAmount = extractOcrAmount(visionText);
      receiver = inspectPaymentReceiver(allText, params.paymentMethod);
      receiptDt = extractReceiptDateTime(allText, params.fallbackDate);
    }
  }

  return {
    referenceNumber,
    ocrAmount,
    ocrPaymentDate: receiptDt.date,
    ocrPaymentTime: receiptDt.time,
    receiverCheckStatus: receiver.status,
    receiverMatchedAccount: receiver.matchedAccount,
    receiverDetectedValue: receiver.others[0] ?? null,
    usedFallback,
    allText,
  };
}
