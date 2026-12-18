import { after, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { acquireScanLeaseWithWait, releaseScanLease } from '@/lib/services/chatbot/chatbot-auto-scan';
import { scanTransferredInquiries } from '@/lib/services/chatbot/chatbot-burst-worker';
import { loadChatbotSettingsAndRules } from '@/lib/services/chatbot/chatbot-settings-service';
import {
  ingestPancakeWebhookEvent,
  verifyPancakeWebhookSecret,
} from '@/lib/services/pancake/pancake-webhook-service';
import { ingestPancakeCommentWebhookEvent } from '@/lib/services/pancake/pancake-comment-sync-service';
import { processSingleCommentWithAi } from '@/lib/services/chatbot/chatbot-comment-reply-service';
import { runThrottledAutoScan } from '@/lib/services/messenger-ai/messenger-copilot-service';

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
          const { settings } = await loadChatbotSettingsAndRules(supabase);
          if (!settings.shadowScanEnabled && !settings.autoSendEnabled) return;
          if (settings.quietWindowSeconds > 45) return;

          const waitMs =
            Math.min(Math.max(settings.quietWindowSeconds, 0), 25) * 1000 +
            (settings.quietWindowSeconds > 0 ? 500 : 0);
          if (waitMs > 0) {
            await new Promise((r) => setTimeout(r, waitMs));
          }

          const { data: latest } = await supabase
            .from('conversation_logs')
            .select('id, created_at, metadata, chatbot_processed_at')
            .eq('customer_psid', triggerPsid)
            .eq('sender_type', 'customer')
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();

          if (latest?.chatbot_processed_at) return;
          const latestMid = (latest?.metadata as Record<string, unknown> | null)?.fb_mid;
          if (triggerMsgId && typeof latestMid === 'string' && latestMid !== triggerMsgId) {
            return;
          }
          if (
            triggerCreatedAt &&
            latest?.created_at &&
            new Date(String(latest.created_at)).getTime() > new Date(triggerCreatedAt).getTime()
          ) {
            return;
          }

          const lease = await acquireScanLeaseWithWait(supabase, 45, Math.max(4_000, 35_000 - waitMs), 2_500);
          if (!lease) return;

          try {
            if (latest?.id) {
              const { data: recheck } = await supabase
                .from('conversation_logs')
                .select('chatbot_processed_at')
                .eq('id', latest.id)
                .maybeSingle();
              if (recheck?.chatbot_processed_at) return;
            }
            await scanTransferredInquiries(supabase, {
              maxThreads: 4,
              maxCandidates: 20,
              timeBudgetMs: Math.max(8_000, 45_000 - waitMs),
              prioritizePsid: triggerPsid,
              quietGraceSeconds: 2,
            });
          } finally {
            await releaseScanLease(supabase, lease);
          }
        } catch (err) {
          console.error('[PancakeWebhook] Background scan failed:', err);
        } finally {
          await runThrottledAutoScan(supabase).catch((err) => {
            console.error('[PancakeWebhook] Copilot auto-scan failed:', err);
          });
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
