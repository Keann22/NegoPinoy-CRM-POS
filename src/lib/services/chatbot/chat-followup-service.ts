import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  ChatFollowup,
  ChatFollowupAnswer,
  ChatFollowupReason,
  ChatFollowupSentVia,
  ChatFollowupStage,
  FollowupPerformanceSummary,
  FollowupRecommendationAngle,
  FollowupStageMetrics,
} from '@/types/chat-followups.types';
import { closeStaleFollowups, runFollowupScan } from './chat-followup-scan';

/** Follow-up pop-up & attribution service (Option A 3-stage cadence). */

export interface FollowupCaller {
  id: string;
  name: string;
  isSales: boolean;
  isManagement?: boolean;
}

const FOLLOWUP_SELECT =
  'id, customer_psid, customer_name, stage, customer_last_at, window_closes_at, due_at, meta_agent_name, assigned_user_ids, reason, customer_said, draft, recommended_product_id, recommended_product_name, recommended_product_price, recommended_image_url, recommendation_angle, sent_via, sent_at, photo_sent, delivery_error';

/** Due follow-ups visible to this caller: assigned to them, or unassigned for Sales/Management. */
export function canCallerSeeDueFollowup(
  assignedUserIds: readonly string[],
  caller: Pick<FollowupCaller, 'id' | 'isSales' | 'isManagement'>
): boolean {
  return (
    assignedUserIds.includes(caller.id) ||
    (assignedUserIds.length === 0 && (caller.isSales || Boolean(caller.isManagement)))
  );
}

/** Due follow-ups for this person: their own chats + unassigned ones for sales/management. */
export async function listDueFollowups(
  supabase: SupabaseClient,
  caller: FollowupCaller,
  opts: { autoSendActive?: boolean } = {}
): Promise<ChatFollowup[]> {
  await closeStaleFollowups(supabase, { backfillAttribution: false });
  const nowIso = new Date().toISOString();
  const sendableCutoffIso = new Date(Date.now() + 30 * 60_000).toISOString();
  let query = supabase
    .from('chat_followups')
    .select(FOLLOWUP_SELECT)
    .eq('status', 'open')
    .lte('due_at', nowIso)
    .gt('window_closes_at', sendableCutoffIso);
  if (opts.autoSendActive) {
    query = query.not('delivery_error', 'is', null);
  }
  const { data, error } = await query.order('window_closes_at', { ascending: true }).limit(30);
  if (error) throw error;
  return (data ?? [])
    .filter((r) => canCallerSeeDueFollowup((r.assigned_user_ids as string[] | null) ?? [], caller))
    .map((r) => ({
      id: String(r.id),
      customerPsid: String(r.customer_psid),
      customerName: r.customer_name ? String(r.customer_name) : null,
      stage: Number(r.stage) as ChatFollowupStage,
      customerLastAt: String(r.customer_last_at),
      windowClosesAt: String(r.window_closes_at),
      dueAt: String(r.due_at),
      metaAgentName: r.meta_agent_name ? String(r.meta_agent_name) : null,
      assignedToMe: ((r.assigned_user_ids as string[] | null) ?? []).includes(caller.id),
      reason: String(r.reason) as ChatFollowupReason,
      customerSaid: String(r.customer_said || ''),
      draft: String(r.draft || ''),
      recommendedProductId: r.recommended_product_id ? String(r.recommended_product_id) : null,
      recommendedProductName: r.recommended_product_name ? String(r.recommended_product_name) : null,
      recommendedProductPrice: r.recommended_product_price != null ? Number(r.recommended_product_price) : null,
      recommendedImageUrl: r.recommended_image_url ? String(r.recommended_image_url) : null,
      recommendationAngle: (r.recommendation_angle as FollowupRecommendationAngle | null) ?? null,
      sentVia: (r.sent_via as ChatFollowupSentVia | null) ?? null,
      sentAt: r.sent_at ? String(r.sent_at) : null,
      photoSent: Boolean(r.photo_sent),
      deliveryError: r.delivery_error ? String(r.delivery_error) : null,
    }));
}

/** Manual Copy + Mark Sent / Not needed / Customer ordered. */
export async function answerFollowup(
  supabase: SupabaseClient,
  caller: FollowupCaller,
  id: string,
  answer: ChatFollowupAnswer
): Promise<void> {
  const nowIso = new Date().toISOString();
  const patch: Record<string, unknown> = {
    status: answer,
    answered_by: caller.id,
    answered_by_name: caller.name,
    answered_at: nowIso,
  };
  if (answer === 'sent') {
    patch.sent_via = 'manual_copy';
    patch.sent_at = nowIso;
  }
  const { data, error } = await supabase
    .from('chat_followups')
    .update(patch)
    .eq('id', id)
    .eq('status', 'open')
    .select('id');
  if (error) throw error;
  if (!data?.length) throw new Error('This follow-up was already answered or closed.');
}

const STAGE_LABELS: Record<ChatFollowupStage, string> = {
  1: 'Touch 1 · Check-in',
  2: 'Touch 2 · Tailored Pick',
  3: 'Touch 3 · High-Intent Close',
};

export interface FollowupAttributionInput {
  id: string;
  stage: ChatFollowupStage;
  psid: string;
  sentAtIso: string;
  replied: boolean;
}

export interface FollowupOrderAttributionInput {
  id: string;
  psid: string;
  createdAtMs: number;
  revenueExclSf: number;
}

/**
 * Pure last-touch 7-day order attribution:
 * Each unique order is attributed at most ONCE, to the single most recent sent
 * follow-up for that PSID within `[sentMs, sentMs + 7d]`, preventing 2x-3x
 * double-counting across Touch 1 / 2 / 3.
 */
export function computeFollowupPerformanceMetrics(
  sentFollowups: FollowupAttributionInput[],
  orders: FollowupOrderAttributionInput[],
  days = 30
): FollowupPerformanceSummary {
  const byPsid = new Map<string, Array<{ id: string; stage: ChatFollowupStage; sentMs: number }>>();
  for (const r of sentFollowups) {
    const sentMs = new Date(r.sentAtIso).getTime();
    if (!Number.isFinite(sentMs)) continue;
    const list = byPsid.get(r.psid) ?? [];
    list.push({ id: r.id, stage: r.stage, sentMs });
    byPsid.set(r.psid, list);
  }
  for (const list of byPsid.values()) {
    list.sort((a, b) => b.sentMs - a.sentMs);
  }

  const ordersCountByStage = new Map<ChatFollowupStage, number>();
  const revenueByStage = new Map<ChatFollowupStage, number>();
  const convertedFollowupIdsByStage = new Map<ChatFollowupStage, Set<string>>();
  const seenOrderIds = new Set<string>();

  for (const o of orders) {
    if (seenOrderIds.has(o.id)) continue;
    seenOrderIds.add(o.id);
    const candidates = byPsid.get(o.psid);
    if (!candidates?.length) continue;
    const winner = candidates.find(
      (f) => o.createdAtMs >= f.sentMs && o.createdAtMs <= f.sentMs + 7 * 86400_000
    );
    if (!winner) continue;
    ordersCountByStage.set(winner.stage, (ordersCountByStage.get(winner.stage) ?? 0) + 1);
    revenueByStage.set(winner.stage, (revenueByStage.get(winner.stage) ?? 0) + o.revenueExclSf);
    const convertedSet = convertedFollowupIdsByStage.get(winner.stage) ?? new Set<string>();
    convertedSet.add(winner.id);
    convertedFollowupIdsByStage.set(winner.stage, convertedSet);
  }

  const stages: FollowupStageMetrics[] = ([1, 2, 3] as ChatFollowupStage[]).map((stage) => {
    const sub = sentFollowups.filter((r) => r.stage === stage);
    const sent = sub.length;
    const replied = sub.filter((r) => r.replied).length;
    const orders7d = ordersCountByStage.get(stage) ?? 0;
    const revenue7d = revenueByStage.get(stage) ?? 0;
    const convertedLeads = convertedFollowupIdsByStage.get(stage)?.size ?? 0;
    return {
      stage,
      label: STAGE_LABELS[stage],
      sent,
      replied,
      replyRatePct: sent > 0 ? Math.round((replied * 1000) / sent) / 10 : 0,
      orders7d,
      revenue7d: Math.round(revenue7d * 100) / 100,
      conv7dPct: sent > 0 ? Math.round((convertedLeads * 1000) / sent) / 10 : 0,
    };
  });

  return {
    days,
    totalSent: stages.reduce((a, s) => a + s.sent, 0),
    totalReplied: stages.reduce((a, s) => a + s.replied, 0),
    totalOrders7d: stages.reduce((a, s) => a + s.orders7d, 0),
    totalRevenue7d: Math.round(stages.reduce((a, s) => a + s.revenue7d, 0) * 100) / 100,
    stages,
  };
}

/** 30-day attribution summary across Touch 1 / 2 / 3 (sent, replied, and last-touch 7-day orders excl. SF). */
export async function getFollowupPerformanceSummary(
  supabase: SupabaseClient,
  days = 30
): Promise<FollowupPerformanceSummary> {
  const sinceIso = new Date(Date.now() - days * 86400_000).toISOString();
  const sentFollowups: FollowupAttributionInput[] = [];
  const PAGE_SIZE = 500;

  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from('chat_followups')
      .select('id, stage, customer_psid, sent_at, answered_at, replied_at')
      .eq('status', 'sent')
      .or(`sent_at.gte.${sinceIso},and(sent_at.is.null,answered_at.gte.${sinceIso})`)
      .order('created_at', { ascending: false })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    const page = data ?? [];
    for (const r of page) {
      const sentAtIso = String(r.sent_at || r.answered_at || '');
      if (!sentAtIso) continue;
      sentFollowups.push({
        id: String(r.id),
        stage: (Number(r.stage) || 1) as ChatFollowupStage,
        psid: String(r.customer_psid),
        sentAtIso,
        replied: Boolean(r.replied_at),
      });
    }
    if (page.length < PAGE_SIZE) break;
  }

  const psids = Array.from(new Set(sentFollowups.map((r) => r.psid)));
  const orders: FollowupOrderAttributionInput[] = [];

  if (psids.length > 0) {
    const custIdToPsid = new Map<string, string>();
    for (let i = 0; i < psids.length; i += 100) {
      const { data: custRows } = await supabase
        .from('customers')
        .select('id, psid')
        .in('psid', psids.slice(i, i + 100));
      for (const c of custRows ?? []) {
        if (c.psid) custIdToPsid.set(String(c.id), String(c.psid));
      }
    }

    const custIds = Array.from(custIdToPsid.keys());
    for (let i = 0; i < custIds.length; i += 100) {
      const chunkIds = custIds.slice(i, i + 100);
      for (let from = 0; ; from += PAGE_SIZE) {
        const { data: ordRows } = await supabase
          .from('orders')
          .select('id, customer_id, created_at, total_amount, shipping_fee, status')
          .in('customer_id', chunkIds)
          .gte('created_at', sinceIso)
          .range(from, from + PAGE_SIZE - 1);
        const page = ordRows ?? [];
        for (const o of page) {
          if (/cancel|return/i.test(String(o.status || ''))) continue;
          const psid = custIdToPsid.get(String(o.customer_id));
          if (!psid) continue;
          const createdAtMs = new Date(String(o.created_at)).getTime();
          if (!Number.isFinite(createdAtMs)) continue;
          const revenueExclSf = Math.max(0, Number(o.total_amount || 0) - Number(o.shipping_fee || 0));
          orders.push({ id: String(o.id), psid, createdAtMs, revenueExclSf });
        }
        if (page.length < PAGE_SIZE) break;
      }
    }
  }

  return computeFollowupPerformanceMetrics(sentFollowups, orders, days);
}

export const FOLLOWUP_SCAN_INTERVAL_MS = 3 * 60_000;
/** Budget for the follow-up scan when the cron runs it alongside the chatbot scan. */
export const FOLLOWUP_PARALLEL_BUDGET_MS = 25_000;
const FOLLOWUP_STALE_MS = 10 * 60_000;

/**
 * Picks how much time the 24/7 cron should give follow-ups on this tick.
 * Avoids burning the 3-min throttle lock on a cramped slice unless follow-ups
 * have gone stale (>= 10 min), keeping Phase A auto-sends moving under heavy load.
 */
export function computeFollowupCronBudgetMs(
  remainingCronMs: number,
  opts: { lastFollowupScanAt?: string | null; nowMs?: number } = {}
): number {
  if (remainingCronMs >= 18_000) {
    return Math.min(24_000, remainingCronMs - 6_000);
  }
  const nowMs = opts.nowMs ?? Date.now();
  const lastMs = opts.lastFollowupScanAt ? Date.parse(opts.lastFollowupScanAt) : NaN;
  const isStale = !Number.isFinite(lastMs) || nowMs - lastMs >= FOLLOWUP_STALE_MS;
  if (isStale && remainingCronMs >= 11_000) {
    return Math.min(12_000, remainingCronMs - 3_000);
  }
  return 0;
}

/** At most one follow-up scan every 3 minutes, however many dashboards are open. */
export async function runThrottledFollowupScan(
  supabase: SupabaseClient,
  opts: { timeBudgetMs?: number } = {}
) {
  const now = new Date();
  const cutoff = new Date(now.getTime() - FOLLOWUP_SCAN_INTERVAL_MS).toISOString();
  const { data, error } = await supabase
    .from('chatbot_settings')
    .update({ last_followup_scan_at: now.toISOString() })
    .eq('id', 1)
    .or(`last_followup_scan_at.is.null,last_followup_scan_at.lt."${cutoff}"`)
    .select('id');
  if (error || !(data || []).length) return { ran: false as const };
  return {
    ran: true as const,
    ...(await runFollowupScan(supabase, {
      maxDrafts: 5,
      timeBudgetMs: opts.timeBudgetMs ?? 30_000,
    })),
  };
}
