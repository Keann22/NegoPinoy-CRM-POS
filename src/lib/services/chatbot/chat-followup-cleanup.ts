import type { SupabaseClient } from '@supabase/supabase-js';
import {
  clearFalseHumanPauseFromFollowupEcho,
  normalizeFollowupCompareText,
} from './chat-followup-delivery';
import { isMetaSystemOrNoise } from './meta-thread-state';

const WINDOW_SAFETY_BUFFER_MS = 30 * 60_000;
const STALE_SENDING_MS = 3 * 60_000;
const PSID_CHUNK_SIZE = 50;
const UPDATE_CHUNK_SIZE = 15;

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
  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += PSID_CHUNK_SIZE) {
    chunks.push(unique.slice(i, i + PSID_CHUNK_SIZE));
  }
  const results = await Promise.all(
    chunks.map((chunk) =>
      supabase
        .from('conversation_logs')
        .select('customer_psid, message_text, created_at')
        .in('customer_psid', chunk)
        .eq('sender_type', 'customer')
        .gt('created_at', minCreatedAtIso)
        .order('created_at', { ascending: true })
        .limit(1000)
    )
  );
  for (const { data } of results) {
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
 * Reconciles open follow-ups that have a `delivery_error` (e.g. Pancake HTTP 500)
 * whose exact text already echoed back in `conversation_logs`, preventing duplicate
 * sends and clearing false `"Human agent replied"` pauses.
 */
async function reconcileDeliveredErrorFollowups(supabase: SupabaseClient): Promise<void> {
  const { data: failedRows } = await supabase
    .from('chat_followups')
    .select('id, customer_psid, stage, draft, created_at, recommended_product_id, photo_sent')
    .eq('status', 'open')
    .not('delivery_error', 'is', null)
    .limit(50);

  const rows = failedRows ?? [];
  if (rows.length === 0) return;

  const minCreatedAtMs = rows.reduce((min, r) => {
    const ms = Date.parse(String(r.created_at));
    return Number.isFinite(ms) && ms < min ? ms : min;
  }, Date.now());
  const minCutIso = new Date(minCreatedAtMs - 10_000).toISOString();

  const uniquePsids = Array.from(new Set(rows.map((r) => String(r.customer_psid)).filter(Boolean)));
  const agentLogsByPsid = new Map<
    string,
    Array<{ id: string; messageText: string; createdAt: string; createdAtMs: number; metadata: Record<string, unknown> }>
  >();

  const chunks: string[][] = [];
  for (let i = 0; i < uniquePsids.length; i += PSID_CHUNK_SIZE) {
    chunks.push(uniquePsids.slice(i, i + PSID_CHUNK_SIZE));
  }
  const chunkResults = await Promise.all(
    chunks.map((chunk) =>
      supabase
        .from('conversation_logs')
        .select('id, customer_psid, message_text, created_at, metadata')
        .in('customer_psid', chunk)
        .eq('sender_type', 'agent')
        .gte('created_at', minCutIso)
        .order('created_at', { ascending: false })
        .limit(1000)
    )
  );
  for (const { data: agentLogs } of chunkResults) {
    for (const l of agentLogs ?? []) {
      const meta = ((l.metadata as Record<string, unknown> | null) ?? {});
      if (meta.delivery === 'failed') continue;
      const createdAt = String(l.created_at);
      const createdAtMs = Date.parse(createdAt);
      if (!Number.isFinite(createdAtMs)) continue;
      const psid = String(l.customer_psid);
      const list = agentLogsByPsid.get(psid) ?? [];
      list.push({
        id: String(l.id),
        messageText: normalizeFollowupCompareText(l.message_text as string | null),
        createdAt,
        createdAtMs,
        metadata: meta,
      });
      agentLogsByPsid.set(psid, list);
    }
  }

  for (const row of rows) {
    const normDraft = normalizeFollowupCompareText(row.draft as string | null);
    if (!normDraft) continue;
    const rowCreatedMs = Date.parse(String(row.created_at));
    const candidates = agentLogsByPsid.get(String(row.customer_psid)) ?? [];
    const hit = candidates.find(
      (l) => l.messageText === normDraft && (!Number.isFinite(rowCreatedMs) || l.createdAtMs >= rowCreatedMs - 10_000)
    );
    if (!hit) continue;

    const fbMid = typeof hit.metadata.fb_mid === 'string' && hit.metadata.fb_mid.trim() ? hit.metadata.fb_mid.trim() : null;
    await supabase
      .from('conversation_logs')
      .update({
        metadata: {
          ...hit.metadata,
          source: 'crm_followup',
          sent_by_bot: true,
          delivery: 'sent',
          followup_id: row.id,
          stage: row.stage,
          recommended_product_id: row.recommended_product_id ?? null,
          photo_sent: Boolean(row.photo_sent),
        },
        chatbot_processed_at: new Date().toISOString(),
      })
      .eq('id', hit.id);

    await clearFalseHumanPauseFromFollowupEcho(supabase, String(row.customer_psid), hit.createdAt);

    await supabase
      .from('chat_followups')
      .update({
        status: 'sent',
        sent_via: 'pancake_auto',
        sent_at: hit.createdAt,
        pancake_message_id: fbMid,
        answered_by_name: 'CRM Auto Follow-Up',
        answered_at: hit.createdAt,
        delivery_error: null,
        sending_started_at: null,
      })
      .eq('id', row.id)
      .eq('status', 'open');
  }
}

/**
 * Closes open follow-ups that are answered or past the 23.5h sendable window,
 * recovers stuck `'sending'` locks, reconciles delayed HTTP-5xx echoes, and
 * (when enabled) backfills `replied_at` on sent follow-ups in batched queries.
 */
export async function closeStaleFollowups(
  supabase: SupabaseClient,
  opts: { backfillAttribution?: boolean } = {}
): Promise<{ replied: number; expired: number; recovered: number }> {
  await reconcileDeliveredErrorFollowups(supabase);

  const sendableCutoffIso = new Date(Date.now() + WINDOW_SAFETY_BUFFER_MS).toISOString();
  // Recover crashed/timed-out 'sending' locks with a delivery_error so auto-send does not blind-retry
  const staleSendingCutoffIso = new Date(Date.now() - STALE_SENDING_MS).toISOString();
  const staleCreatedCutoffIso = new Date(Date.now() - 5 * 60_000).toISOString();
  const [{ data: expired }, { data: recoveredRows }] = await Promise.all([
    supabase
      .from('chat_followups')
      .update({ status: 'expired', sending_started_at: null })
      .in('status', ['open', 'sending'])
      .lte('window_closes_at', sendableCutoffIso)
      .select('id'),
    supabase
      .from('chat_followups')
      .update({
        status: 'open',
        sending_started_at: null,
        delivery_error: 'Previous send timed out; please check chat before retrying.',
      })
      .eq('status', 'sending')
      .gt('window_closes_at', sendableCutoffIso)
      .or(`sending_started_at.lt.${staleSendingCutoffIso},and(sending_started_at.is.null,created_at.lt.${staleCreatedCutoffIso})`)
      .select('id'),
  ]);

  const shouldBackfill = opts.backfillAttribution !== false;
  const sentCutoff = new Date(Date.now() - 72 * 3600_000).toISOString();
  const [{ data: open }, sentRes] = await Promise.all([
    supabase
      .from('chat_followups')
      .select('id, customer_psid, customer_last_at')
      .eq('status', 'open')
      .limit(200),
    shouldBackfill
      ? supabase
          .from('chat_followups')
          .select('id, customer_psid, sent_at')
          .eq('status', 'sent')
          .is('replied_at', null)
          .gte('sent_at', sentCutoff)
          .limit(100)
      : Promise.resolve({ data: [] as Array<{ id: string; customer_psid: string; sent_at: string | null }> }),
  ]);

  const openRows = open ?? [];
  const validSent = (sentRes.data ?? []).filter((r) => Boolean(r.sent_at));
  const minLastAt = openRows.length > 0
    ? openRows.reduce((min, r) => (r.customer_last_at < min ? r.customer_last_at : min), openRows[0].customer_last_at)
    : null;
  const minSentAt = validSent.length > 0
    ? validSent.reduce((min, r) => (String(r.sent_at) < min ? String(r.sent_at) : min), String(validSent[0].sent_at))
    : null;

  const [openRepliesByPsid, sentRepliesByPsid] = await Promise.all([
    minLastAt
      ? fetchRecentCustomerRepliesByPsid(supabase, openRows.map((r) => String(r.customer_psid)), minLastAt)
      : Promise.resolve(new Map<string, CustomerReplyEntry[]>()),
    minSentAt
      ? fetchRecentCustomerRepliesByPsid(supabase, validSent.map((r) => String(r.customer_psid)), minSentAt)
      : Promise.resolve(new Map<string, CustomerReplyEntry[]>()),
  ]);

  const openUpdateTasks: Array<() => PromiseLike<{ error?: { message: string } | null }>> = [];
  for (const row of openRows) {
    const lastMs = new Date(row.customer_last_at).getTime();
    const hit = (openRepliesByPsid.get(String(row.customer_psid)) ?? []).find((m) => m.createdAtMs > lastMs);
    if (hit) {
      openUpdateTasks.push(() =>
        supabase
          .from('chat_followups')
          .update({ status: 'replied', replied_at: hit.createdAt })
          .eq('id', row.id)
          .eq('status', 'open')
      );
    }
  }
  const sentUpdateTasks: Array<() => PromiseLike<{ error?: { message: string } | null }>> = [];
  for (const row of validSent) {
    const sentMs = new Date(String(row.sent_at)).getTime();
    const hit = (sentRepliesByPsid.get(String(row.customer_psid)) ?? []).find((m) => m.createdAtMs > sentMs);
    if (hit) {
      sentUpdateTasks.push(() =>
        supabase.from('chat_followups').update({ replied_at: hit.createdAt }).eq('id', row.id)
      );
    }
  }
  let replied = 0;
  for (let i = 0; i < openUpdateTasks.length; i += UPDATE_CHUNK_SIZE) {
    const results = await Promise.all(openUpdateTasks.slice(i, i + UPDATE_CHUNK_SIZE).map((run) => run()));
    for (const res of results) {
      if (res.error) {
        console.warn('[FollowupCleanup] mark replied failed:', res.error.message);
      } else {
        replied++;
      }
    }
  }
  for (let i = 0; i < sentUpdateTasks.length; i += UPDATE_CHUNK_SIZE) {
    const results = await Promise.all(sentUpdateTasks.slice(i, i + UPDATE_CHUNK_SIZE).map((run) => run()));
    for (const res of results) {
      if (res.error) {
        console.warn('[FollowupCleanup] backfill replied_at failed:', res.error.message);
      }
    }
  }

  return {
    replied,
    expired: (expired ?? []).length,
    recovered: (recoveredRows ?? []).length,
  };
}
