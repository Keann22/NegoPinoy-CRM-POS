import type { SupabaseClient } from '@supabase/supabase-js';
import { scanTransferredInquiries } from './chatbot-burst-worker';
import { loadChatbotSettingsAndRules } from './chatbot-settings-service';

/** One scan at most every 2 minutes, however many dashboards are open. */
export const CHATBOT_AUTO_SCAN_INTERVAL_SECONDS = 120;
/** Sales reply to transferred chats hours later (median ~7.7 h, 2026-11-30), so look back a day. */
const AUTO_SCAN_LOOKBACK_HOURS = 24;
/** Keeps one run well inside the 60-second function limit. */
const AUTO_SCAN_MAX_THREADS = 5;
/** Skipping a chat is a few quick reads, so look at many (608 unread chats a day, 2026-11-30). */
const AUTO_SCAN_MAX_CANDIDATES = 40;

export type ChatbotAutoScanResult =
  | { ran: false; reason: 'shadow_off' | 'not_due' }
  | ({ ran: true } & Awaited<ReturnType<typeof scanTransferredInquiries>>);

/**
 * Takes the scan turn if the last scan was over `intervalSeconds` ago. A single UPDATE
 * with the time check in its WHERE, so two dashboards can't both win.
 */
export async function claimScanTurn(
  supabase: SupabaseClient,
  intervalSeconds = CHATBOT_AUTO_SCAN_INTERVAL_SECONDS
): Promise<boolean> {
  const now = new Date();
  const cutoff = new Date(now.getTime() - intervalSeconds * 1000).toISOString();
  const { data, error } = await supabase
    .from('chatbot_settings')
    .update({ last_auto_scan_at: now.toISOString() })
    .eq('id', 1)
    .or(`last_auto_scan_at.is.null,last_auto_scan_at.lt."${cutoff}"`)
    .select('id');
  if (error) {
    console.warn('[ChatbotAutoScan] claim failed:', error.message);
    return false;
  }
  return (data || []).length > 0;
}

/**
 * Acquires a short-lived in-flight scan lease (`scan_lease_until`) so concurrent
 * webhook, cron, and dashboard triggers never scan the same threads simultaneously.
 * Falls back to `claimScanTurn` if the `scan_lease_until` column is not yet migrated.
 */
export async function acquireScanLease(
  supabase: SupabaseClient,
  leaseSeconds = 65
): Promise<string | null> {
  const now = new Date();
  const nowIso = now.toISOString();
  const leaseUntil = new Date(now.getTime() + leaseSeconds * 1000).toISOString();
  const { data, error } = await supabase
    .from('chatbot_settings')
    .update({ scan_lease_until: leaseUntil })
    .eq('id', 1)
    .or(`scan_lease_until.is.null,scan_lease_until.lt."${nowIso}"`)
    .select('id');

  if (error) {
    if (error.code === '42703' || error.message.includes('scan_lease_until')) {
      const won = await claimScanTurn(supabase, leaseSeconds);
      return won ? 'fallback' : null;
    }
    console.warn('[ChatbotAutoScan] lease failed:', error.message);
    return null;
  }
  return (data || []).length > 0 ? leaseUntil : null;
}

export async function releaseScanLease(
  supabase: SupabaseClient,
  leaseToken: string | null
): Promise<void> {
  if (!leaseToken || leaseToken === 'fallback') return;
  const { error } = await supabase
    .from('chatbot_settings')
    .update({ scan_lease_until: null })
    .eq('id', 1)
    .eq('scan_lease_until', leaseToken);
  if (error) {
    console.warn('[ChatbotAutoScan] lease release warning:', error.message);
  }
}

/**
 * Retries `acquireScanLease` for up to `maxWaitMs` so concurrent webhook bursts
 * wait briefly instead of dropping a second customer's message at night or on Sundays.
 */
export async function acquireScanLeaseWithWait(
  supabase: SupabaseClient,
  leaseSeconds = 45,
  maxWaitMs = 18_000,
  pollMs = 2_500
): Promise<string | null> {
  const deadline = Date.now() + Math.max(0, maxWaitMs);
  while (true) {
    const lease = await acquireScanLease(supabase, leaseSeconds);
    if (lease) return lease;
    const remaining = deadline - Date.now();
    if (remaining <= 0) return null;
    await new Promise((r) => setTimeout(r, Math.min(pollMs, remaining)));
  }
}

/**
 * Shadow mode: drafts replies for chats Meta's AI handed over (nothing is sent
 * while auto-send is off), and pairs earlier drafts with the reply sales sent.
 * Runs from open dashboards, like the Copilot auto-scan (no background job).
 */
export async function runThrottledChatbotScan(supabase: SupabaseClient): Promise<ChatbotAutoScanResult> {
  const { settings } = await loadChatbotSettingsAndRules(supabase);
  if (!settings.shadowScanEnabled && !settings.autoSendEnabled) return { ran: false, reason: 'shadow_off' };

  if (
    settings.lastAutoScanAt &&
    Date.now() - new Date(settings.lastAutoScanAt).getTime() < CHATBOT_AUTO_SCAN_INTERVAL_SECONDS * 1000
  ) {
    return { ran: false, reason: 'not_due' };
  }

  const lease = await acquireScanLease(supabase, 65);
  if (!lease) return { ran: false, reason: 'not_due' };

  try {
    if (lease !== 'fallback' && !(await claimScanTurn(supabase))) {
      return { ran: false, reason: 'not_due' };
    }

    const result = await scanTransferredInquiries(supabase, {
      maxThreads: AUTO_SCAN_MAX_THREADS,
      maxCandidates: AUTO_SCAN_MAX_CANDIDATES,
      timeBudgetMs: 35_000,
      lookbackHours: AUTO_SCAN_LOOKBACK_HOURS,
    });
    return { ran: true, ...result };
  } finally {
    await releaseScanLease(supabase, lease);
  }
}
