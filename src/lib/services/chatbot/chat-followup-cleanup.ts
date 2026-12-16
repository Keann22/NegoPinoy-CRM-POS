import type { SupabaseClient } from '@supabase/supabase-js';
import { isMetaSystemOrNoise } from './meta-thread-state';

const WINDOW_SAFETY_BUFFER_MS = 30 * 60_000;
const STALE_SENDING_MS = 3 * 60_000;
const PSID_CHUNK_SIZE = 50;

interface CustomerReplyEntry {
  createdAt: string;
  createdAtMs: number;
}

async function fetchRecentCustomerRepliesByPsid(
  supabase: SupabaseClient,
  psids: string[],
  minCreatedAtIso: string
): Promise<Map<string, CustomerReplyEntry[]>> {
  const byPsid = new Map<string, CustomerReplyEntry[]>();
  const unique = Array.from(new Set(psids.filter(Boolean)));
  for (let i = 0; i < unique.length; i += PSID_CHUNK_SIZE) {
    const chunk = unique.slice(i, i + PSID_CHUNK_SIZE);
    const { data } = await supabase
      .from('conversation_logs')
      .select('customer_psid, message_text, created_at')
      .in('customer_psid', chunk)
      .eq('sender_type', 'customer')
      .gt('created_at', minCreatedAtIso)
      .order('created_at', { ascending: true })
      .limit(1000);
    for (const m of data ?? []) {
      if (isMetaSystemOrNoise(m.message_text)) continue;
      const psid = String(m.customer_psid);
      const createdAt = String(m.created_at);
      const createdAtMs = new Date(createdAt).getTime();
      if (!Number.isFinite(createdAtMs)) continue;
      const list = byPsid.get(psid) ?? [];
      list.push({ createdAt, createdAtMs });
      byPsid.set(psid, list);
    }
  }
  return byPsid;
}

/**
 * Closes open follow-ups that are answered or past the 23.5h sendable window,
 * recovers stuck `'sending'` locks, and (when enabled) backfills `replied_at`
 * on sent follow-ups in batched queries.
 */
export async function closeStaleFollowups(
  supabase: SupabaseClient,
  opts: { backfillAttribution?: boolean } = {}
): Promise<{ replied: number; expired: number; recovered: number }> {
  const sendableCutoffIso = new Date(Date.now() + WINDOW_SAFETY_BUFFER_MS).toISOString();
  const { data: expired } = await supabase
    .from('chat_followups')
    .update({ status: 'expired', sending_started_at: null })
    .in('status', ['open', 'sending'])
    .lte('window_closes_at', sendableCutoffIso)
    .select('id');

  // Recover crashed/timed-out 'sending' locks with a delivery_error so auto-send does not blind-retry
  const staleSendingCutoffIso = new Date(Date.now() - STALE_SENDING_MS).toISOString();
  const staleCreatedCutoffIso = new Date(Date.now() - 5 * 60_000).toISOString();
  const { data: recoveredRows } = await supabase
    .from('chat_followups')
    .update({
      status: 'open',
      sending_started_at: null,
      delivery_error: 'Previous send timed out; please check chat before retrying.',
    })
    .eq('status', 'sending')
    .or(`sending_started_at.lt.${staleSendingCutoffIso},and(sending_started_at.is.null,created_at.lt.${staleCreatedCutoffIso})`)
    .select('id');

  const { data: open } = await supabase
    .from('chat_followups')
    .select('id, customer_psid, customer_last_at')
    .eq('status', 'open')
    .limit(200);

  let replied = 0;
  const openRows = open ?? [];
  if (openRows.length > 0) {
    const minLastAt = openRows.reduce(
      (min, r) => (r.customer_last_at < min ? r.customer_last_at : min),
      openRows[0].customer_last_at
    );
    const repliesByPsid = await fetchRecentCustomerRepliesByPsid(
      supabase,
      openRows.map((r) => String(r.customer_psid)),
      minLastAt
    );

    for (const row of openRows) {
      const lastMs = new Date(row.customer_last_at).getTime();
      const hit = (repliesByPsid.get(String(row.customer_psid)) ?? []).find((m) => m.createdAtMs > lastMs);
      if (hit) {
        await supabase
          .from('chat_followups')
          .update({ status: 'replied', replied_at: hit.createdAt })
          .eq('id', row.id)
          .eq('status', 'open');
        replied++;
      }
    }
  }

  if (opts.backfillAttribution !== false) {
    const sentCutoff = new Date(Date.now() - 72 * 3600_000).toISOString();
    const { data: sentRows } = await supabase
      .from('chat_followups')
      .select('id, customer_psid, sent_at')
      .eq('status', 'sent')
      .is('replied_at', null)
      .gte('sent_at', sentCutoff)
      .limit(100);

    const validSent = (sentRows ?? []).filter((r) => Boolean(r.sent_at));
    if (validSent.length > 0) {
      const minSentAt = validSent.reduce(
        (min, r) => (String(r.sent_at) < min ? String(r.sent_at) : min),
        String(validSent[0].sent_at)
      );
      const sentRepliesByPsid = await fetchRecentCustomerRepliesByPsid(
        supabase,
        validSent.map((r) => String(r.customer_psid)),
        minSentAt
      );
      for (const row of validSent) {
        const sentMs = new Date(String(row.sent_at)).getTime();
        const hit = (sentRepliesByPsid.get(String(row.customer_psid)) ?? []).find((m) => m.createdAtMs > sentMs);
        if (hit) {
          await supabase.from('chat_followups').update({ replied_at: hit.createdAt }).eq('id', row.id);
        }
      }
    }
  }

  return {
    replied,
    expired: (expired ?? []).length,
    recovered: (recoveredRows ?? []).length,
  };
}
