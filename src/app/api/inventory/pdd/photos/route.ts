import { NextResponse } from 'next/server';
import { getPddCaller, serviceSupabase } from '@/lib/services/pdd/pdd-auth';
import { signUnboxPaths, uploadUnboxPhoto } from '@/lib/services/pdd/pdd-receiving-service';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const caller = await getPddCaller();
    if (!caller?.isInventoryOrManagement) {
      return NextResponse.json({ error: 'Inventory or Management access required.' }, { status: 403 });
    }
    const path = (new URL(req.url).searchParams.get('path') || '').trim();
    if (!path || path.includes('..')) {
      return NextResponse.json({ error: 'Invalid photo path.' }, { status: 400 });
    }
    const signed = await signUnboxPaths(serviceSupabase, [path]);
    const signedUrl = signed.get(path);
    if (!signedUrl) return NextResponse.json({ error: 'Photo not found.' }, { status: 404 });
    return NextResponse.json({ signedUrl });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to sign photo';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const caller = await getPddCaller();
    if (!caller?.isInventoryOrManagement) {
      return NextResponse.json({ error: 'Inventory or Management access required.' }, { status: 403 });
    }
    const { base64, folder, fileName } = await req.json();
    if (!base64 || typeof base64 !== 'string') {
      return NextResponse.json({ error: 'Missing base64 image.' }, { status: 400 });
    }
    const res = await uploadUnboxPhoto(serviceSupabase, {
      base64,
      folder: String(folder || 'unbox'),
      fileName: fileName ? String(fileName) : undefined,
    });
    return NextResponse.json(res);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Photo upload failed';
    console.error('PDD photo POST failed:', error);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
