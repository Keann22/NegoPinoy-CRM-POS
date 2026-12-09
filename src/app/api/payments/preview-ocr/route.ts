import { NextResponse } from 'next/server';
import { getTaskCaller } from '@/lib/services/staff-tasks/task-caller';
import { scanReceiptInput } from '@/lib/services/payments/receipt-ocr-core';

export const runtime = 'nodejs';
export const maxDuration = 60;

const MAX_BYTES = 10 * 1024 * 1024;

export async function POST(request: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const contentType = request.headers.get('content-type') || '';
    let buffer: Buffer | undefined;
    let proofUrl: string | undefined;
    let paymentMethod: string | null = null;

    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      const file = formData.get('file');
      const methodRaw = formData.get('paymentMethod');
      paymentMethod = typeof methodRaw === 'string' ? methodRaw : null;

      if (!(file instanceof Blob)) {
        return NextResponse.json({ error: 'Missing file' }, { status: 400 });
      }
      if (file.size > MAX_BYTES) {
        return NextResponse.json({ error: 'Image is too large (max 10MB)' }, { status: 400 });
      }
      if (file.type && !file.type.startsWith('image/')) {
        return NextResponse.json({ error: 'Only image files can be scanned' }, { status: 400 });
      }
      buffer = Buffer.from(await file.arrayBuffer());
    } else {
      const body = (await request.json().catch(() => null)) as {
        proofUrl?: string;
        paymentMethod?: string | null;
      } | null;
      proofUrl = body?.proofUrl?.trim() || undefined;
      paymentMethod = body?.paymentMethod ?? null;
      if (!proofUrl) {
        return NextResponse.json({ error: 'Missing proofUrl or file' }, { status: 400 });
      }
    }

    const scanned = await scanReceiptInput({
      buffer,
      proofUrl,
      paymentMethod,
      fallbackDate: new Date().toISOString(),
    });

    return NextResponse.json({
      success: true,
      referenceNumber: scanned.referenceNumber,
      ocrAmount: scanned.ocrAmount,
      ocrPaymentDate: scanned.ocrPaymentDate,
      ocrPaymentTime: scanned.ocrPaymentTime,
      receiverCheckStatus: scanned.receiverCheckStatus,
      receiverMatchedAccount: scanned.receiverMatchedAccount,
      receiverDetectedValue: scanned.receiverDetectedValue,
      usedFallback: scanned.usedFallback,
      source: 'ocr' as const,
    });
  } catch (err: unknown) {
    console.error('[preview-ocr] error:', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to scan receipt' },
      { status: 500 },
    );
  }
}
