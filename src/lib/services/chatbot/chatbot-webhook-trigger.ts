import type { SupabaseClient } from '@supabase/supabase-js';
import { acquireScanLeaseWithWait, releaseScanLease } from './chatbot-auto-scan';
import { scanTransferredInquiries } from './chatbot-burst-worker';
import { loadChatbotSettingsAndRules } from './chatbot-settings-service';
import { runThrottledAutoScan } from '@/lib/services/messenger-ai/messenger-copilot-service';

export interface SkipRealtimeTriggerArgs {
  latestProcessedAt?: string | null;
  latestFbMid?: string | null;
  latestCreatedAt?: string | null;
  triggerMessageId?: string | null;
  triggerCreatedAt?: string | null;
}

export interface RealtimeWaitPlan {
  skipReason: 'quiet_window_too_long' | null;
  waitMs: number;
  quietGraceSeconds: number;
  scanTimeBudgetMs: number;
  leaseWaitMs: number;
}

/**
 * Pure timing helper for real-time webhook triggers so `waitMs / 1000 + quietGraceSeconds`
 * always covers `quietWindowSeconds` (up to 45s) without starving the 60s function budget.
 */
export function computeRealtimeWaitPlan(quietWindowSeconds: number): RealtimeWaitPlan {
  if (quietWindowSeconds > 45) {
    return {
      skipReason: 'quiet_window_too_long',
      waitMs: 0,
      quietGraceSeconds: 2,
      scanTimeBudgetMs: 0,
      leaseWaitMs: 0,
    };
  }
  const effectiveQuiet = Math.max(0, Math.floor(Number.isFinite(quietWindowSeconds) ? quietWindowSeconds : 0));
  if (effectiveQuiet === 0) {
    return {
      skipReason: null,
      waitMs: 0,
      quietGraceSeconds: 2,
      scanTimeBudgetMs: 42_000,
      leaseWaitMs: 35_000,
    };
  }
  const waitSec = Math.min(effectiveQuiet, 30);
  const waitMs = waitSec * 1000 + 500;
  const quietGraceSeconds = Math.max(2, effectiveQuiet - waitSec + 2);
  return {
    skipReason: null,
    waitMs,
    quietGraceSeconds,
    scanTimeBudgetMs: Math.max(8_000, 48_000 - waitMs),
    leaseWaitMs: Math.max(4_000, 40_000 - waitMs),
  };
}

/**
 * Pure guard: returns a skip reason when a real-time webhook trigger has already
 * been processed or superseded by a newer customer message in the same thread.
 */
export function shouldSkipRealtimeTrigger(args: SkipRealtimeTriggerArgs): string | null {
  if (args.latestProcessedAt) return 'already_processed';
  if (args.triggerMessageId && typeof args.latestFbMid === 'string' && args.latestFbMid) {
    return args.latestFbMid !== args.triggerMessageId ? 'superseded_by_newer_mid' : null;
  }
  if (args.triggerCreatedAt && args.latestCreatedAt) {
    const latestMs = new Date(args.latestCreatedAt).getTime();
    const triggerMs = new Date(args.triggerCreatedAt).getTime();
    if (Number.isFinite(latestMs) && Number.isFinite(triggerMs) && latestMs > triggerMs) {
      return 'superseded_by_newer_timestamp';
    }
  }
  return null;
}

/**
 * Shared real-time webhook trigger for both Pancake and Meta webhooks.
 * Waits out the configured quiet window, acquires the scan lease with brief
 * retry, scans the prioritized thread, and triggers a throttled Copilot scan.
 */
export async function runRealtimeChatbotTrigger(
  supabase: SupabaseClient,
  input: {
    psid: string;
    messageId?: string | null;
    createdAt?: string | null;
    source: 'pancake_webhook' | 'meta_webhook';
  }
): Promise<{ skipped?: string; ran?: boolean }> {
  const triggerStartedAt = Date.now();
  try {
    const { settings } = await loadChatbotSettingsAndRules(supabase);
    if (!settings.shadowScanEnabled && !settings.autoSendEnabled) {
      return { skipped: 'disabled' };
    }
    const plan = computeRealtimeWaitPlan(settings.quietWindowSeconds);
    if (plan.skipReason) {
      return { skipped: plan.skipReason };
    }

    if (plan.waitMs > 0) {
      await new Promise((r) => setTimeout(r, plan.waitMs));
    }

    const { data: latest } = await supabase
      .from('conversation_logs')
      .select('id, created_at, metadata, chatbot_processed_at')
      .eq('customer_psid', input.psid)
      .eq('sender_type', 'customer')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const latestMid = (latest?.metadata as Record<string, unknown> | null)?.fb_mid;
    const skipReason = shouldSkipRealtimeTrigger({
      latestProcessedAt: latest?.chatbot_processed_at ? String(latest.chatbot_processed_at) : null,
      latestFbMid: typeof latestMid === 'string' ? latestMid : null,
      latestCreatedAt: latest?.created_at ? String(latest.created_at) : null,
      triggerMessageId: input.messageId ?? null,
      triggerCreatedAt: input.createdAt ?? null,
    });
    if (skipReason) {
      return { skipped: skipReason };
    }

    const lease = await acquireScanLeaseWithWait(supabase, 45, plan.leaseWaitMs, 2_500);
    if (!lease) {
      return { skipped: 'lease_busy' };
    }

    try {
      if (latest?.id) {
        const { data: recheck } = await supabase
          .from('conversation_logs')
          .select('chatbot_processed_at')
          .eq('id', latest.id)
          .maybeSingle();
        if (recheck?.chatbot_processed_at) {
          return { skipped: 'already_processed_after_wait' };
        }
      }

      await scanTransferredInquiries(supabase, {
        maxThreads: 4,
        maxCandidates: 20,
        timeBudgetMs: plan.scanTimeBudgetMs,
        prioritizePsid: input.psid,
        quietGraceSeconds: plan.quietGraceSeconds,
      });

      return { ran: true };
    } finally {
      await releaseScanLease(supabase, lease);
    }
  } finally {
    const remainingForCopilot = 50_000 - (Date.now() - triggerStartedAt);
    if (remainingForCopilot >= 22_000) {
      await runThrottledAutoScan(supabase, {
        timeBudgetMs: Math.min(10_000, remainingForCopilot - 8_000),
      }).catch((err) => {
        console.error(`[${input.source}] Copilot auto-scan failed:`, err);
      });
    }
  }
}
