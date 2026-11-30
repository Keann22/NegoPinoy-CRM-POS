import type { SupabaseClient } from '@supabase/supabase-js';
import { scanTransferredInquiries } from './chatbot-burst-worker';
import { loadChatbotSettingsAndRules } from './chatbot-settings-service';

/** One scan at most every 2 minutes, however many dashboards are open. */
export const CHATBOT_AUTO_SCAN_INTERVAL_SECONDS = 120;
/** Sales reply to transferred chats hours later (median ~7.7 h, 2026-11-30), so look back a day. */
const AUTO_SCAN_LOOKBACK_HOURS = 24;
/** Keeps one run well inside the 60-second function limit. */
const AUTO_SCAN_MAX_THREADS = 3;
/** Skipping a chat is a few quick reads, so look at many (608 unread chats a day, 2026-11-30). */
const AUTO_SCAN_MAX_CANDIDATES = 40;

export type ChatbotAutoScanResult =
  | { ran: false; reason: 'shadow_off' | 'not_due' }
  | ({ ran: true } & Awaited<ReturnType<typeof scanTransferredInquiries>>);

/**
 * Takes the scan turn if the last scan was over 2 minutes ago. A single UPDATE
 * with the time check in its WHERE, so two dashboards can't both win.
 */
async function claimScanTurn(supabase: SupabaseClient): Promise<boolean> {
  const now = new Date();
  const cutoff = new Date(now.getTime() - CHATBOT_AUTO_SCAN_INTERVAL_SECONDS * 1000).toISOString();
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
 * Shadow mode: drafts replies for chats Meta's AI handed over (nothing is sent
 * while auto-send is off), and pairs earlier drafts with the reply sales sent.
 * Runs from open dashboards, like the Copilot auto-scan (no background job).
 */
export async function runThrottledChatbotScan(supabase: SupabaseClient): Promise<ChatbotAutoScanResult> {
  const { settings } = await loadChatbotSettingsAndRules(supabase);
  if (!settings.shadowScanEnabled) return { ran: false, reason: 'shadow_off' };
  if (!(await claimScanTurn(supabase))) return { ran: false, reason: 'not_due' };

  const result = await scanTransferredInquiries(supabase, {
    maxThreads: AUTO_SCAN_MAX_THREADS,
    maxCandidates: AUTO_SCAN_MAX_CANDIDATES,
    timeBudgetMs: 35_000,
    lookbackHours: AUTO_SCAN_LOOKBACK_HOURS,
  });
  return { ran: true, ...result };
}
