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

    const deadlineMs = Date.now() + 42_000;
    let metaSynced = false;

    // Backstop for Meta Handover Protocol: if no conversation_log arrived recently,
    // pull recent threads via Graph API so withheld messages enter the queue within ~1 min.
    try {
      const { data: latestLog } = await supabase
        .from('conversation_logs')
        .select('created_at')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      const latestMs = latestLog?.created_at ? Date.parse(String(latestLog.created_at)) : 0;
      if (!latestMs || Date.now() - latestMs >= 45_000) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([
            supabase.functions.invoke('facebook-webhook', { body: { action: 'sync_messages' } }),
            new Promise<void>((resolve) => {
              timer = setTimeout(resolve, 7_000);
            }),
          ]);
          metaSynced = true;
        } finally {
          if (timer) clearTimeout(timer);
        }
      }
    } catch (syncErr) {
      console.warn('[CronChatbotScan] meta sync backstop failed:', syncErr);
    }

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
            maxThreads: Math.min(8, Math.max(1, Number(params.get('max')) || 5)),
            maxCandidates: 40,
            lookbackHours: Math.min(168, Math.max(1, Number(params.get('hours')) || 48)),
            timeBudgetMs: Math.min(20_000, Math.max(8_000, deadlineMs - Date.now() - 14_000)),
          });
          if (settings.commentAiEnabled && deadlineMs - Date.now() > 14_000) {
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

    if (deadlineMs - Date.now() > 8_000) {
      const hw = await runThrottledHandoverWatchScan(supabase).catch((err) => {
        console.warn('[CronChatbotScan] handover watch failed:', err);
        return null;
      });
      handoverWatchRan = Boolean(hw);
    }
    if (deadlineMs - Date.now() > 10_000) {
      const remainingMs = Math.min(8_000, deadlineMs - Date.now() - 4_000);
      const fu = await runThrottledFollowupScan(supabase, { timeBudgetMs: remainingMs }).catch((err) => {
        console.warn('[CronChatbotScan] follow-up scan failed:', err);
        return null;
      });
      followupRan = Boolean(fu);
    }
    if (deadlineMs - Date.now() > 14_000) {
      const copilotBudgetMs = Math.min(10_000, deadlineMs - Date.now() - 4_000);
      copilotRan = await runThrottledAutoScan(supabase, { timeBudgetMs: copilotBudgetMs }).catch((err) => {
        console.warn('[CronChatbotScan] copilot scan failed:', err);
        return false;
      });
    }

    return NextResponse.json({
      ...(chatbotResult ?? chatbotSkipped),
      metaSynced,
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
