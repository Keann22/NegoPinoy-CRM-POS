import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchAllPages } from './procurement-demand-service';
import { getUnpickedQtyMap, shelfNumberOf, PICKED_WITH_ISSUE } from './inventory/shelf-stock-service';
import { findStage } from '@/lib/online-order-tracking';
import { allocateShelfUnits, type CoverageOrder } from '@/lib/priority/shelf-coverage';
import { PRIORITY_RULES, transitState, type MissingItem } from '@/lib/priority/priority-rules';

/**
 * Items the shelf can't cover on orders not picked yet, for the Priority List.
 * Without this an order counted as Ready to pack until a picker reported an
 * item OS (found 2026-11-26: 60 of 180 Ready to pack orders were short).
 */

/** Not picked yet and waiting to be picked. On-Hold orders don't take shelf pieces. */
const POOL_STATUSES = ['Pending Payment', 'Processing', 'Waiting for Stock'];
const CHUNK = 150;
const DAY = 24 * 60 * 60 * 1000;

export interface ShelfPoolOrder {
  id: string;
  status: string;
  paid: boolean;
  orderDate: string;
  /** Ships later and not picked until 3 days before: its pieces stay free. */
  pickDeferred: boolean;
}

export interface ShelfPoolLine {
  order_id: string;
  product_id: string | null;
  quantity?: number | null;
  is_packed?: boolean | null;
  products?: ShelfProduct | null;
}

export interface ShelfPoolIssue {
  order_id: string;
  product_id: string | null;
  status: string;
  out_of_stock_qty?: number | null;
}

interface ShelfProduct {
  id?: string;
  name?: string | null;
  variant_name?: string | null;
  shelf_stock?: number | null;
  stock_level?: number | null;
  assembly_recipe?: unknown;
}

interface Incoming {
  qty: number;
  boughtAt: string;
  eta: string;
  stageLabel: string | null;
}

export interface ShelfShortage {
  productId: string;
  name: string;
  qty: number;
  onShelf: number;
  /** Earliest purchase on the way, when one covers the short pieces. */
  incoming: Incoming | null;
}

function recipeOf(recipe: unknown): { id: string; qty: number }[] {
  if (!Array.isArray(recipe)) return [];
  return recipe
    .map((c: any) => ({ id: String(c?.productId || c?.component_id || ''), qty: Math.max(1, Number(c?.quantity) || 1) }))
    .filter((c) => c.id.length > 0);
}

function label(p: ShelfProduct | undefined): string {
  if (!p?.name) return 'Unknown item';
  return p.variant_name && !String(p.name).includes(p.variant_name) ? `${p.name} [${p.variant_name}]` : String(p.name);
}

async function inChunks<T>(ids: string[], run: (chunk: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) out.push(...(await run(ids.slice(i, i + CHUNK))));
  return out;
}

async function loadProducts(supabase: SupabaseClient, ids: string[]): Promise<ShelfProduct[]> {
  return inChunks(ids, (c) => fetchAllPages<ShelfProduct>((f, t) =>
    supabase.from('products').select('id, name, variant_name, shelf_stock, stock_level, assembly_recipe').in('id', c).order('id').range(f, t)));
}

/** Bought and not received yet, per product (shopping-list requests don't count). */
async function loadIncoming(supabase: SupabaseClient, productIds: string[]): Promise<Map<string, Incoming>> {
  const rows = await inChunks(productIds, (c) => fetchAllPages<any>((f, t) =>
    supabase.from('purchase_order_items')
      .select('id, product_id, expected_qty, received_qty, created_at, purchase_orders!inner(notes, created_at, expected_arrival, tracking_route, tracking_stage)')
      .in('product_id', c)
      .eq('status', 'pending_receipt')
      .or('notes.is.null,notes.neq.STAFF_DRAFT', { foreignTable: 'purchase_orders' })
      .order('id').range(f, t)));
  const out = new Map<string, Incoming>();
  for (const r of rows) {
    const qty = Math.max(0, Number(r.expected_qty || 0) - Number(r.received_qty || 0));
    if (qty <= 0) continue;
    const po = Array.isArray(r.purchase_orders) ? r.purchase_orders[0] : r.purchase_orders || {};
    const boughtAt = po.created_at || r.created_at;
    const eta = po.expected_arrival || new Date(new Date(boughtAt).getTime() + PRIORITY_RULES.untrackedTransitDays * DAY).toISOString();
    const prev = out.get(r.product_id);
    const stageLabel = findStage(po.tracking_route, po.tracking_stage)?.label || null;
    if (!prev) out.set(r.product_id, { qty, boughtAt, eta, stageLabel });
    else out.set(r.product_id, eta < prev.eta ? { qty: prev.qty + qty, boughtAt, eta, stageLabel } : { ...prev, qty: prev.qty + qty });
  }
  return out;
}

export interface ShelfCoverage {
  /** Short items per order (orders the shelf covers aren't in the map). */
  shortages: Map<string, ShelfShortage[]>;
  /** Picked (with issue): OS products the shelf covers now (re-pick them). */
  coveredOs: Map<string, Set<string>>;
  /** Orders that took part (a ship-later order doesn't take shelf pieces yet). */
  poolIds: Set<string>;
}

/** Short items per order (orders the shelf covers aren't in the map). */
export async function getShelfShortages(
  supabase: SupabaseClient,
  orders: ShelfPoolOrder[],
  lines: ShelfPoolLine[],
  issues: ShelfPoolIssue[]
): Promise<Map<string, ShelfShortage[]>> {
  return (await getShelfCoverage(supabase, orders, lines, issues)).shortages;
}

/**
 * Shares the shelf out over the pool (paid first, then oldest). Orders not
 * picked yet take pieces only if the shelf covers all of them; a Picked (with
 * issue) order's OS items are each covered on their own.
 * withIncoming: false skips purchases on the way (only the covered OS items needed).
 */
export async function getShelfCoverage(
  supabase: SupabaseClient,
  orders: ShelfPoolOrder[],
  lines: ShelfPoolLine[],
  issues: ShelfPoolIssue[],
  opts: { withIncoming?: boolean } = {}
): Promise<ShelfCoverage> {
  const pool = orders.filter((o) => !o.pickDeferred && (POOL_STATUSES.includes(o.status) || o.status === PICKED_WITH_ISSUE));
  if (pool.length === 0) return { shortages: new Map(), coveredOs: new Map(), poolIds: new Set() };
  const poolIds = new Set(pool.map((o) => o.id));
  const statusOf = new Map(pool.map((o) => [o.id, o.status]));

  const products = new Map<string, ShelfProduct>();
  lines.forEach((l) => { if (l.product_id && l.products) products.set(l.product_id, { ...l.products, id: l.product_id }); });

  // What each order still needs from the shelf: unpicked lines, or the OS
  // pieces of a Picked (with issue) order (largest open report per product).
  const raw = new Map<string, Map<string, number>>();
  const add = (orderId: string, productId: string, qty: number) => {
    const m = raw.get(orderId) || new Map<string, number>();
    m.set(productId, (m.get(productId) || 0) + qty);
    raw.set(orderId, m);
  };
  for (const l of lines) {
    if (!poolIds.has(l.order_id) || statusOf.get(l.order_id) === PICKED_WITH_ISSUE || !l.product_id || l.is_packed) continue;
    add(l.order_id, l.product_id, Math.max(1, Number(l.quantity) || 1));
  }
  const osMax = new Map<string, { orderId: string; productId: string; qty: number }>();
  for (const i of issues) {
    if (i.status !== 'open' || !i.product_id || statusOf.get(i.order_id) !== PICKED_WITH_ISSUE) continue;
    const key = `${i.order_id}::${i.product_id}`;
    const qty = Math.max(1, Number(i.out_of_stock_qty) || 1);
    if ((osMax.get(key)?.qty || 0) < qty) osMax.set(key, { orderId: i.order_id, productId: i.product_id, qty });
  }
  osMax.forEach((v) => add(v.orderId, v.productId, v.qty));

  // OS reports can name products that aren't on the fetched lines; sets need their parts.
  const missingIds = Array.from(new Set(Array.from(raw.values()).flatMap((m) => Array.from(m.keys())))).filter((id) => !products.has(id));
  (await loadProducts(supabase, missingIds)).forEach((p) => products.set(String(p.id), p));
  const partIds = Array.from(new Set(Array.from(products.values()).flatMap((p) => recipeOf(p.assembly_recipe).map((c) => c.id)))).filter((id) => !products.has(id));
  (await loadProducts(supabase, partIds)).forEach((p) => products.set(String(p.id), p));

  const expand = (productId: string, qty: number, into: Map<string, number>) => {
    const parts = recipeOf(products.get(productId)?.assembly_recipe);
    if (parts.length) parts.forEach((c) => into.set(c.id, (into.get(c.id) || 0) + qty * c.qty));
    else into.set(productId, (into.get(productId) || 0) + qty);
  };
  const coverage: CoverageOrder[] = pool.map((o) => {
    const needs = new Map<string, number>();
    const rawNeeds = raw.get(o.id) || new Map<string, number>();
    rawNeeds.forEach((qty, productId) => expand(productId, qty, needs));
    // Picked (with issue): each OS item is re-picked on its own when the shelf has it.
    const units = statusOf.get(o.id) === PICKED_WITH_ISSUE
      ? Array.from(rawNeeds.entries()).map(([productId, qty]) => {
          const unitNeeds = new Map<string, number>();
          expand(productId, qty, unitNeeds);
          return { key: productId, needs: unitNeeds };
        })
      : undefined;
    return { id: o.id, paid: o.paid, orderDate: o.orderDate, needs, units };
  });

  // Stored shelf number; the locked formula only for products without one.
  const needIds = Array.from(new Set(coverage.flatMap((o) => Array.from(o.needs.keys()))));
  const unpicked = needIds.some((id) => products.get(id)?.shelf_stock == null) ? await getUnpickedQtyMap(supabase) : new Map<string, number>();
  const shelfOf = (id: string) => shelfNumberOf(products.get(id) || {}, unpicked.get(id) || 0);

  // First pass without purchases, to know which products need them.
  // Purchases never change who gets the shelf, only what the short items wait for.
  const firstPass = allocateShelfUnits(coverage, shelfOf, () => 0);
  const coveredOs = new Map(Array.from(firstPass.coveredUnits.entries()).map(([orderId, keys]) => [orderId, new Set(keys)]));
  const shortIds = Array.from(new Set(Array.from(firstPass.short.values()).flatMap((items) => items.map((i) => i.productId))));
  const withIncoming = opts.withIncoming !== false;
  const incoming = withIncoming && shortIds.length ? await loadIncoming(supabase, shortIds) : new Map<string, Incoming>();
  const result = withIncoming ? allocateShelfUnits(coverage, shelfOf, (id) => incoming.get(id)?.qty || 0).short : firstPass.short;

  const out = new Map<string, ShelfShortage[]>();
  result.forEach((items, orderId) => out.set(orderId, items.map((i) => ({
    productId: i.productId,
    name: label(products.get(i.productId)),
    qty: i.qty,
    onShelf: i.onShelf,
    incoming: i.incoming ? incoming.get(i.productId) || null : null,
  }))));
  return { shortages: out, coveredOs, poolIds };
}

/**
 * When each product's shelf number last went up (received, put back, counted
 * higher...) since sinceIso, from shelf_stock_movements. A re-pick is due
 * from then, or from the OS report if the pieces were already there.
 */
export async function loadShelfRaisedAt(supabase: SupabaseClient, productIds: string[], sinceIso: string): Promise<Map<string, string>> {
  if (productIds.length === 0) return new Map();
  const rows = await inChunks(productIds, (c) => fetchAllPages<{ product_id: string; created_at: string }>((f, t) =>
    supabase.from('shelf_stock_movements').select('product_id, created_at')
      .in('product_id', c).gt('qty_change', 0).gte('created_at', sinceIso)
      .order('id').range(f, t)));
  const out = new Map<string, string>();
  rows.forEach((r) => { if (!out.has(r.product_id) || out.get(r.product_id)! < r.created_at) out.set(r.product_id, r.created_at); });
  return out;
}

/**
 * OS items the shelf covers become "Back on shelf: re-pick" (owner, 2026-12-04):
 * the warehouse re-picks them, sales isn't asked and the buyer doesn't buy.
 * A "remove the item" decision stays with sales.
 */
export function markOsBackOnShelf(
  missing: MissingItem[],
  covered: Set<string> | undefined,
  raisedAt: Map<string, string>
): MissingItem[] {
  if (!covered || covered.size === 0) return missing;
  return missing.map((m) => {
    if (!covered.has(m.productId) || m.state === 'remove_item' || m.state === 'not_on_shelf') return m;
    const raised = raisedAt.get(m.productId);
    const since = raised && raised > m.since ? raised : m.since;
    return { ...m, state: 'on_shelf' as const, since, eta: null, stageLabel: null };
  });
}

/** A shelf shortage as a Priority List item: on the way, or not on the shelf. */
export function shortageToMissing(s: ShelfShortage, since: string, now: Date): MissingItem {
  const base = { productId: s.productId, name: s.name, qty: s.qty, onShelf: s.onShelf, decision: null, borrowedFor: null };
  if (s.incoming) {
    return { ...base, state: transitState(s.incoming.eta, now), since: s.incoming.boughtAt, eta: s.incoming.eta, stageLabel: s.incoming.stageLabel };
  }
  return { ...base, state: 'not_on_shelf', since, eta: null, stageLabel: null };
}
