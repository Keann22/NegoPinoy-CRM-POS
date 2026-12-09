import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchAllPages, layawayItemsPaid } from '../procurement-demand-service';
import { getUnpickedQtyMap, shelfNumberOf } from './shelf-stock-service';
import { getDeferredPicks, getOpenPickSkips } from '../shipping/pick-skip-service';
import { PICK_SKIP_REASONS } from '@/types/pick-skips.types';
import { allocateShelfUnits, coverageOrderCompare, type CoverageOrder } from '@/lib/priority/shelf-coverage';
import { cleanProductImages, resolveProductImages } from '@/lib/product-images';
import type { ReadyToPickItem, ReadyToPickMissing, ReadyToPickOrder, ReadyToPickParked, ReadyToPickResponse } from '@/types/ready-to-pick.types';

const MIN_LAYAWAY_PAID_RATIO = 0.9;
const CHUNK = 200;

type RecipeComp = { componentId: string; qtyPerBundle: number };

function parseRecipe(recipe: unknown): RecipeComp[] {
  if (!Array.isArray(recipe)) return [];
  return recipe
    .map((c: any) => ({
      componentId: String(c?.productId || c?.component_id || ''),
      qtyPerBundle: Math.max(1, Number(c?.quantity) || 1),
    }))
    .filter((c) => c.componentId.length > 0);
}

function productLabel(p: { name?: string | null; variant_name?: string | null } | undefined): string {
  if (!p?.name) return 'Unknown item';
  return p.variant_name && !p.name.includes(p.variant_name) ? `${p.name} [${p.variant_name}]` : p.name;
}

function paidRatioOf(o: any): number {
  const total = Number(o.total_amount || 0);
  if (total <= 0) return 0;
  return Number(o.amount_paid || 0) / total;
}

function isOrderPaid(o: any): boolean {
  if (o.balance_due != null && Number(o.balance_due) < 1) return true;
  return o.payment_method === 'Lay-away' && layawayItemsPaid(o);
}

interface ParkableOrder {
  id: string;
  status: string;
  sales_person_name: string | null;
  customers?: { full_name: string | null } | { full_name: string | null }[] | null;
}

function customerNameOf(o: Pick<ParkableOrder, 'customers'>): string {
  const customer = Array.isArray(o.customers) ? o.customers[0] : o.customers;
  return String(customer?.full_name || 'Unknown').replace(/\s+/g, ' ').trim();
}

function parkedBase(o: ParkableOrder): Omit<ReadyToPickParked, 'note'> {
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
async function parkOrders<T extends ParkableOrder>(supabase: SupabaseClient, orders: T[]) {
  const [deferred, skips] = await Promise.all([getDeferredPicks(supabase), getOpenPickSkips(supabase)]);
  const shipLater: ReadyToPickParked[] = [];
  const askedSales: ReadyToPickParked[] = [];
  const keep: T[] = [];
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

function isEligibleOrder(o: any): boolean {
  if (o.payment_method !== 'Lay-away') return true;
  if (isOrderPaid(o)) return true;
  return paidRatioOf(o) >= MIN_LAYAWAY_PAID_RATIO;
}

async function fetchInChunks<T>(ids: string[], run: (chunk: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    out.push(...(await run(ids.slice(i, i + CHUNK))));
  }
  return out;
}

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
  const orders = await fetchAllPages<any>((from, to) =>
    supabase
      .from('orders')
      .select('id, status, order_date, created_at, payment_method, total_amount, subtotal, total_discount, amount_paid, balance_due, sales_person_name, notes, customers(full_name)')
      .in('status', ['Picked (with issue)', 'Processing'])
      .order('id')
      .range(from, to)
  );

  const parked = await parkOrders(supabase, orders.filter(isEligibleOrder));
  const { shipLater, askedSales } = parked;
  const eligible = parked.keep;
  const empty: ReadyToPickResponse = { generatedAt: new Date().toISOString(), pickedWithIssue: [], pickedWithIssuePartial: [], processing: [], contendedCount: 0, shipLater, askedSales };
  if (eligible.length === 0) return empty;

  const pwiIds = eligible.filter((o) => o.status === 'Picked (with issue)').map((o) => o.id as string);
  const procIds = eligible.filter((o) => o.status === 'Processing').map((o) => o.id as string);

  const [openIssues, procLines] = await Promise.all([
    fetchInChunks(pwiIds, (chunk) =>
      fetchAllPages<any>((from, to) =>
        supabase
          .from('order_issues')
          .select('id, order_id, product_id, out_of_stock_qty')
          .eq('status', 'open')
          .not('product_id', 'is', null)
          .in('order_id', chunk)
          .order('id')
          .range(from, to)
      )
    ),
    fetchInChunks(procIds, (chunk) =>
      fetchAllPages<any>((from, to) =>
        supabase
          .from('order_items')
          .select('id, order_id, product_id, quantity, is_packed')
          .in('order_id', chunk)
          .order('id')
          .range(from, to)
      )
    ),
  ]);

  // Picked (with issue) orders with no open order_issues: check their unpacked order_items instead.
  const pwiWithIssues = new Set(openIssues.map((i) => String(i.order_id)));
  const pwiNoIssueIds = pwiIds.filter((id) => !pwiWithIssues.has(id));
  const pwiFallbackLines = pwiNoIssueIds.length > 0
    ? await fetchInChunks(pwiNoIssueIds, (chunk) =>
        fetchAllPages<any>((from, to) =>
          supabase
            .from('order_items')
            .select('id, order_id, product_id, quantity, is_packed')
            .in('order_id', chunk)
            .order('id')
            .range(from, to)
        )
      )
    : [];

  // Deduplicate open issues per order + product (same rule as shelf-stock-service).
  const maxIssueByKey = new Map<string, { orderId: string; productId: string; qty: number }>();
  for (const i of openIssues) {
    const key = `${i.order_id}::${i.product_id}`;
    const qty = Math.max(1, Number(i.out_of_stock_qty) || 1);
    const cur = maxIssueByKey.get(key);
    if (!cur || qty > cur.qty) maxIssueByKey.set(key, { orderId: String(i.order_id), productId: String(i.product_id), qty });
  }

  // Raw needed lines per order before bundle expansion.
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

  const initialProducts = await fetchInChunks(initialProductIds, (chunk) =>
    fetchAllPages<any>((from, to) =>
      supabase
        .from('products')
        .select('id, name, variant_name, shelf_stock, stock_level, shelf_location, assembly_recipe, images, parent_id')
        .in('id', chunk)
        .order('id')
        .range(from, to)
    )
  );

  const productMap = new Map<string, any>(initialProducts.map((p) => [String(p.id), p]));
  const missingCompIds = new Set<string>();
  for (const p of initialProducts) {
    for (const c of parseRecipe(p.assembly_recipe)) {
      if (!productMap.has(c.componentId)) missingCompIds.add(c.componentId);
    }
  }
  if (missingCompIds.size > 0) {
    const compProducts = await fetchInChunks(Array.from(missingCompIds), (chunk) =>
      fetchAllPages<any>((from, to) =>
        supabase
          .from('products')
          .select('id, name, variant_name, shelf_stock, stock_level, shelf_location, assembly_recipe, images, parent_id')
          .in('id', chunk)
          .order('id')
          .range(from, to)
      )
    );
    compProducts.forEach((p) => productMap.set(String(p.id), p));
  }

  // Fetch parent images for variants that don't have their own photos.
  const missingParentIds = new Set<string>();
  for (const p of productMap.values()) {
    if (cleanProductImages(p.images).length === 0 && p.parent_id && !productMap.has(String(p.parent_id))) {
      missingParentIds.add(String(p.parent_id));
    }
  }
  const parentImagesMap = new Map<string, string[]>();
  if (missingParentIds.size > 0) {
    const parentProducts = await fetchInChunks(Array.from(missingParentIds), (chunk) =>
      fetchAllPages<any>((from, to) =>
        supabase
          .from('products')
          .select('id, images')
          .in('id', chunk)
          .order('id')
          .range(from, to)
      )
    );
    for (const parent of parentProducts) {
      parentImagesMap.set(String(parent.id), cleanProductImages(parent.images));
    }
  }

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

  // Shelf shared out paid first, then oldest (allocateShelfUnits). An order not
  // picked yet takes pieces only if the shelf covers all of it. A Picked (with
  // issue) order's OS items are each covered on their own (owner, 2026-12-04):
  // the ones on the shelf can be re-picked now while the rest wait.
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

  const cardOf = (o: (typeof eligible)[number], items: ReadyToPickItem[], stillMissing?: ReadyToPickMissing[]): ReadyToPickOrder => ({
    id: String(o.id),
    orderNo: String(o.id).slice(0, 7).toUpperCase(),
    status: o.status,
    orderDate: String(o.order_date || o.created_at),
    customerName: customerNameOf(o),
    paymentMethod: String(o.payment_method || ''),
    isPaid: isOrderPaid(o),
    paidPercent: Math.min(100, Math.round(paidRatioOf(o) * 100)),
    salesPersonName: o.sales_person_name ? String(o.sales_person_name) : null,
    notes: o.notes ? String(o.notes).trim() || null : null,
    noOpenIssue: o.status === 'Picked (with issue)' && !pwiWithIssues.has(String(o.id)),
    items,
    ...(stillMissing ? { stillMissing, osItemCount: (unitsByOrder.get(String(o.id)) || []).length } : {}),
  });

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
    // Every piece is on the shelf, but paid/older orders get them first.
    if (Array.from(c.needs.entries()).every(([id, qty]) => shelfOf(id) >= qty)) contendedCount += 1;
  }

  return {
    generatedAt: new Date().toISOString(),
    pickedWithIssue: fillable.filter((o) => o.status === 'Picked (with issue)'),
    pickedWithIssuePartial: partial,
    processing: fillable.filter((o) => o.status === 'Processing'),
    contendedCount,
    shipLater,
    askedSales,
  };
}
