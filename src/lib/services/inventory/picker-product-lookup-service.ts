import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchAllPages } from '../procurement-demand-service';
import { getDeferredPicks, getOpenPickSkips } from '../shipping/pick-skip-service';
import { inChunks, loadEvents, summarizeEvents, groupBy } from '../priority-list-helpers';
import { bundleQtyPerUnit } from './shelf-stock-service';
import { getProductsWithPendingDelivery, getShelfForProducts } from './picker-shelf-guard-service';
import { getReservations } from './reservation-service';
import { PICK_SKIP_REASONS } from '@/types/pick-skips.types';
import { SHIP_HOLD_KINDS, type ShipHoldKind } from '@/types/ship-holds.types';
import { phtDate } from '@/lib/priority/priority-rules';
import { shortPhtDate } from '@/lib/shipping/ship-hold-rules';
import { resolveProductImages } from '@/lib/product-images';
import {
  NOT_READY_STATUSES, PICKABLE_STATUSES, PICKED_WITH_ISSUE,
  classifyOrderForProduct, compareFinishPriority, isEligibleOrder, isOrderPaid, paidRatioOf, parseRecipe,
  type ClassifyIssue, type ClassifyLine, type ClassifyResult,
} from '@/lib/inventory/pick-eligibility';
import {
  PHONE_PICK_SOURCE,
  type FinishNowProduct, type PickByProductOrder, type PickByProductOverview, type PickByProductResponse,
  type PickProductSearchResult, type UnprintedFinishedOrder,
} from '@/types/picker-by-product.types';

/*
 * Picker → Find by product (owner, 2026-12-12; docs/handover/2026-12-12_picker_by_product_phase1_plan.md).
 * Staff screen: no supplier names, costs or prices leave this file.
 */

const OPEN_STATUSES = [...PICKABLE_STATUSES, ...NOT_READY_STATUSES];
const ORDER_COLS = 'id, status, is_printed, payment_method, total_amount, subtotal, total_discount, amount_paid, balance_due, order_date, created_at, customers(full_name)';

export interface OrderRow {
  id: string;
  status: string;
  is_printed: boolean | null;
  payment_method: string | null;
  total_amount: number | null;
  subtotal: number | null;
  total_discount: number | null;
  amount_paid: number | null;
  balance_due: number | null;
  order_date: string | null;
  created_at: string;
  customers: { full_name?: string | null } | { full_name?: string | null }[] | null;
}

interface LineRow { id: string; order_id: string; product_id: string | null; quantity: number | null; is_packed: boolean | null; products: { assembly_recipe?: unknown } | { assembly_recipe?: unknown }[] | null }
interface IssueRow { id: string; order_id: string; product_id: string | null; out_of_stock_qty: number | null }
interface ProductRow { id: string; name: string | null; variant_name: string | null; sku: string | null; images: string[] | null; parent_id: string | null }
type Page<T> = PromiseLike<{ data: T[] | null; error: unknown }>;

export interface OrderContext {
  orders: Map<string, OrderRow>;
  lines: Map<string, ClassifyLine[]>;
  issues: Map<string, ClassifyIssue[]>;
  shipLater: Map<string, { shipOn: string; pickFrom: string }>;
  askedSales: Map<string, { label: string }>;
}

function one<T>(v: T | T[] | null | undefined): T | null {
  return Array.isArray(v) ? v[0] ?? null : v ?? null;
}

export function productLabel(p: { name?: string | null; variant_name?: string | null; sku?: string | null } | null | undefined): string {
  if (!p?.name) return p?.sku || 'Item';
  return p.variant_name && !p.name.toLowerCase().includes(p.variant_name.toLowerCase()) ? `${p.name} - ${p.variant_name}` : p.name;
}

/** Orders with their lines (sets exploded), open order issues and parking (ship later, Don't pick yet). */
export async function loadOrderContext(supabase: SupabaseClient, orderIds: string[]): Promise<OrderContext> {
  const ids = Array.from(new Set(orderIds));
  const [orders, lines, issues, deferred, skips] = await Promise.all([
    inChunks(ids, (c) => fetchAllPages<OrderRow>((f, t) =>
      supabase.from('orders').select(ORDER_COLS).in('id', c).order('id').range(f, t) as unknown as PromiseLike<{ data: OrderRow[] | null; error: unknown }>)),
    inChunks(ids, (c) => fetchAllPages<LineRow>((f, t) =>
      supabase.from('order_items').select('id, order_id, product_id, quantity, is_packed, products(assembly_recipe)')
        .in('order_id', c).order('id').range(f, t) as unknown as Page<LineRow>)),
    inChunks(ids, (c) => fetchAllPages<IssueRow>((f, t) =>
      supabase.from('order_issues').select('id, order_id, product_id, out_of_stock_qty')
        .eq('status', 'open').eq('issue_type', 'order').in('order_id', c).order('id').range(f, t) as unknown as Page<IssueRow>)),
    // Small tables: read them whole (hundreds of ids would make the URL too long).
    getDeferredPicks(supabase),
    getOpenPickSkips(supabase),
  ]);
  const ctx: OrderContext = { orders: new Map(), lines: new Map(), issues: new Map(), shipLater: new Map(), askedSales: new Map() };
  orders.forEach((o) => ctx.orders.set(o.id, o));
  for (const l of lines) {
    const list = ctx.lines.get(l.order_id) || [];
    list.push({
      id: l.id, productId: l.product_id, quantity: Number(l.quantity) || 0, isPacked: !!l.is_packed,
      components: parseRecipe(one(l.products)?.assembly_recipe),
    });
    ctx.lines.set(l.order_id, list);
  }
  for (const i of issues) {
    const list = ctx.issues.get(i.order_id) || [];
    list.push({ id: i.id, productId: i.product_id, outOfStockQty: i.out_of_stock_qty });
    ctx.issues.set(i.order_id, list);
  }
  const wanted = new Set(ids);
  deferred.forEach((d, id) => { if (wanted.has(id)) ctx.shipLater.set(id, { shipOn: d.shipOn, pickFrom: d.pickFrom }); });
  skips.forEach((q, id) => { if (wanted.has(id)) ctx.askedSales.set(id, { label: PICK_SKIP_REASONS[q.reason as keyof typeof PICK_SKIP_REASONS]?.label || 'Other' }); });
  return ctx;
}

export function classifyInContext(ctx: OrderContext, orderId: string, productId: string): ClassifyResult | null {
  const order = ctx.orders.get(orderId);
  if (!order || !OPEN_STATUSES.includes(order.status)) return null;
  return classifyOrderForProduct({
    order, productId,
    lines: ctx.lines.get(orderId) || [],
    issues: ctx.issues.get(orderId) || [],
    shipLater: ctx.shipLater.get(orderId) || null,
    askedSales: ctx.askedSales.get(orderId) || null,
    formatDate: shortPhtDate,
  });
}

interface OrderTags { sendToday: boolean; urgent: boolean; okToShip: boolean; holdLabel: string | null }

/** Send today, OK to ship, urgent and non-date holds for the list's tags. */
async function loadTags(supabase: SupabaseClient, ids: string[], now: Date) {
  const [events, okRows, holds] = await Promise.all([
    loadEvents(supabase, ids),
    inChunks(ids, (c) => fetchAllPages<{ order_id: string }>((f, t) =>
      supabase.from('staff_tasks').select('order_id').in('order_id', c)
        .eq('status', 'done').is('kind', null).like('done_note', 'OK to ship%').order('id').range(f, t))),
    inChunks(ids, (c) => fetchAllPages<{ order_id: string; kind: string; note: string | null }>((f, t) =>
      supabase.from('order_ship_holds').select('order_id, kind, note').in('order_id', c)
        .is('released_at', null).neq('kind', 'date').order('id').range(f, t))),
  ]);
  const byOrder = groupBy(events.rows, (e) => e.order_id);
  const today = phtDate(now);
  const out = new Map<string, OrderTags>();
  const ok = new Set(okRows.map((r) => r.order_id));
  const holdOf = new Map(holds.map((h) => [h.order_id, SHIP_HOLD_KINDS[h.kind as ShipHoldKind]?.label || 'On hold']));
  for (const id of ids) {
    const s = summarizeEvents(byOrder.get(id) || [], now);
    out.set(id, {
      sendToday: !!s.sendToday && s.sendToday.date <= today,
      urgent: !!s.urgent,
      okToShip: ok.has(id),
      holdLabel: holdOf.get(id) || null,
    });
  }
  return out;
}

function toRow(o: OrderRow, r: ClassifyResult, itemCount: number, tags: OrderTags): PickByProductOrder {
  return {
    orderId: o.id,
    orderNo: o.id.slice(0, 7).toUpperCase(),
    customerName: String(one(o.customers)?.full_name || 'Customer').replace(/\s+/g, ' ').trim(),
    status: o.status,
    kind: r.kind,
    need: r.need,
    itemCount,
    orderDate: String(o.order_date || o.created_at),
    reason: r.reason,
    expected: r.expected,
    tags: {
      ...tags,
      paid: isOrderPaid(o),
      paidPercent: o.payment_method === 'Lay-away' ? Math.min(100, Math.round(paidRatioOf(o) * 100)) : null,
      printed: !!o.is_printed,
    },
  };
}

/** Every open order that still needs this product from the shelf, split three ways. */
export async function getProductOrderBreakdown(supabase: SupabaseClient, productId: string, now = new Date()): Promise<PickByProductResponse> {
  const { data: product, error } = await supabase.from('products')
    .select('id, name, variant_name, sku, images, parent_id, assembly_recipe').eq('id', productId).maybeSingle();
  if (error) throw error;
  if (!product) throw new Error('Product not found');
  const { data: parent } = product.parent_id
    ? await supabase.from('products').select('images').eq('id', product.parent_id).maybeSingle()
    : { data: null };

  const perUnit = await bundleQtyPerUnit(supabase, productId);
  const [lineOrders, issueOrders] = await Promise.all([
    fetchAllPages<{ order_id: string }>((f, t) => supabase.from('order_items').select('order_id, orders!inner(status)')
      .in('product_id', Array.from(perUnit.keys())).in('orders.status', OPEN_STATUSES).order('id').range(f, t) as unknown as Page<{ order_id: string }>),
    fetchAllPages<{ order_id: string }>((f, t) => supabase.from('order_issues').select('order_id, orders!inner(status)')
      .eq('product_id', productId).eq('status', 'open').eq('issue_type', 'order').eq('orders.status', PICKED_WITH_ISSUE).order('id').range(f, t) as unknown as Page<{ order_id: string }>),
  ]);
  const ids = Array.from(new Set([...lineOrders, ...issueOrders].map((r) => r.order_id)));
  const ctx = await loadOrderContext(supabase, ids);
  const tags = await loadTags(supabase, ids, now);

  const finishNow: PickByProductOrder[] = [];
  const openInPicker: PickByProductOrder[] = [];
  const notReady: PickByProductOrder[] = [];
  for (const id of ids) {
    const o = ctx.orders.get(id);
    const r = classifyInContext(ctx, id, productId);
    if (!o || !r) continue;
    const row = toRow(o, r, (ctx.lines.get(id) || []).length, tags.get(id)!);
    (r.kind === 'finish_now' ? finishNow : r.kind === 'open_in_picker' ? openInPicker : notReady).push(row);
  }
  const key = (x: PickByProductOrder) => ({ id: x.orderId, ...x.tags, orderDate: x.orderDate });
  finishNow.sort((a, b) => compareFinishPriority(key(a), key(b)));
  openInPicker.sort((a, b) => compareFinishPriority(key(a), key(b)));
  notReady.sort((a, b) => a.orderDate.localeCompare(b.orderDate));

  const [shelf, pending, reserved] = await Promise.all([
    getShelfForProducts(supabase, [productId]),
    getProductsWithPendingDelivery(supabase, [productId]),
    getReservations(supabase, { productIds: [productId] }),
  ]);
  const s = shelf[productId];
  return {
    product: {
      id: product.id,
      label: productLabel(product),
      sku: product.sku || null,
      images: resolveProductImages(product.images, parent?.images),
      isSet: parseRecipe(product.assembly_recipe).length > 0,
    },
    shelf: s ? { total: s.unallocated, unit3C: Math.max(0, s.unallocated - s.unit2), unit4A: s.unit2 } : null,
    deliveryWaiting: pending.has(productId),
    reservedForReplacement: reserved.get(productId)?.qty || 0,
    finishNow, openInPicker, notReady,
    generatedAt: now.toISOString(),
  };
}

/** Name / variant / SKU search. A main product with variants lists its variants instead. */
export async function searchProductsForPicker(supabase: SupabaseClient, q: string): Promise<PickProductSearchResult[]> {
  const words = q.replace(/[%,()*\\]/g, ' ').trim().split(/\s+/).filter(Boolean).slice(0, 5);
  if (words.length === 0) return [];
  const pattern = `%${words.join('%')}%`;
  const cols = 'id, name, variant_name, sku, images, parent_id';
  const { data, error } = await supabase.from('products').select(cols)
    .or(`name.ilike.${pattern},sku.ilike.${pattern},variant_name.ilike.${pattern}`).limit(40);
  if (error) throw error;
  const found = (data || []) as ProductRow[];
  const { data: kids } = await supabase.from('products').select(cols).in('parent_id', found.map((p) => p.id)).limit(200);
  const children = (kids || []) as ProductRow[];
  const parentIds = new Set(children.map((c) => c.parent_id));
  const all = new Map<string, ProductRow>();
  [...found, ...children].forEach((p) => { if (!parentIds.has(p.id)) all.set(p.id, p); });
  const parentImages = new Map(found.map((p) => [p.id, p.images]));
  return Array.from(all.values()).slice(0, 40).map((p) => ({
    id: p.id,
    label: productLabel(p),
    sku: p.sku || null,
    images: resolveProductImages(p.images, p.parent_id ? parentImages.get(p.parent_id) : null),
  }));
}

/** Products that can finish the most orders right now, and orders finished on a phone that still need their form. */
export async function getPickByProductOverview(supabase: SupabaseClient, now = new Date()): Promise<PickByProductOverview> {
  const orders = await fetchAllPages<{ id: string } & Parameters<typeof isEligibleOrder>[0]>((f, t) =>
    supabase.from('orders').select('id, status, payment_method, total_amount, subtotal, total_discount, amount_paid, balance_due')
      .in('status', PICKABLE_STATUSES).order('id').range(f, t) as unknown as Page<{ id: string } & Parameters<typeof isEligibleOrder>[0]>);
  const ctx = await loadOrderContext(supabase, orders.filter(isEligibleOrder).map((o) => o.id));
  const counts = new Map<string, number>();
  ctx.orders.forEach((o, id) => {
    const candidates = o.status === PICKED_WITH_ISSUE
      ? Array.from(new Set((ctx.issues.get(id) || []).map((i) => i.productId)))
      : (ctx.lines.get(id) || []).map((l) => l.productId);
    if (candidates.length !== 1 || !candidates[0]) return;
    const r = classifyInContext(ctx, id, candidates[0]);
    if (r?.kind === 'finish_now') counts.set(candidates[0], (counts.get(candidates[0]) || 0) + 1);
  });
  const top = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 10);
  const products = top.length
    ? ((await supabase.from('products').select('id, name, variant_name, sku, images, parent_id').in('id', top.map(([id]) => id))).data || []) as ProductRow[]
    : [];
  const parentIds = Array.from(new Set(products.map((p) => p.parent_id).filter((x): x is string => !!x)));
  const parents = parentIds.length
    ? ((await supabase.from('products').select('id, images').in('id', parentIds)).data || []) as { id: string; images: string[] | null }[]
    : [];
  const parentImages = new Map(parents.map((p) => [p.id, p.images]));
  const byId = new Map(products.map((p) => [p.id, p]));
  const topProducts: FinishNowProduct[] = top.flatMap(([id, n]) => {
    const p = byId.get(id);
    if (!p) return [];
    return [{ productId: id, label: productLabel(p), images: resolveProductImages(p.images, p.parent_id ? parentImages.get(p.parent_id) : null), finishNowCount: n }];
  });

  return { topProducts, unprinted: await getUnprintedPhoneFinished(supabase, now), generatedAt: now.toISOString() };
}

/** Finished on a phone in the last 14 days, still Picked / Photo, form never printed (the Packer scans its QR). */
export async function getUnprintedPhoneFinished(supabase: SupabaseClient, now = new Date()): Promise<UnprintedFinishedOrder[]> {
  const since = new Date(now.getTime() - 14 * 24 * 3600 * 1000).toISOString();
  const { data: logs, error } = await supabase.from('order_logs').select('order_id, user_name, created_at')
    .eq('status', 'Picked').eq('snapshot_data->>source', PHONE_PICK_SOURCE).gte('created_at', since)
    .order('created_at', { ascending: false }).limit(500);
  if (error) throw error;
  const latest = new Map<string, { at: string; by: string | null }>();
  (logs || []).forEach((l) => { if (!latest.has(l.order_id)) latest.set(l.order_id, { at: l.created_at, by: l.user_name }); });
  if (latest.size === 0) return [];
  const { data: orders, error: oErr } = await supabase.from('orders').select('id, customers(full_name)')
    .in('id', Array.from(latest.keys())).in('status', ['Picked', 'Photo']).or('is_printed.is.null,is_printed.eq.false');
  if (oErr) throw oErr;
  return ((orders || []) as Pick<OrderRow, 'id' | 'customers'>[]).map((o) => ({
    orderId: o.id,
    orderNo: String(o.id).slice(0, 7).toUpperCase(),
    customerName: String(one(o.customers)?.full_name || 'Customer'),
    finishedAt: latest.get(o.id)!.at,
    byName: latest.get(o.id)!.by,
  })).sort((a, b) => b.finishedAt.localeCompare(a.finishedAt));
}
