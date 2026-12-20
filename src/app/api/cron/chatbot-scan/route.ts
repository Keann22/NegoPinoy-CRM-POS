import { after, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { verifyCronBearer } from '@/lib/auth/cron-auth';
import { acquireScanLease, releaseScanLease } from '@/lib/services/chatbot/chatbot-auto-scan';
import { scanTransferredInquiries } from '@/lib/services/chatbot/chatbot-burst-worker';
import { scanAndProcessPancakeComments } from '@/lib/services/chatbot/chatbot-comment-reply-service';
import { loadChatbotSettingsAndRules } from '@/lib/services/chatbot/chatbot-settings-service';
import { syncRecentPancakeComments } from '@/lib/services/pancake/pancake-comment-sync-service';
import { runThrottledHandoverWatchScan } from '@/lib/services/chatbot/handover-watch-service';
import { runThrottledFollowupScan } from '@/lib/services/chatbot/chat-followup-service';
import { runRealtimeChatbotTrigger } from '@/lib/services/chatbot/chatbot-webhook-trigger';
import { runThrottledAutoScan } from '@/lib/services/messenger-ai/messenger-copilot-service';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

/**
 * Scheduled scan for Meta-transferred customer inquiries, Sales Copilot,
 * handover watch, and 24h follow-ups. Protected by CRON_SECRET (OPEN_PATHS).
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

    const deadlineMs = Date.now() + 48_000;
    let chatbotResult: Awaited<ReturnType<typeof scanTransferredInquiries>> | null = null;
    let chatbotSkipped: { skipped: true; reason: string } | null = null;

    if (!settings.shadowScanEnabled && !settings.autoSendEnabled) {
      chatbotSkipped = { skipped: true, reason: 'shadow_scan_enabled and auto_send_enabled are false' };
    } else {
      const lease = await acquireScanLease(supabase, 65);
      if (!lease) {
        chatbotSkipped = { skipped: true, reason: 'recent scan already in progress' };
      } else {
        try {
          chatbotResult = await scanTransferredInquiries(supabase, {
            maxThreads: Math.min(15, Math.max(1, Number(params.get('max')) || 8)),
            maxCandidates: 40,
            lookbackHours: Math.min(168, Math.max(1, Number(params.get('hours')) || 48)),
            timeBudgetMs: 26_000,
          });
          if (settings.commentAiEnabled && Date.now() < deadlineMs - 14_000) {
            const commentDeadlineMs = deadlineMs - 10_000;
            await syncRecentPancakeComments(supabase, {
              limit: 15,
              maxAgeHours: 24,
              deadlineMs: commentDeadlineMs,
            }).catch((err) => {
              console.warn('[CronChatbotScan] comment sync failed:', err);
              return undefined;
            });
            if (Date.now() < commentDeadlineMs - 2_000) {
              await scanAndProcessPancakeComments(supabase, {
                maxComments: 5,
                maxAgeHours: 24,
                deadlineMs: commentDeadlineMs,
              }).catch((err) => {
                console.warn('[CronChatbotScan] comment AI failed:', err);
                return undefined;
              });
            }
          }
          await supabase
            .from('chatbot_settings')
            .update({ last_auto_scan_at: new Date().toISOString() })
            .eq('id', 1);
        } finally {
          await releaseScanLease(supabase, lease);
        }
      }
    }

    let handoverWatchRan = false;
    let followupRan = false;
    let copilotRan = false;

    if (Date.now() < deadlineMs - 4_000) {
      const hw = await runThrottledHandoverWatchScan(supabase).catch((err) => {
        console.warn('[CronChatbotScan] handover watch failed:', err);
        return null;
      });
      handoverWatchRan = Boolean(hw);
    }
    if (Date.now() < deadlineMs - 6_000) {
      const remainingMs = Math.max(4_000, Math.min(12_000, deadlineMs - Date.now() - 4_000));
      const fu = await runThrottledFollowupScan(supabase, { timeBudgetMs: remainingMs }).catch((err) => {
        console.warn('[CronChatbotScan] follow-up scan failed:', err);
        return null;
      });
      followupRan = Boolean(fu);
    }
    if (Date.now() < deadlineMs - 5_000) {
      const copilotBudgetMs = Math.max(4_000, deadlineMs - Date.now() - 2_000);
      copilotRan = await runThrottledAutoScan(supabase, { timeBudgetMs: copilotBudgetMs }).catch((err) => {
        console.warn('[CronChatbotScan] copilot scan failed:', err);
        return false;
      });
    }

    return NextResponse.json({
      ...(chatbotResult ?? chatbotSkipped),
      handoverWatchRan,
      followupRan,
      copilotRan,
    });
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
      source?: unknown;
    } | null;
    const psid = typeof body?.psid === 'string' ? body.psid.trim() : '';
    if (!psid || psid.length > 64 || !/^[A-Za-z0-9_.-]+$/.test(psid)) {
      return NextResponse.json({ error: 'Missing psid' }, { status: 400 });
    }
    const messageId = typeof body?.messageId === 'string' ? body.messageId.trim() || null : null;
    const rawCreatedAt = typeof body?.createdAt === 'string' ? body.createdAt.trim() : '';
    const createdAt = rawCreatedAt && Number.isFinite(Date.parse(rawCreatedAt)) ? rawCreatedAt : null;
    const source = body?.source === 'pancake_webhook' ? 'pancake_webhook' : 'meta_webhook';

    after(async () => {
      try {
        await runRealtimeChatbotTrigger(supabase, {
          psid,
          messageId,
          createdAt,
          source,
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
