import { NextResponse } from 'next/server';
import { verifyPancakeWebhookSecret } from '@/lib/services/pancake/pancake-webhook-parser';

/**
 * Verifies the `Authorization: Bearer <CRON_SECRET>` header for `/api/cron/*` routes.
 * Fails closed (503) if `CRON_SECRET` is missing and uses constant-time comparison.
 */
export function verifyCronBearer(req: Request): NextResponse | null {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    return NextResponse.json({ error: 'CRON_SECRET not configured' }, { status: 503 });
  }
  const authHeader = req.headers.get('authorization') || '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
  if (!verifyPancakeWebhookSecret(bearer, secret)) {
    return NextResponse.json({ error: 'Not allowed' }, { status: 401 });
  }
  return null;
}
