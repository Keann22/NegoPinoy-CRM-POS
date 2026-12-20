import { after, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { acquireScanLease, releaseScanLease } from '@/lib/services/chatbot/chatbot-auto-scan';
import { scanTransferredInquiries } from '@/lib/services/chatbot/chatbot-burst-worker';
import { scanAndProcessPancakeComments } from '@/lib/services/chatbot/chatbot-comment-reply-service';
import { loadChatbotSettingsAndRules } from '@/lib/services/chatbot/chatbot-settings-service';
import { syncRecentPancakeComments } from '@/lib/services/pancake/pancake-comment-sync-service';
import { runThrottledHandoverWatchScan } from '@/lib/services/chatbot/handover-watch-service';
import { runThrottledFollowupScan } from '@/lib/services/chatbot/chat-followup-service';
import { runRealtimeChatbotTrigger } from '@/lib/services/chatbot/chatbot-webhook-trigger';
import { runThrottledAutoScan } from '@/lib/services/messenger-ai/messenger-copilot-service';
import { verifyPancakeWebhookSecret } from '@/lib/services/pancake/pancake-webhook-parser';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

function verifyCronBearer(req: Request): NextResponse | null {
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

/**
 * Scheduled scan for Meta-transferred customer inquiries.
 * Protected by CRON_SECRET (listed under OPEN_PATHS in src/middleware.ts).
 * Only executes when `shadow_scan_enabled` or `auto_send_enabled` is true.
 */
export async function GET(req: Request) {
  try {
    const authErr = verifyCronBearer(req);
    if (authErr) return authErr;

    const params = new URL(req.url).searchParams;
    const { settings } = await loadChatbotSettingsAndRules(supabase);

    if (params.get('check') === '1') {
      return NextResponse.json({
        shadowScanEnabled: settings.shadowScanEnabled,
        autoSendEnabled: settings.autoSendEnabled,
        onlyAfterMetaTransfer: settings.onlyAfterMetaTransfer,
      });
    }

    if (!settings.shadowScanEnabled && !settings.autoSendEnabled) {
      return NextResponse.json({ skipped: true, reason: 'shadow_scan_enabled and auto_send_enabled are false' });
    }

    const lease = await acquireScanLease(supabase, 65);
    if (!lease) {
      return NextResponse.json({ skipped: true, reason: 'recent scan already in progress' });
    }

    try {
      const deadlineMs = Date.now() + 50_000;
      const result = await scanTransferredInquiries(supabase, {
        maxThreads: Math.min(15, Math.max(1, Number(params.get('max')) || 8)),
        maxCandidates: 40,
        lookbackHours: Math.min(168, Math.max(1, Number(params.get('hours')) || 48)),
        timeBudgetMs: 32_000,
      });
      if (settings.commentAiEnabled && Date.now() < deadlineMs - 4_000) {
        await syncRecentPancakeComments(supabase, {
          limit: 15,
          maxAgeHours: 24,
          deadlineMs,
        }).catch((err) => {
          console.warn('[CronChatbotScan] comment sync failed:', err);
          return undefined;
        });
        if (Date.now() < deadlineMs - 3_000) {
          await scanAndProcessPancakeComments(supabase, {
            maxComments: 5,
            maxAgeHours: 24,
            deadlineMs,
          }).catch((err) => {
            console.warn('[CronChatbotScan] comment AI failed:', err);
            return undefined;
          });
        }
      }
      await runThrottledHandoverWatchScan(supabase).catch((err) => {
        console.warn('[CronChatbotScan] handover watch failed:', err);
        return undefined;
      });
      if (Date.now() < deadlineMs - 5_000) {
        const remainingMs = Math.max(5_000, deadlineMs - Date.now() - 2_000);
        await runThrottledFollowupScan(supabase, { timeBudgetMs: remainingMs }).catch((err) => {
          console.warn('[CronChatbotScan] follow-up scan failed:', err);
          return undefined;
        });
      }
      if (Date.now() < deadlineMs - 5_000) {
        await runThrottledAutoScan(supabase).catch((err) => {
          console.warn('[CronChatbotScan] copilot scan failed:', err);
          return undefined;
        });
      }

      await supabase
        .from('chatbot_settings')
        .update({ last_auto_scan_at: new Date().toISOString() })
        .eq('id', 1);

      return NextResponse.json(result);
    } finally {
      await releaseScanLease(supabase, lease);
    }
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}

/**
 * Real-time trigger called by Supabase `facebook-webhook` after saving a new
 * incoming customer message. Schedules the scan in `after()` and returns <100ms.
 */
export async function POST(req: Request) {
  try {
    const authErr = verifyCronBearer(req);
    if (authErr) return authErr;

    const body = (await req.json().catch(() => null)) as {
      psid?: unknown;
      messageId?: unknown;
      createdAt?: unknown;
    } | null;
    const psid = typeof body?.psid === 'string' ? body.psid.trim() : '';
    if (!psid) {
      return NextResponse.json({ error: 'Missing psid' }, { status: 400 });
    }
    const messageId = typeof body?.messageId === 'string' ? body.messageId.trim() || null : null;
    const createdAt = typeof body?.createdAt === 'string' ? body.createdAt.trim() || null : null;

    after(async () => {
      try {
        await runRealtimeChatbotTrigger(supabase, {
          psid,
          messageId,
          createdAt,
          source: 'meta_webhook',
        });
      } catch (err) {
        console.error('[CronChatbotScan] Realtime trigger failed:', err);
      }
    });

    return NextResponse.json({ ok: true, scheduled: true, psid });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
