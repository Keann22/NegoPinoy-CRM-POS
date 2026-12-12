import type { SupabaseClient } from '@supabase/supabase-js';
import { getUnpickedQtyMap, shelfNumberOf } from './shelf-stock-service';
import { getDeferredPicks, getOpenPickSkips } from '../shipping/pick-skip-service';
import { getShipContexts } from '../order-ship-context-service';
import { allocateShelfUnits, coverageOrderCompare, type CoverageOrder } from '@/lib/priority/shelf-coverage';
import { resolveProductImages } from '@/lib/product-images';
import { isEligibleOrder, isOrderPaid, paidRatioOf, parseRecipe } from '@/lib/inventory/pick-eligibility';
import { compareReadyToPickPriority } from '@/lib/inventory/ready-to-pick-priority';
import { phtDate } from '@/lib/priority/priority-rules';
import { groupBy, loadEvents, summarizeEvents } from '../priority-list-helpers';
import {
  fetchOkToShipAnswers,
  fetchOpenOrderIssues,
  fetchOrderItemsForOrders,
  fetchProductsWithComponentsAndParents,
  fetchReadyPickOrders,
  type ReadyOrderRow,
} from './ready-to-pick-queries';
import { SHIP_HOLD_KINDS } from '@/types/ship-holds.types';
import type {
  ReadyToPickItem,
  ReadyToPickMissing,
  ReadyToPickOrder,
  ReadyToPickParked,
  ReadyToPickResponse,
} from '@/types/ready-to-pick.types';

function productLabel(p: { name?: string | null; variant_name?: string | null } | undefined): string {
  if (!p?.name) return 'Unknown item';
  return p.variant_name && !p.name.includes(p.variant_name) ? `${p.name} [${p.variant_name}]` : p.name;
}

function customerNameOf(o: Pick<ReadyOrderRow, 'customers'>): string {
  const customer = Array.isArray(o.customers) ? o.customers[0] : o.customers;
  return String(customer?.full_name || 'Unknown').replace(/\s+/g, ' ').trim();
}

function parkedBase(o: ReadyOrderRow): Omit<ReadyToPickParked, 'note'> {
  return {
    id: String(o.id),
    orderNo: String(o.id).slice(0, 7).toUpperCase(),
    status: String(o.status),
    customerName: customerNameOf(o),
    salesPersonName: o.sales_person_name ? String(o.sales_person_name) : null,
  };
}

/**
 * Orders left off the list for now (owner, 2026-11-25): a "ship on a date" hold
 * that's too early to pick, or a "Hindi pa ipi-pick" question sales hasn't answered.
 */
async function parkOrders(supabase: SupabaseClient, orders: ReadyOrderRow[]) {
  const [deferred, skips] = await Promise.all([getDeferredPicks(supabase), getOpenPickSkips(supabase)]);
  const shipLater: ReadyToPickParked[] = [];
  const askedSales: ReadyToPickParked[] = [];
  const keep: ReadyOrderRow[] = [];
  for (const o of orders) {
    const d = deferred.get(String(o.id));
    const q = skips.get(String(o.id));
    if (d) shipLater.push({ ...parkedBase(o), shipOn: d.shipOn, pickFrom: d.pickFrom, note: d.note });
    else if (q) askedSales.push({ ...parkedBase(o), reasonLabel: PICK_SKIP_REASONS[q.reason].label, note: q.note, byName: q.byName, at: q.at });
    else keep.push(o);
  }
  shipLater.sort((a, b) => String(a.shipOn).localeCompare(String(b.shipOn)));
  return { keep, shipLater, askedSales };
}

import { PICK_SKIP_REASONS } from '@/types/pick-skips.types';

/**
 * Live list of Picked (with issue) and Processing orders that can truly be
 * completely picked right now using physical warehouse shelf stock.
 *
 * Rules:
 * - Excludes On-Hold orders and Lay-aways under 90% paid.
 * - Ship-later orders and "Hindi pa ipi-pick" questions are listed apart.
 * - Uses products.shelf_stock via shelfNumberOf() (fallback: locked formula).
 * - Expands bundle/set products into their component SKUs.
 * - Allocates scarce shelf stock Paid-first, then oldest-first, so two orders
 *   never double-count the same last piece on the shelf.
 * - Picked (with issue) orders whose OS items are only partly on the shelf are
 *   listed apart (pickedWithIssuePartial): pick those items now.
 * - Never includes supplier names or cost prices (safe for staff screens).
 */
export async function getReadyToPickOrders(supabase: SupabaseClient): Promise<ReadyToPickResponse> {
  const orders = await fetchReadyPickOrders(supabase);

  const parked = await parkOrders(supabase, orders.filter(isEligibleOrder));
  const { shipLater, askedSales } = parked;
  const eligible = parked.keep;
  const empty: ReadyToPickResponse = {
    generatedAt: new Date().toISOString(),
    pickedWithIssue: [],
    pickedWithIssuePartial: [],
    processing: [],
    contendedCount: 0,
    shipLater,
    askedSales,
  };
  if (eligible.length === 0) return empty;

  const eligibleIds = eligible.map((o) => String(o.id));
  const pwiIds = eligible.filter((o) => o.status === 'Picked (with issue)').map((o) => o.id);
  const procIds = eligible.filter((o) => o.status === 'Processing').map((o) => o.id);

  const [openIssues, procLines, eventsResult, okAnswers, shipContexts] = await Promise.all([
    fetchOpenOrderIssues(supabase, pwiIds),
    fetchOrderItemsForOrders(supabase, procIds),
    loadEvents(supabase, eligibleIds),
    fetchOkToShipAnswers(supabase, eligibleIds),
    getShipContexts(supabase, eligibleIds),
  ]);

  const now = new Date();
  const todayPht = phtDate(now);
  const eventsByOrder = groupBy(eventsResult.rows, (e) => e.order_id);
  const okToShipByOrder = new Map<string, { byName: string | null; at: string }>();
  for (const a of okAnswers) {
    const prev = okToShipByOrder.get(a.order_id);
    if (!prev || prev.at < a.done_at) {
      okToShipByOrder.set(a.order_id, { byName: a.done_by_name || null, at: a.done_at });
    }
  }

  // Picked (with issue) orders with no open order_issues: check their unpacked order_items instead.
  const pwiWithIssues = new Set(openIssues.map((i) => String(i.order_id)));
  const pwiNoIssueIds = pwiIds.filter((id) => !pwiWithIssues.has(id));
  const pwiFallbackLines = pwiNoIssueIds.length > 0 ? await fetchOrderItemsForOrders(supabase, pwiNoIssueIds) : [];

  // Deduplicate open issues per order + product (same rule as shelf-stock-service).
  const maxIssueByKey = new Map<string, { orderId: string; productId: string; qty: number }>();
  for (const i of openIssues) {
    if (!i.product_id) continue;
    const key = `${i.order_id}::${i.product_id}`;
    const qty = Math.max(1, Number(i.out_of_stock_qty) || 1);
    const cur = maxIssueByKey.get(key);
    if (!cur || qty > cur.qty) maxIssueByKey.set(key, { orderId: String(i.order_id), productId: String(i.product_id), qty });
  }

  const rawByOrder = new Map<string, { productId: string; qty: number }[]>();
  const addRaw = (orderId: string, productId: string | null, qty: number) => {
    if (!productId || qty <= 0) return;
    const list = rawByOrder.get(orderId) || [];
    list.push({ productId, qty });
    rawByOrder.set(orderId, list);
  };

  maxIssueByKey.forEach((v) => addRaw(v.orderId, v.productId, v.qty));
  for (const row of [...procLines, ...pwiFallbackLines]) {
    if (row.is_packed) continue;
    addRaw(String(row.order_id), row.product_id ? String(row.product_id) : null, Math.max(1, Number(row.quantity) || 1));
  }

  const initialProductIds = Array.from(
    new Set(Array.from(rawByOrder.values()).flat().map((r) => r.productId))
  );
  if (initialProductIds.length === 0) return empty;

  const { productMap, parentImagesMap } = await fetchProductsWithComponentsAndParents(supabase, initialProductIds);

  const imagesOf = (productId: string): string[] => {
    const p = productMap.get(productId);
    if (!p) return [];
    const parentId = p.parent_id ? String(p.parent_id) : null;
    const parentImgs = parentId
      ? (productMap.get(parentId)?.images ?? parentImagesMap.get(parentId) ?? null)
      : null;
    return resolveProductImages(p.images, parentImgs);
  };

  // Only compute fallback unpicked map if any referenced product has null shelf_stock.
  const needsFallback = Array.from(productMap.values()).some(
    (p) => p.shelf_stock == null && parseRecipe(p.assembly_recipe).length === 0
  );
  const unpickedMap = needsFallback ? await getUnpickedQtyMap(supabase) : new Map<string, number>();

  const shelfOf = (productId: string): number => {
    const p = productMap.get(productId);
    if (!p) return 0;
    return shelfNumberOf(p, unpickedMap.get(productId) || 0);
  };

  const expand = (productId: string, qty: number, into: Map<string, number>) => {
    const recipe = parseRecipe(productMap.get(productId)?.assembly_recipe);
    if (recipe.length > 0) recipe.forEach((c) => into.set(c.componentId, (into.get(c.componentId) || 0) + qty * c.qtyPerBundle));
    else into.set(productId, (into.get(productId) || 0) + qty);
  };

  const orderById = new Map(eligible.map((o) => [String(o.id), o]));
  const coverage: CoverageOrder[] = [];
  const unitsByOrder = new Map<string, { productId: string; qty: number; needs: Map<string, number> }[]>();
  for (const o of eligible) {
    const id = String(o.id);
    const rawLines = rawByOrder.get(id) || [];
    if (rawLines.length === 0) continue;
    const needs = new Map<string, number>();
    rawLines.forEach((line) => expand(line.productId, line.qty, needs));
    const byOsItem = o.status === 'Picked (with issue)' && pwiWithIssues.has(id);
    const units = byOsItem
      ? rawLines.map((line) => {
          const unitNeeds = new Map<string, number>();
          expand(line.productId, line.qty, unitNeeds);
          return { productId: line.productId, qty: line.qty, needs: unitNeeds };
        })
      : undefined;
    if (units) unitsByOrder.set(id, units);
    coverage.push({
      id,
      paid: isOrderPaid(o),
      orderDate: String(o.order_date || o.created_at),
      needs,
      units: units?.map((u) => ({ key: u.productId, needs: u.needs })),
    });
  }

  const { short, coveredUnits } = allocateShelfUnits(coverage, shelfOf, () => 0);

  const toItems = (needs: Map<string, number>): ReadyToPickItem[] =>
    Array.from(needs.entries())
      .filter(([, qty]) => qty > 0)
      .map(([productId, neededQty]) => {
        const p = productMap.get(productId);
        return {
          productId,
          name: productLabel(p),
          neededQty,
          shelfStock: shelfOf(productId),
          shelfLocation: p?.shelf_location ? String(p.shelf_location) : null,
          images: imagesOf(productId),
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

  const cardOf = (o: ReadyOrderRow, items: ReadyToPickItem[], stillMissing?: ReadyToPickMissing[]): ReadyToPickOrder => {
    const id = String(o.id);
    const ev = summarizeEvents(eventsByOrder.get(id) || [], now);
    const h = shipContexts.get(id)?.hold ?? null;
    return {
      id,
      orderNo: id.slice(0, 7).toUpperCase(),
      status: o.status as ReadyToPickOrder['status'],
      orderDate: String(o.order_date || o.created_at),
      customerName: customerNameOf(o),
      paymentMethod: String(o.payment_method || ''),
      isPaid: isOrderPaid(o),
      paidPercent: Math.min(100, Math.round(paidRatioOf(o) * 100)),
      salesPersonName: o.sales_person_name ? String(o.sales_person_name) : null,
      notes: o.notes ? String(o.notes).trim() || null : null,
      noOpenIssue: o.status === 'Picked (with issue)' && !pwiWithIssues.has(id),
      isPrinted: Boolean(o.is_printed),
      sendToday: ev.sendToday && ev.sendToday.date <= todayPht ? ev.sendToday : null,
      sendTomorrow: ev.sendToday && ev.sendToday.date > todayPht ? ev.sendToday : null,
      urgent: ev.urgent,
      reserved: ev.reserved,
      okToShip: okToShipByOrder.get(id) ?? null,
      shipHold: h
        ? {
            reason: h.reason,
            bus: h.bus,
            kindLabel: h.detail ? SHIP_HOLD_KINDS[h.detail.kind].label : null,
            checkOn: h.detail?.checkOn ?? null,
          }
        : null,
      followUps: ev.followUps,
      items,
      ...(stillMissing ? { stillMissing, osItemCount: (unitsByOrder.get(id) || []).length } : {}),
    };
  };

  const fillable: ReadyToPickOrder[] = [];
  const partial: ReadyToPickOrder[] = [];
  let contendedCount = 0;
  for (const c of [...coverage].sort(coverageOrderCompare)) {
    const o = orderById.get(c.id);
    if (!o) continue;
    if (!short.has(c.id)) {
      const items = toItems(c.needs);
      if (items.length) fillable.push(cardOf(o, items));
      continue;
    }
    const coveredKeys = new Set(coveredUnits.get(c.id) || []);
    const units = unitsByOrder.get(c.id);
    if (units && coveredKeys.size > 0) {
      const pickNow = new Map<string, number>();
      units.filter((u) => coveredKeys.has(u.productId)).forEach((u) => u.needs.forEach((q, id) => pickNow.set(id, (pickNow.get(id) || 0) + q)));
      const stillMissing = units
        .filter((u) => !coveredKeys.has(u.productId))
        .map((u) => ({
          productId: u.productId,
          name: productLabel(productMap.get(u.productId)),
          qty: u.qty,
          images: imagesOf(u.productId),
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
      partial.push(cardOf(o, toItems(pickNow), stillMissing));
      continue;
    }
    if (Array.from(c.needs.entries()).every(([id, qty]) => shelfOf(id) >= qty)) contendedCount += 1;
  }

  return {
    generatedAt: now.toISOString(),
    pickedWithIssue: fillable.filter((o) => o.status === 'Picked (with issue)').sort(compareReadyToPickPriority),
    pickedWithIssuePartial: partial.sort(compareReadyToPickPriority),
    processing: fillable.filter((o) => o.status === 'Processing').sort(compareReadyToPickPriority),
    contendedCount,
    shipLater,
    askedSales,
  };
}
