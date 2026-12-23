import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { validateReceiptImageBase64 } from '@/lib/receipt-image-validation';
import { getRequestEditor } from '@/lib/services/request-editor';
import { processReceiptPhoto } from '@/lib/services/purchase-receipt-service';
import { deleteReceiptPhoto, ReceiptDeleteError } from '@/lib/services/purchase-receipt-delete-service';

export const dynamic = 'force-dynamic';
// Reading a receipt with the AI reader can take a while.
export const maxDuration = 60;

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

// One receipt photo: stored privately, read, sure lines recorded as purchases.
export async function POST(req: Request) {
  try {
    const editor = await getRequestEditor();
    if (!editor?.isManagement) return NextResponse.json({ error: 'Owners only' }, { status: 403 });
    const { receiptId, imageBase64 } = await req.json();
    if (!receiptId || !imageBase64) return NextResponse.json({ error: 'Missing photo' }, { status: 400 });
    const validated = validateReceiptImageBase64(imageBase64);
    if (!validated.ok) return NextResponse.json({ error: validated.error }, { status: 400 });
    const result = await processReceiptPhoto(supabase, {
      receiptId,
      imageBase64: validated.normalizedDataUri,
      editor,
    });
    return NextResponse.json(result);
  } catch (error: unknown) {
    console.error('Receipt photo failed:', error);
    const failedPhotoId =
      error instanceof Error && 'photoId' in error && typeof (error as { photoId?: unknown }).photoId === 'string'
        ? (error as { photoId: string }).photoId
        : undefined;
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : 'Failed to read the receipt',
        ...(failedPhotoId ? { photoId: failedPhotoId } : {}),
      },
      { status: 500 }
    );
  }
}

// Delete a single unreceived receipt photo, its lines, and any pending PO items it created.
export async function DELETE(req: Request) {
  try {
    const editor = await getRequestEditor();
    if (!editor?.isManagement) return NextResponse.json({ error: 'Owners only' }, { status: 403 });
    const rawBody = await req.json().catch(() => null);
    const body = rawBody && typeof rawBody === 'object' ? (rawBody as { photoId?: unknown }) : {};
    const { searchParams } = new URL(req.url);
    const photoId =
      typeof body.photoId === 'string' && body.photoId.trim()
        ? body.photoId.trim()
        : (searchParams.get('photoId') || '').trim();
    if (!photoId) return NextResponse.json({ error: 'Missing photoId' }, { status: 400 });
    const result = await deleteReceiptPhoto(supabase, photoId);
    return NextResponse.json({ success: true, ...result });
  } catch (error: unknown) {
    if (error instanceof ReceiptDeleteError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : 'Failed to delete receipt photo';
    console.error('Delete receipt photo failed:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
