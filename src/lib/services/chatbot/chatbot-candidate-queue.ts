import type { SupabaseClient } from '@supabase/supabase-js';

export interface UnprocessedLogRef {
  customer_psid: string;
  sender_type?: string | null;
  created_at: string;
}

export interface CandidateSessionPause {
  psid: string;
  bot_paused?: boolean | null;
  paused_until?: string | null;
}

interface CandidateTiming {
  psid: string;
  waitMs: number;
}

/** Returns true when a session is actively paused by a human or manual toggle. */
export function isCandidateSessionPaused(
  session: CandidateSessionPause | undefined,
  nowMs: number
): boolean {
  if (!session) return false;
  if (Boolean(session.bot_paused)) return true;
  if (!session.paused_until) return false;
  const untilMs = Date.parse(session.paused_until);
  return Number.isFinite(untilMs) && untilMs > nowMs;
}

function parseTimestampMs(iso: string | null | undefined): number {
  if (!iso) return Number.MAX_SAFE_INTEGER;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : Number.MAX_SAFE_INTEGER;
}

/**
 * Orders candidate PSIDs in three tiers:
 * 1. `prioritizePsid` (if provided) so live webhook messages stay instant.
 * 2. Ready threads (`!isCandidateSessionPaused`) sorted oldest-first (FIFO) by earliest
 *    unprocessed customer message timestamp (falling back to earliest unprocessed row).
 * 3. Actively paused threads sorted temporary `paused_until` before permanent `bot_paused`,
 *    then oldest-first (FIFO).
 */
export function orderCandidatePsidsReadyFirstFifo(params: {
  unprocRows: UnprocessedLogRef[];
  sessions: CandidateSessionPause[];
  maxCandidates: number;
  prioritizePsid?: string;
  bypassPause?: boolean;
  nowMs?: number;
}): string[] {
  const nowMs = params.nowMs ?? Date.now();
  const limit = Math.max(0, params.maxCandidates);
  if (limit === 0) return [];

  const timings = new Map<string, { earliestAnyMs: number; earliestCustomerMs: number | null }>();
  for (const row of params.unprocRows) {
    const psid = String(row.customer_psid || '').trim();
    if (!psid) continue;
    const rowMs = parseTimestampMs(row.created_at);
    const prev = timings.get(psid) ?? {
      earliestAnyMs: Number.MAX_SAFE_INTEGER,
      earliestCustomerMs: null,
    };
    if (rowMs < prev.earliestAnyMs) {
      prev.earliestAnyMs = rowMs;
    }
    if (row.sender_type === 'customer') {
      if (prev.earliestCustomerMs === null || rowMs < prev.earliestCustomerMs) {
        prev.earliestCustomerMs = rowMs;
      }
    }
    timings.set(psid, prev);
  }

  const sessionMap = new Map<string, CandidateSessionPause>();
  for (const sess of params.sessions) {
    if (sess.psid) sessionMap.set(sess.psid, sess);
  }

  const prioritized = params.prioritizePsid?.trim() || undefined;
  const ready: CandidateTiming[] = [];
  const paused: CandidateTiming[] = [];

  for (const [psid, t] of timings.entries()) {
    if (prioritized && psid === prioritized) continue;
    const waitMs = t.earliestCustomerMs ?? t.earliestAnyMs;
    const sess = sessionMap.get(psid);
    if (params.bypassPause || !isCandidateSessionPaused(sess, nowMs)) {
      ready.push({ psid, waitMs });
    } else {
      paused.push({ psid, waitMs });
    }
  }

  ready.sort((a, b) => a.waitMs - b.waitMs || a.psid.localeCompare(b.psid));
  paused.sort((a, b) => {
    const aManual = Boolean(sessionMap.get(a.psid)?.bot_paused);
    const bManual = Boolean(sessionMap.get(b.psid)?.bot_paused);
    if (aManual !== bManual) return aManual ? 1 : -1;
    return a.waitMs - b.waitMs || a.psid.localeCompare(b.psid);
  });

  const combined = [
    ...(prioritized ? [prioritized] : []),
    ...ready.map((r) => r.psid),
    ...paused.map((p) => p.psid),
  ];
  return combined.slice(0, limit);
}

/**
 * Loads unprocessed `conversation_logs` oldest-first, batches `chatbot_sessions` pause
 * lookups, and returns PSIDs ordered Ready-First, Oldest-First (FIFO).
 */
export async function loadOrderedCandidatePsids(
  supabase: SupabaseClient,
  params: {
    lookbackIso: string;
    maxCandidates: number;
    prioritizePsid?: string;
    bypassPause?: boolean;
    nowMs?: number;
  }
): Promise<string[]> {
  const { data: unproc, error } = await supabase
    .from('conversation_logs')
    .select('customer_psid, sender_type, created_at')
    .is('chatbot_processed_at', null)
    .gte('created_at', params.lookbackIso)
    .order('created_at', { ascending: true })
    .limit(1000);
  if (error) throw error;

  const unprocRows = (unproc || []) as UnprocessedLogRef[];
  const distinctPsids = Array.from(
    new Set(unprocRows.map((r) => String(r.customer_psid || '').trim()).filter(Boolean))
  );

  const sessions: CandidateSessionPause[] = [];
  if (!params.bypassPause && distinctPsids.length > 0) {
    for (let i = 0; i < distinctPsids.length; i += 200) {
      const chunk = distinctPsids.slice(i, i + 200);
      const { data: sessRows, error: sessErr } = await supabase
        .from('chatbot_sessions')
        .select('psid, bot_paused, paused_until')
        .in('psid', chunk);
      if (sessErr) {
        console.warn('[ChatbotQueue] session pause lookup failed:', sessErr.message);
        continue;
      }
      for (const row of (sessRows || []) as CandidateSessionPause[]) {
        sessions.push(row);
      }
    }
  }

  return orderCandidatePsidsReadyFirstFifo({
    unprocRows,
    sessions,
    maxCandidates: params.maxCandidates,
    prioritizePsid: params.prioritizePsid,
    bypassPause: params.bypassPause,
    nowMs: params.nowMs,
  });
}
