import type { SupabaseClient } from '@supabase/supabase-js';
import type { ChatFollowupStage } from '@/types/chat-followups.types';
import { people, type Person } from '@/lib/services/staff-tasks/task-people';
import {
  BLOCKING_FOLLOWUP_ACTION_TYPES,
  isBlockingFollowupActionType,
} from './chat-followup-guards';
import { followupDueAt, isFollowupSeriesClosed, WINDOW_MS } from './chat-followup-rules';
import { parsePendingHandoff, prunePendingHandoff } from './chatbot-pending-handoff';
import { isExplicitSessionPause, type ThreadLogRow } from './meta-thread-state';

export interface FollowupCandidateInput {
  customer_psid: string;
  customer_name: string | null;
  last_customer_at: string;
}

export interface ExistingFollowupRow {
  id: string;
  customer_psid: string;
  customer_last_at: string;
  stage: ChatFollowupStage;
  status: string;
  due_at: string;
  sent_at: string | null;
}

export interface PreloadedCustomerOwner {
  id: string;
  psid: string;
  assigned_agent_id: string | null;
  assigned_agent_name: string | null;
}

export interface PreloadedFollowupBatch {
  activeCandidates: FollowupCandidateInput[];
  existingByKey: Map<string, ExistingFollowupRow[]>;
  safetyChecked: boolean;
  blockedPsids: Set<string>;
  customersChecked: boolean;
  ordersChecked: boolean;
  orderedPsids: Set<string>;
  customerByPsid: Map<string, PreloadedCustomerOwner>;
  salesPeople: Person[];
}

const CHUNK_SIZE = 100;
const OPEN_CARD_LOOKBACK_MS = 72 * 3600_000;
const ORDER_PRE_BUFFER_MS = 2 * 3600_000;

export function followupCandidateKey(psid: string, lastMs: number): string {
  return `${psid}::${lastMs}`;
}

function chunkItems<T>(items: T[], size = CHUNK_SIZE): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

/**
 * Cheap pure gate that skips candidates whose next follow-up stage cannot
 * possibly be due yet based on existing stage timestamps, without loading logs.
 */
export function couldAnyStageBeDueNow(
  rows: ExistingFollowupRow[],
  lastMs: number,
  stage3Enabled: boolean,
  nowMs = Date.now()
): boolean {
  if (!Number.isFinite(lastMs) || isFollowupSeriesClosed(rows, stage3Enabled)) return false;
  const s1 = rows.find((r) => r.stage === 1);
  if (!s1) {
    const d1Ready = followupDueAt(1, lastMs, { reason: 'ready' });
    const d1Asked = followupDueAt(1, lastMs, { reason: 'asked' });
    if ((d1Ready != null && nowMs >= d1Ready) || (d1Asked != null && nowMs >= d1Asked)) return true;
    if (d1Ready == null || d1Asked == null) {
      const d2Ready = d1Ready == null ? followupDueAt(2, lastMs, { reason: 'ready' }) : null;
      const d2Asked = d1Asked == null ? followupDueAt(2, lastMs, { reason: 'asked' }) : null;
      return (d2Ready != null && nowMs >= d2Ready) || (d2Asked != null && nowMs >= d2Asked);
    }
    return false;
  }

  const s2 = rows.find((r) => r.stage === 2);
  if (!s2) {
    const s1Ref = s1.sent_at || s1.due_at;
    const s1RefMs = s1Ref ? Date.parse(s1Ref) : NaN;
    const prevStageAtMs = Number.isFinite(s1RefMs) ? s1RefMs : null;
    const d2Ready = followupDueAt(2, lastMs, { reason: 'ready', prevStageAtMs });
    const d2Asked = followupDueAt(2, lastMs, { reason: 'asked', prevStageAtMs });
    return (d2Ready != null && nowMs >= d2Ready) || (d2Asked != null && nowMs >= d2Asked);
  }

  if (!stage3Enabled || rows.some((r) => r.stage === 3)) return false;
  const s2Ref = s2.sent_at || s2.due_at;
  const s2RefMs = s2Ref ? Date.parse(s2Ref) : NaN;
  const prevStageAtMs = Number.isFinite(s2RefMs) ? s2RefMs : null;
  const d3 = followupDueAt(3, lastMs, { reason: 'ready', prevStageAtMs });
  return d3 != null && nowMs >= d3;
}

/**
 * Extracts the latest Meta assignee from already-fetched chronological logs
 * (newest-first scan), avoiding an extra conversation_logs query per candidate.
 */
export function extractLatestMetaAssigneeFromLogs(chron: ThreadLogRow[]): string | null {
  for (let i = chron.length - 1; i >= 0; i--) {
    const txt = String(chron[i]?.message_text || '');
    const mAuto = txt.match(/This chat was assigned to (.+?) through an automation/i);
    if (mAuto) return mAuto[1].trim();
    const mManual = txt.match(/^.+? assigned this conversation to (.+?)\.?$/i);
    if (mManual) return mManual[1].trim();
  }
  return null;
}

/**
 * Bulk-preloads existing follow-ups, safety blocks (pauses / open cards / pending
 * handoffs), recent orders, customer owners, and sales staff in parallel batches.
 */
export async function preloadFollowupBatch(
  supabase: SupabaseClient,
  candidates: FollowupCandidateInput[],
  opts: { stage3Enabled: boolean; dryRun?: boolean; nowMs?: number }
): Promise<PreloadedFollowupBatch> {
  const nowMs = opts.nowMs ?? Date.now();
  const existingByKey = new Map<string, ExistingFollowupRow[]>();
  const allPsids = Array.from(new Set(candidates.map((c) => c.customer_psid)));
  const minExistingAtIso = new Date(nowMs - WINDOW_MS - 3600_000).toISOString();

  const existingResults = await Promise.all(
    chunkItems(allPsids).map((chunk) =>
      supabase
        .from('chat_followups')
        .select('id, customer_psid, customer_last_at, stage, status, due_at, sent_at')
        .in('customer_psid', chunk)
        .gte('customer_last_at', minExistingAtIso)
        .limit(1000)
    )
  );
  const existingErr = existingResults.find((r) => r.error)?.error;
  if (existingErr) {
    throw new Error(`Follow-up preload existing query failed: ${existingErr.message}`);
  }
  for (const { data } of existingResults) {
    for (const r of (data ?? []) as ExistingFollowupRow[]) {
      const key = followupCandidateKey(r.customer_psid, new Date(r.customer_last_at).getTime());
      const list = existingByKey.get(key) ?? [];
      list.push(r);
      existingByKey.set(key, list);
    }
  }

  const activeCandidates = candidates.filter((c) => {
    const lastMs = new Date(c.last_customer_at).getTime();
    const rows = existingByKey.get(followupCandidateKey(c.customer_psid, lastMs)) ?? [];
    if (isFollowupSeriesClosed(rows, opts.stage3Enabled)) return false;
    return opts.dryRun ? true : couldAnyStageBeDueNow(rows, lastMs, opts.stage3Enabled, nowMs);
  });

  if (activeCandidates.length === 0) {
    return {
      activeCandidates: [],
      existingByKey,
      safetyChecked: true,
      blockedPsids: new Set(),
      customersChecked: true,
      ordersChecked: true,
      orderedPsids: new Set(),
      customerByPsid: new Map(),
      salesPeople: [],
    };
  }

  const activePsids = Array.from(new Set(activeCandidates.map((c) => c.customer_psid)));
  const lastMsByPsid = new Map<string, number>();
  let minLastMs = Infinity;
  for (const c of activeCandidates) {
    const ms = new Date(c.last_customer_at).getTime();
    if (Number.isFinite(ms)) {
      if (ms < minLastMs) minLastMs = ms;
      const prev = lastMsByPsid.get(c.customer_psid);
      if (prev === undefined || ms < prev) lastMsByPsid.set(c.customer_psid, ms);
    }
  }
  const minOrderSinceIso = new Date((Number.isFinite(minLastMs) ? minLastMs : nowMs) - ORDER_PRE_BUFFER_MS).toISOString();
  const cardSinceIso = new Date(nowMs - OPEN_CARD_LOOKBACK_MS).toISOString();
  const psidChunks = chunkItems(activePsids);

  const [sessResults, cardResults, webOrderResults, customerResults, allPeople] = await Promise.all([
    Promise.all(
      psidChunks.map((chunk) =>
        supabase
          .from('chatbot_sessions')
          .select('psid, bot_paused, paused_until, paused_reason, pending_handoff_json')
          .in('psid', chunk)
      )
    ),
    Promise.all(
      psidChunks.map((chunk) =>
        supabase
          .from('messenger_ai_actions')
          .select('psid, action_type')
          .in('psid', chunk)
          .eq('status', 'pending_confirm')
          .gte('created_at', cardSinceIso)
          .in('action_type', [...BLOCKING_FOLLOWUP_ACTION_TYPES])
      )
    ),
    Promise.all(
      psidChunks.map((chunk) =>
        supabase
          .from('messenger_shop_orders')
          .select('psid, created_at')
          .in('psid', chunk)
          .neq('status', 'cancelled')
          .gte('created_at', minOrderSinceIso)
      )
    ),
    Promise.all(
      psidChunks.map((chunk) =>
        supabase
          .from('customers')
          .select('id, psid, assigned_agent_id, assigned_agent_name')
          .in('psid', chunk)
      )
    ),
    people(supabase),
  ]);

  const safetyErr = sessResults.find((r) => r.error)?.error ?? cardResults.find((r) => r.error)?.error;
  let safetyChecked = true;
  const blockedPsids = new Set<string>();
  if (safetyErr) {
    console.warn('[FollowupPrefilter] safety batch query failed:', safetyErr.message);
    safetyChecked = false;
  } else {
    for (const { data } of sessResults) {
      for (const s of data ?? []) {
        const psid = String(s.psid);
        if (
          isExplicitSessionPause({
            botPaused: s.bot_paused,
            pausedUntil: s.paused_until,
            pausedReason: s.paused_reason as string | null,
          })
        ) {
          blockedPsids.add(psid);
          continue;
        }
        if (prunePendingHandoff(parsePendingHandoff(s.pending_handoff_json))) {
          blockedPsids.add(psid);
        }
      }
    }
    for (const { data } of cardResults) {
      for (const card of data ?? []) {
        if (isBlockingFollowupActionType(card.action_type as string | null)) {
          blockedPsids.add(String(card.psid));
        }
      }
    }
  }

  const customerErr = customerResults.find((r) => r.error)?.error;
  const customersChecked = !customerErr;
  if (customerErr) {
    console.warn('[FollowupPrefilter] customer batch query failed:', customerErr.message);
  }
  const customerByPsid = new Map<string, PreloadedCustomerOwner>();
  const psidByCustomerId = new Map<string, string>();
  const customerIds: string[] = [];
  for (const { data } of customerResults) {
    for (const row of data ?? []) {
      if (!row.psid) continue;
      const psid = String(row.psid);
      const id = String(row.id);
      psidByCustomerId.set(id, psid);
      customerIds.push(id);
      const prev = customerByPsid.get(psid);
      if (!prev || (!prev.assigned_agent_id && row.assigned_agent_id)) {
        customerByPsid.set(psid, {
          id,
          psid,
          assigned_agent_id: row.assigned_agent_id ? String(row.assigned_agent_id) : null,
          assigned_agent_name: row.assigned_agent_name ? String(row.assigned_agent_name) : null,
        });
      }
    }
  }

  const posOrderResults = customerIds.length > 0
    ? await Promise.all(
        chunkItems(customerIds).map((chunk) =>
          supabase
            .from('orders')
            .select('customer_id, status, created_at')
            .in('customer_id', chunk)
            .gte('created_at', minOrderSinceIso)
        )
      )
    : [];

  const orderErr =
    webOrderResults.find((r) => r.error)?.error ??
    customerErr ??
    posOrderResults.find((r) => r.error)?.error;
  let ordersChecked = true;
  const orderedPsids = new Set<string>();
  if (orderErr) {
    console.warn('[FollowupPrefilter] order batch query failed:', orderErr.message);
    ordersChecked = false;
  } else {
    const markIfOrderedSince = (psid: string, createdAt: unknown) => {
      const orderMs = Date.parse(String(createdAt || ''));
      const refMs = lastMsByPsid.get(psid);
      if (Number.isFinite(orderMs) && refMs !== undefined && orderMs >= refMs - ORDER_PRE_BUFFER_MS) {
        orderedPsids.add(psid);
      }
    };
    for (const { data } of webOrderResults) {
      for (const wo of data ?? []) {
        if (wo.psid) markIfOrderedSince(String(wo.psid), wo.created_at);
      }
    }
    for (const { data } of posOrderResults) {
      for (const o of data ?? []) {
        if (/cancel/i.test(String(o.status || ''))) continue;
        const psid = psidByCustomerId.get(String(o.customer_id));
        if (psid) markIfOrderedSince(psid, o.created_at);
      }
    }
  }

  const salesPeople = allPeople.filter((p) => p.roles.some((r) => r.toLowerCase() === 'sales'));
  return {
    activeCandidates,
    existingByKey,
    safetyChecked,
    blockedPsids,
    customersChecked,
    ordersChecked,
    orderedPsids,
    customerByPsid,
    salesPeople,
  };
}

/** Fetches up to 45 recent logs per PSID in parallel and returns them chronologically. */
export async function fetchCandidateLogsBatch(
  supabase: SupabaseClient,
  psids: string[]
): Promise<Map<string, ThreadLogRow[]>> {
  const byPsid = new Map<string, ThreadLogRow[]>();
  if (psids.length === 0) return byPsid;
  const nowIso = new Date().toISOString();
  const results = await Promise.all(
    psids.map(async (psid) => {
      const { data, error } = await supabase
        .from('conversation_logs')
        .select('id, sender_type, message_text, created_at, metadata')
        .eq('customer_psid', psid)
        .lte('created_at', nowIso)
        .order('created_at', { ascending: false })
        .limit(45);
      if (error) {
        console.warn('[FollowupPrefilter] log batch fetch failed:', psid.slice(-4), error.message);
      }
      return { psid, chron: ((data ?? []) as ThreadLogRow[]).reverse() };
    })
  );
  for (const { psid, chron } of results) {
    byPsid.set(psid, chron);
  }
  return byPsid;
}
