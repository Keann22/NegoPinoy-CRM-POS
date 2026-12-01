import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchAllPages } from './procurement-demand-service';
import { findStage, type TrackingRoute } from '@/lib/online-order-tracking';
import {
  PRIORITY_RULES, transitState, phtDate,
  type MissingItem, type PriorityHold,
  type SendTodayMark, type SendTodayBlock, type BlockReason, type OsDecision,
} from '@/lib/priority/priority-rules';

export const CHUNK = 150;
export const DAY = 24 * 60 * 60 * 1000;
/** A buy request linked this long before the OS scan still belongs to that scan. */
export const SOURCE_MATCH_SLACK_MS = 10 * 60 * 1000;

export const PRIORITY_EVENTS_TABLE = 'order_priority_events';
export const SEND_KINDS = ['send_today', 'send_today_blocked', 'send_today_cancelled'];
/** Send-today marks older than this are ignored (an order marked and never booked shows as late until then). */
export const SEND_LOOKBACK_DAYS = 30;

export interface ProductRefRow {
  id: string;
  name: string;
  variant_name?: string | null;
  shelf_stock?: number | null;
  stock_level?: number | null;
  assembly_recipe?: unknown[] | null;
}

export interface PriorityOrderLineRow {
  order_id: string;
  product_id: string;
  product_name: string;
  quantity: number;
  is_packed?: boolean | null;
  products: ProductRefRow | null;
}

export interface PriorityIssueRow {
  order_id: string;
  product_id: string | null;
  status: string;
  out_of_stock_qty: number | null;
  created_at: string;
}

export interface PrioritySourceRow {
  order_id: string;
  purchase_order_item_id: string | null;
  created_at: string;
}

export interface PriorityPoiRow {
  id: string;
  product_id: string;
  expected_qty: number | null;
  received_qty: number | null;
  status: string | null;
  created_at: string;
  purchase_orders: {
    notes: string | null;
    created_at: string;
    tracking_route: TrackingRoute | null;
    tracking_stage: string | null;
    expected_arrival: string | null;
  } | null;
}

export interface PriorityEventRow {
  id?: string;
  order_id: string;
  kind: string;
  note: string | null;
  hold_until: string | null;
  send_date: string | null;
  reason_code: string | null;
  product_id: string | null;
  created_by_name: string | null;
  created_at: string;
}

export interface PriorityBorrowRow {
  id: string;
  product_id: string;
  from_order_id: string;
  to_order_id: string;
  created_by_name: string | null;
  created_at: string;
}

interface PostgrestLikeError {
  code?: string;
  message?: string;
}

export async function inChunks<T>(ids: string[], fetchChunk: (chunk: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) out.push(...(await fetchChunk(ids.slice(i, i + CHUNK))));
  return out;
}

export function isMissingTable(error: unknown): boolean {
  const err = error as PostgrestLikeError | null;
  return err?.code === '42P01' || err?.code === 'PGRST205' || /does not exist|schema cache/i.test(err?.message || '');
}

export function maxIso(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return new Date(a) > new Date(b) ? a : b;
}

export function productLabel(p: ProductRefRow | null | undefined): string {
  if (!p) return 'Unknown item';
  return p.variant_name && !String(p.name).includes(p.variant_name) ? `${p.name} [${p.variant_name}]` : p.name;
}

export function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  items.forEach((item) => {
    const k = key(item);
    const list = map.get(k);
    if (list) list.push(item);
    else map.set(k, [item]);
  });
  return map;
}

export function isFullyReceived(poi: PriorityPoiRow): boolean {
  return poi.status === 'received' || Number(poi.received_qty || 0) >= Number(poi.expected_qty || 0);
}

/**
 * Lines whose product has negative stock (more promised than on the shelf).
 * Sets are skipped: they hold no stock of their own (their parts do).
 */
export function negativeStockLines(orderLines: PriorityOrderLineRow[], alreadyMissing: Set<string>): { name: string; stock: number }[] {
  const seen = new Set<string>();
  return orderLines
    .filter((l) => {
      const p = l.products;
      const isSet = Array.isArray(p?.assembly_recipe) && p.assembly_recipe.length > 0;
      if (!p || isSet || Number(p.stock_level) >= 0 || alreadyMissing.has(l.product_id) || seen.has(l.product_id)) return false;
      seen.add(l.product_id);
      return true;
    })
    .map((l) => ({ name: l.product_name, stock: Number(l.products?.stock_level ?? 0) }));
}

/** The borrow that caused this OS issue (recorded at the same moment), if any. */
export function borrowFor(orderBorrows: PriorityBorrowRow[], issue: PriorityIssueRow): MissingItem['borrowedFor'] {
  const issueAt = new Date(issue.created_at).getTime();
  const b = orderBorrows
    .filter((x) => x.product_id === issue.product_id && Math.abs(new Date(x.created_at).getTime() - issueAt) < SOURCE_MATCH_SLACK_MS)
    .sort((a, z) => String(z.created_at).localeCompare(String(a.created_at)))[0];
  return b ? { toOrderId: b.to_order_id, byName: b.created_by_name, at: b.created_at } : null;
}

/** What's still missing from an order, and where each item stands. */
export function missingItems(
  orderIssues: PriorityIssueRow[],
  orderSources: PrioritySourceRow[],
  poiById: Map<string, PriorityPoiRow>,
  receivedAt: Map<string, string>,
  productById: Map<string, ProductRefRow>,
  orderEvents: PriorityEventRow[],
  orderBorrows: PriorityBorrowRow[],
  now: Date
): MissingItem[] {
  // Latest sales decision per product on this order.
  const decisions = new Map<string, MissingItem['decision']>();
  orderEvents
    .filter((e) => e.kind === 'os_decision' && e.product_id)
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
    .forEach((e) => {
      if (!e.product_id) return;
      decisions.set(e.product_id, {
        kind: (e.reason_code || 'wait') as OsDecision,
        note: e.note,
        byName: e.created_by_name,
        at: e.created_at,
      });
    });

  const firstOsAt = new Map<string, string>();
  orderIssues.forEach((i) => {
    if (!i.product_id) return;
    const prev = firstOsAt.get(i.product_id);
    if (!prev || i.created_at < prev) firstOsAt.set(i.product_id, i.created_at);
  });

  const open = new Map<string, PriorityIssueRow>();
  orderIssues
    .filter((i) => i.status === 'open' && i.product_id)
    .forEach((i) => {
      if (!i.product_id) return;
      const prev = open.get(i.product_id);
      if (!prev || i.created_at > prev.created_at) open.set(i.product_id, i);
    });

  return Array.from(open.values()).map((issue) => {
    const productId = issue.product_id as string;
    const base = {
      productId,
      name: productLabel(productById.get(productId)),
      qty: Number(issue.out_of_stock_qty || 1),
      eta: null as string | null,
      stageLabel: null as string | null,
      decision: decisions.get(productId) || null,
      borrowedFor: borrowFor(orderBorrows, issue),
    };

    // Sales decided to send the rest / drop it, but the item is still on the order.
    if (base.decision && base.decision.kind !== 'wait') {
      return { ...base, state: 'remove_item' as const, since: base.decision.at };
    }

    // A buy request counts for this OS scan if it was linked for this scan, or
    // hasn't been fully received yet. An older request whose stock already
    // arrived (and went elsewhere) doesn't cover a new OS scan.
    const issueAt = new Date(issue.created_at).getTime();
    const link = orderSources
      .map((s) => ({ s, poi: s.purchase_order_item_id ? poiById.get(s.purchase_order_item_id) : undefined }))
      .filter((entry): entry is { s: PrioritySourceRow; poi: PriorityPoiRow } =>
        Boolean(entry.poi && entry.poi.product_id === productId &&
          (new Date(entry.s.created_at).getTime() >= issueAt - SOURCE_MATCH_SLACK_MS || !isFullyReceived(entry.poi)))
      )
      .sort((a, b) => String(b.s.created_at).localeCompare(String(a.s.created_at)))[0];

    if (!link) {
      // "Customer will wait" with no buy request (e.g. the request failed): the buyer still owns it.
      if (base.decision?.kind === 'wait') return { ...base, state: 'buy' as const, since: base.decision.at };
      return { ...base, state: 'decide' as const, since: firstOsAt.get(productId) || issue.created_at };
    }

    const { s, poi } = link;
    const po = poi.purchase_orders;
    if (isFullyReceived(poi)) {
      return { ...base, state: 'arrived' as const, since: receivedAt.get(poi.id) || s.created_at };
    }
    if (po?.notes === 'STAFF_DRAFT') {
      return { ...base, state: 'buy' as const, since: s.created_at };
    }
    const boughtAt = po?.created_at || poi.created_at;
    const eta = po?.expected_arrival || new Date(new Date(boughtAt).getTime() + PRIORITY_RULES.untrackedTransitDays * DAY).toISOString();
    return {
      ...base,
      state: transitState(eta, now),
      since: boughtAt,
      eta,
      stageLabel: findStage(po?.tracking_route ?? null, po?.tracking_stage ?? null)?.label || null,
    };
  });
}

export function summarizeEvents(events: PriorityEventRow[], now: Date) {
  const sorted = [...events].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  const followUpRows = sorted.filter((e) => e.kind === 'followup');
  const last = followUpRows[followUpRows.length - 1];
  const holdRow = [...sorted].reverse().find((e) => e.kind === 'hold' || e.kind === 'hold_cleared');
  const hold: PriorityHold | null = holdRow?.kind === 'hold' && holdRow.hold_until
    ? { until: holdRow.hold_until, note: holdRow.note, byName: holdRow.created_by_name }
    : null;
  const urgentRow = [...sorted].reverse().find((e) => e.kind === 'urgent' || e.kind === 'urgent_cleared');
  const urgent = urgentRow?.kind === 'urgent'
    ? { note: urgentRow.note, byName: urgentRow.created_by_name, at: urgentRow.created_at }
    : null;
  const reserveRow = [...sorted].reverse().find((e) => e.kind === 'reserve' || e.kind === 'reserve_cleared');
  const reserved = reserveRow?.kind === 'reserve'
    ? { note: reserveRow.note, byName: reserveRow.created_by_name, at: reserveRow.created_at }
    : null;
  const sendRow = [...sorted].reverse().find((e) => SEND_KINDS.includes(e.kind));
  const sendToday: SendTodayMark | null = sendRow?.kind === 'send_today' && sendRow.send_date
    ? { date: sendRow.send_date, note: sendRow.note, byName: sendRow.created_by_name, at: sendRow.created_at }
    : null;
  const sendTodayBlock: SendTodayBlock | null = sendRow?.kind === 'send_today_blocked' && phtDate(sendRow.created_at) === phtDate(now)
    ? { reason: (sendRow.reason_code || 'other') as BlockReason, note: sendRow.note, byName: sendRow.created_by_name, at: sendRow.created_at }
    : null;
  return {
    urgent,
    reserved,
    sendToday,
    sendTodayBlock,
    followUps: followUpRows.length,
    lastFollowUp: last ? { note: last.note, byName: last.created_by_name, at: last.created_at } : null,
    hold,
  };
}

/** Orders with a recent send-today event (mark, block or cancel). */
export async function sendTodayOrderIds(supabase: SupabaseClient, now: Date): Promise<Set<string>> {
  try {
    const since = new Date(now.getTime() - SEND_LOOKBACK_DAYS * DAY).toISOString();
    const rows = await fetchAllPages<{ order_id: string }>((f, t) =>
      supabase.from(PRIORITY_EVENTS_TABLE).select('order_id').in('kind', SEND_KINDS).gte('created_at', since).order('id').range(f, t));
    return new Set(rows.map((r) => r.order_id));
  } catch (error) {
    if (isMissingTable(error)) return new Set();
    throw error;
  }
}

/** Which of these orders have an open OS item (a picker issue tied to a product). */
export async function openOsOrderIds(supabase: SupabaseClient, orderIds: string[]): Promise<Set<string>> {
  const rows = await inChunks(orderIds, (c) => fetchAllPages<{ order_id: string }>((f, t) =>
    supabase.from('order_issues').select('order_id')
      .eq('issue_type', 'order').eq('status', 'open').not('product_id', 'is', null)
      .in('order_id', c).order('id').range(f, t)));
  return new Set(rows.map((r) => r.order_id));
}

/** Orders whose customer is currently marked urgent (latest urgent* event is 'urgent'). */
export async function urgentOrderIds(supabase: SupabaseClient): Promise<Set<string>> {
  try {
    const rows = await fetchAllPages<{ order_id: string; kind: string; created_at: string }>((f, t) =>
      supabase.from(PRIORITY_EVENTS_TABLE).select('order_id, kind, created_at').in('kind', ['urgent', 'urgent_cleared']).order('id').range(f, t));
    const latest = new Map<string, { order_id: string; kind: string; created_at: string }>();
    rows.forEach((r) => { const p = latest.get(r.order_id); if (!p || r.created_at > p.created_at) latest.set(r.order_id, r); });
    return new Set(Array.from(latest.values()).filter((r) => r.kind === 'urgent').map((r) => r.order_id));
  } catch (error) {
    if (isMissingTable(error)) return new Set();
    throw error;
  }
}

export async function loadBorrows(supabase: SupabaseClient, ids: string[]): Promise<PriorityBorrowRow[]> {
  try {
    return await inChunks(ids, (c) => fetchAllPages<PriorityBorrowRow>((f, t) =>
      supabase.from('order_borrows').select('id, product_id, from_order_id, to_order_id, created_by_name, created_at').in('from_order_id', c).order('id').range(f, t)));
  } catch (error) {
    if (isMissingTable(error)) return [];
    throw error;
  }
}

export async function loadEvents(supabase: SupabaseClient, ids: string[]): Promise<{ rows: PriorityEventRow[]; ready: boolean }> {
  try {
    const rows = await inChunks(ids, (c) => fetchAllPages<PriorityEventRow>((f, t) =>
      supabase.from(PRIORITY_EVENTS_TABLE).select('*').in('order_id', c).order('id').range(f, t)));
    return { rows, ready: true };
  } catch (error) {
    if (isMissingTable(error)) return { rows: [], ready: false };
    throw error;
  }
}

// ---- Writes (follow-ups and holds) ----
export type PriorityEventKind =
  | 'followup' | 'hold' | 'hold_cleared'
  | 'send_today' | 'send_today_blocked' | 'send_today_cancelled'
  | 'os_decision'
  | 'urgent' | 'urgent_cleared' | 'paid_notice'
  | 'reserve' | 'reserve_cleared';

export interface PriorityEditor {
  id: string;
  name: string;
}

export async function addPriorityEvent(
  supabase: SupabaseClient,
  input: {
    orderId: string;
    kind: PriorityEventKind;
    note?: string | null;
    holdUntil?: string | null;
    sendDate?: string | null;
    reasonCode?: BlockReason | OsDecision | null;
    productId?: string | null;
  },
  editor: PriorityEditor
): Promise<void> {
  const { error } = await supabase.from(PRIORITY_EVENTS_TABLE).insert({
    order_id: input.orderId,
    kind: input.kind,
    note: input.note?.trim() || null,
    hold_until: input.kind === 'hold' ? input.holdUntil : null,
    ...(input.kind === 'send_today' ? { send_date: input.sendDate } : {}),
    ...(input.kind === 'send_today_blocked' || input.kind === 'os_decision' ? { reason_code: input.reasonCode } : {}),
    ...(input.kind === 'os_decision' ? { product_id: input.productId } : {}),
    created_by_id: editor.id,
    created_by_name: editor.name,
  });
  if (error) {
    if (isMissingTable(error)) throw new Error('Priority list is not set up yet - run the order_priority_events migration.');
    if (['23514', '42703', 'PGRST204'].includes(error.code)) {
      throw new Error(input.kind === 'os_decision'
        ? 'OS decisions are not set up yet - run scripts/migrations/add_os_decisions_and_carryovers.sql.'
        : 'Send today is not set up yet - run scripts/migrations/add_send_today_to_priority_events.sql.');
    }
    throw error;
  }
}
