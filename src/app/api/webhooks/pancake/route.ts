import { after, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { runRealtimeChatbotTrigger } from '@/lib/services/chatbot/chatbot-webhook-trigger';
import {
  ingestPancakeWebhookEvent,
  verifyPancakeWebhookSecret,
} from '@/lib/services/pancake/pancake-webhook-service';
import { ingestPancakeCommentWebhookEvent } from '@/lib/services/pancake/pancake-comment-sync-service';
import { processSingleCommentWithAi } from '@/lib/services/chatbot/chatbot-comment-reply-service';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

function readProvidedSecret(req: Request): string | null {
  const url = new URL(req.url);
  return (
    url.searchParams.get('secret') ||
    req.headers.get('x-pancake-secret') ||
    req.headers.get('x-webhook-secret') ||
    null
  );
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const challenge = url.searchParams.get('challenge');
  const expected = process.env.PANCAKE_WEBHOOK_SECRET?.trim() || null;
  if (challenge && expected && verifyPancakeWebhookSecret(readProvidedSecret(req), expected)) {
    return new NextResponse(challenge, { status: 200 });
  }
  return NextResponse.json({ ok: true, configured: Boolean(expected) });
}

export async function POST(req: Request) {
  const expected = process.env.PANCAKE_WEBHOOK_SECRET?.trim() || null;
  if (!expected) {
    return NextResponse.json({ error: 'PANCAKE_WEBHOOK_SECRET not configured' }, { status: 503 });
  }

  const provided = readProvidedSecret(req);
  if (!verifyPancakeWebhookSecret(provided, expected)) {
    return NextResponse.json({ error: 'Invalid webhook secret' }, { status: 401 });
  }

  try {
    const payload = await req.json();
    const result = await ingestPancakeWebhookEvent(supabase, payload);

    if (result.status === 'ignored' && result.reason?.includes('type=COMMENT')) {
      const commentRes = await ingestPancakeCommentWebhookEvent(supabase, payload);
      if (commentRes.shouldDraft && commentRes.commentId) {
        const cid = commentRes.commentId;
        after(async () => {
          try {
            await processSingleCommentWithAi(supabase, cid);
          } catch (err) {
            console.error('[PancakeWebhook] Comment AI failed:', err);
          }
        });
      }
      return NextResponse.json({ ok: true, ...commentRes });
    }

    if (result.shouldTriggerScan && result.psid) {
      const triggerPsid = result.psid;
      const triggerMsgId = result.messageId;
      const triggerCreatedAt = result.createdAt;
      after(async () => {
        try {
          await runRealtimeChatbotTrigger(supabase, {
            psid: triggerPsid,
            messageId: triggerMsgId,
            createdAt: triggerCreatedAt,
            source: 'pancake_webhook',
          });
        } catch (err) {
          console.error('[PancakeWebhook] Background scan failed:', err);
        }
      });
    }

    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    console.error('[PancakeWebhook] Ingest error:', err);
    // Return 200 after auth succeeds so Pancake does not auto-suspend the webhook on a single bad payload.
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
}
