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

/**
 * Pure guard: returns a skip reason when a real-time webhook trigger has already
 * been processed or superseded by a newer customer message in the same thread.
 */
export function shouldSkipRealtimeTrigger(args: SkipRealtimeTriggerArgs): string | null {
  if (args.latestProcessedAt) return 'already_processed';
  if (
    args.triggerMessageId &&
    typeof args.latestFbMid === 'string' &&
    args.latestFbMid &&
    args.latestFbMid !== args.triggerMessageId
  ) {
    return 'superseded_by_newer_mid';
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
  let waitMs = 0;
  try {
    const { settings } = await loadChatbotSettingsAndRules(supabase);
    if (!settings.shadowScanEnabled && !settings.autoSendEnabled) {
      return { skipped: 'disabled' };
    }
    if (settings.quietWindowSeconds > 45) {
      return { skipped: 'quiet_window_too_long' };
    }

    waitMs =
      Math.min(Math.max(settings.quietWindowSeconds, 0), 25) * 1000 +
      (settings.quietWindowSeconds > 0 ? 500 : 0);
    if (waitMs > 0) {
      await new Promise((r) => setTimeout(r, waitMs));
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

    const lease = await acquireScanLeaseWithWait(
      supabase,
      45,
      Math.max(4_000, 35_000 - waitMs),
      2_500
    );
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
        timeBudgetMs: Math.max(8_000, 45_000 - waitMs),
        prioritizePsid: input.psid,
        quietGraceSeconds: 2,
      });

      await supabase
        .from('chatbot_settings')
        .update({ last_auto_scan_at: new Date().toISOString() })
        .eq('id', 1);

      return { ran: true };
    } finally {
      await releaseScanLease(supabase, lease);
    }
  } finally {
    await runThrottledAutoScan(supabase).catch((err) => {
      console.error(`[${input.source}] Copilot auto-scan failed:`, err);
    });
  }
}
