import { SupabaseClient } from '@supabase/supabase-js';
import { staffRolesOf } from '@/lib/auth/staff-roles';
import { suggestSupplierAndCost } from './purchase-repair-service';
import {
  UNEXPECTED_REASON,
  isConfirmedReason,
  confirmReceipt,
  recordReceiptAsPurchase,
  editPurchaseLine,
  removePurchaseLine,
  type PurchaseLineEdit,
} from './purchase-line-edit-service';

export {
  isConfirmedReason,
  confirmReceipt,
  recordReceiptAsPurchase,
  editPurchaseLine,
  removePurchaseLine,
  type PurchaseLineEdit,
};

interface ProductNameRef {
  name?: string | null;
  variant_name?: string | null;
}

interface PurchaseOrderItemQueryRow {
  id: string;
  product_id: string;
  expected_qty: number | null;
  received_qty: number | null;
  unit_cost: number | null;
  status: string | null;
  supplier_id: string | null;
  purchase_orders: { id?: string; notes: string | null; created_at: string } | null;
  products?: ProductNameRef | null;
  suppliers?: { name?: string | null } | null;
}

interface MovementQueryRow {
  id: string;
  product_id: string;
  po_item_id: string | null;
  quantity_change: number | null;
  timestamp: string;
  reason: string | null;
  unit_cost: number | null;
  products: ProductNameRef | null;
}

interface ComparisonLineRow {
  id: string;
  product_id: string;
  expected_qty: number | null;
  received_qty: number | null;
  unit_cost: number | null;
  supplier_id: string | null;
  suppliers: { name?: string | null } | null;
  purchase_orders: { notes: string | null; created_at: string };
}

// Supplier identities and costs are management-only. Roles live in the user's
// metadata (same source the dashboard reads via useUserProfile). We check
// app_metadata only (server-controlled; user_metadata is user-editable), and default to
// deny — no session, or no recognised role, means staff-level access.
export function isManagementUser(user: Parameters<typeof staffRolesOf>[0]): boolean {
  const roles = staffRolesOf(user);
  return roles.includes('owner') || roles.includes('admin');
}

const displayName = (prod: ProductNameRef | null | undefined) => {
  let name = prod?.name || 'Unknown Product';
  if (prod?.variant_name && !name.includes(prod.variant_name)) name = `${name} [${prod.variant_name}]`;
  return name;
};

/**
 * Every recorded buy whose purchase falls inside [start, end].
 *
 * A "purchase" is any purchase_order_items row whose parent PO is not a
 * STAFF_DRAFT (drafts are staff *requests*, not recorded buys). The PO row is
 * created at the moment "Buy" is tapped, so its created_at is the true buying
 * timestamp — the item's own created_at can predate the purchase when a staff
 * draft item gets converted in place.
 *
 * NOTE: buy-flow POs have notes = null, and a plain .neq('notes',
 * 'STAFF_DRAFT') silently drops null rows (SQL null semantics), so the null
 * case must be matched explicitly.
 */
export async function fetchPurchasesInRange(supabase: SupabaseClient, start: string, end: string) {
  const rows: PurchaseOrderItemQueryRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data: page, error } = await supabase
      .from('purchase_order_items')
      .select(`
        id, product_id, expected_qty, received_qty, unit_cost, status, supplier_id,
        purchase_orders!inner(id, notes, created_at),
        products(name, variant_name),
        suppliers(name)
      `)
      .or('notes.is.null,notes.neq.STAFF_DRAFT', { foreignTable: 'purchase_orders' })
      .gte('purchase_orders.created_at', start)
      .lte('purchase_orders.created_at', end)
      .order('id', { ascending: true })
      .range(from, from + 999);
    if (error) throw error;
    if (!page || page.length === 0) break;
    rows.push(...(page as unknown as PurchaseOrderItemQueryRow[]));
    if (page.length < 1000) break;
  }

  const purchases = rows.map((r) => {
    const qty = Number(r.expected_qty) || 0;
    const unitCost = Number(r.unit_cost) || 0;
    return {
      id: r.id,
      productId: r.product_id,
      productName: displayName(r.products),
      qty,
      receivedQty: Number(r.received_qty) || 0,
      unitCost,
      totalCost: qty * unitCost,
      supplierId: r.supplier_id,
      supplierName: r.suppliers?.name || null,
      status: r.status,
      batchName: r.purchase_orders?.notes || null,
      purchasedAt: r.purchase_orders?.created_at || '',
    };
  });

  purchases.sort((a, b) => new Date(a.purchasedAt).getTime() - new Date(b.purchasedAt).getTime());
  return purchases;
}

/**
 * How each line on the "Received" comparison came to have (or not have) a
 * purchase behind it:
 *
 * - checked    - a buy was entered before the goods arrived, so bought vs
 *                received is a real comparison.
 * - auto       - nobody entered a buy. Receiving a to-order line auto-creates
 *                the purchase from whatever staff counted (see
 *                repairFromPurchaseItem), so bought always equals received and
 *                the price is a guess from history. NOT a check.
 * - confirmed  - an auto/unexpected line an admin has since checked against the
 *                supplier's receipt.
 * - unexpected - staff added it by hand; no purchase exists at all.
 * - draft      - received off the to-order sheet with no known cost, so no
 *                purchase was created; the line is still on the STAFF_DRAFT PO.
 * - pending    - bought on this day, nothing received yet.
 */
export type ReceivedKind = 'checked' | 'auto' | 'confirmed' | 'unexpected' | 'draft' | 'pending';

export type ReceivedRow = {
  key: string;
  kind: ReceivedKind;
  productId: string;
  productName: string;
  movementId: string | null;
  itemId: string | null;
  bought: number | null;
  received: number;
  unitCost: number;
  supplierId: string | null;
  supplierName: string | null;
  at: string;
};

export const NEEDS_CHECK: ReceivedKind[] = ['auto', 'unexpected', 'draft'];

/**
 * Bought vs received for one day: every receipt in [start, end] lined up
 * against the purchase it belongs to, plus that day's buys nothing has arrived
 * for yet.
 *
 * inventory_movements has no FK to purchase_order_items, so the link is by
 * product + time. A purchase auto-created at receiving sits on a PO whose
 * created_at IS the receipt's timestamp (createBackfillPurchaseOrder), which is
 * what tells an "auto" line apart from a buy somebody actually entered.
 */
export async function fetchReceivedComparison(
  supabase: SupabaseClient,
  start: string,
  end: string,
  purchases: Awaited<ReturnType<typeof fetchPurchasesInRange>>,
  withSuggestions: boolean,
): Promise<ReceivedRow[]> {
  const { data: movementRows, error } = await supabase
    .from('inventory_movements')
    .select('id, product_id, po_item_id, quantity_change, timestamp, reason, unit_cost, products(name, variant_name)')
    .ilike('movement_type', 'restock')
    .gte('timestamp', start)
    .lte('timestamp', end)
    .order('timestamp', { ascending: true })
    .limit(1000);
  if (error) throw error;
  const movements = (movementRows || []) as unknown as MovementQueryRow[];

  // Purchase lines these receipts could belong to. A delivery can land days
  // after the buy, so look back a month rather than only at this day.
  const productIds = Array.from(new Set(movements.map((m) => m.product_id).filter(Boolean)));
  const lookback = new Date(new Date(start).getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const lines: ComparisonLineRow[] = [];
  for (let i = 0; i < productIds.length; i += 100) {
    const { data: page, error: lineErr } = await supabase
      .from('purchase_order_items')
      .select('id, product_id, expected_qty, received_qty, unit_cost, supplier_id, suppliers(name), purchase_orders!inner(notes, created_at)')
      .in('product_id', productIds.slice(i, i + 100))
      .or('notes.is.null,notes.neq.STAFF_DRAFT', { foreignTable: 'purchase_orders' })
      .gte('purchase_orders.created_at', lookback)
      .lte('purchase_orders.created_at', end)
      .limit(1000);
    if (lineErr) throw lineErr;
    lines.push(...((page || []) as unknown as ComparisonLineRow[]));
  }
  // Receipts since 2026-10-21 carry po_item_id: the line they were actually
  // received against. Fetch any linked line the lookback missed (older buy),
  // and remember which links point at staff requests (no real purchase).
  const draftLineIds = new Set<string>();
  const missing = Array.from(new Set(
    movements.map((m) => m.po_item_id).filter((id): id is string => !!id && !lines.some((l) => l.id === id))
  ));
  for (let i = 0; i < missing.length; i += 100) {
    const { data: page, error: linkErr } = await supabase
      .from('purchase_order_items')
      .select('id, product_id, expected_qty, received_qty, unit_cost, supplier_id, suppliers(name), purchase_orders!inner(notes, created_at)')
      .in('id', missing.slice(i, i + 100));
    if (linkErr) throw linkErr;
    ((page || []) as unknown as ComparisonLineRow[]).forEach((l) => {
      if (l.purchase_orders?.notes === 'STAFF_DRAFT') draftLineIds.add(l.id);
      else lines.push(l);
    });
  }
  const poTime = (l: ComparisonLineRow) => new Date(l.purchase_orders.created_at).getTime();

  // Which purchase line (if any) each receipt belongs to.
  const lineFor = (m: MovementQueryRow) => {
    const at = new Date(m.timestamp).getTime();
    // The recorded link wins. Guessing by product + time picks the NEWEST buy,
    // which pins today's delivery on an order still in transit (e.g. a second
    // Pinduoduo order of the same item).
    if (m.po_item_id) {
      if (draftLineIds.has(m.po_item_id)) return { born: undefined, line: undefined };
      const linked = lines.find((l) => l.id === m.po_item_id);
      if (linked) return { born: Math.abs(poTime(linked) - at) < 2000 ? linked : undefined, line: linked };
    }
    const own = lines.filter((l) => l.product_id === m.product_id);
    // Created in the same instant as this receipt = created BY this receipt.
    const born = own.find((l) => Math.abs(poTime(l) - at) < 2000);
    const line = born || own.filter((l) => poTime(l) <= at).sort((x, y) => poTime(y) - poTime(x))[0];
    return { born, line };
  };

  // Pre-fill supplier/cost for receipts with no purchase (management only - the
  // suggestion names a supplier and a cost). Looked up together: one at a time
  // made a busy day take 20+ seconds to open.
  const suggestions = new Map<string, Awaited<ReturnType<typeof suggestSupplierAndCost>>>();
  if (withSuggestions) {
    const orphans = movements.filter((m) => m.reason === UNEXPECTED_REASON || !lineFor(m).line);
    for (let i = 0; i < orphans.length; i += 25) {
      await Promise.all(orphans.slice(i, i + 25).map(async (m) => {
        suggestions.set(m.id, await suggestSupplierAndCost(supabase, m.product_id, Number(m.unit_cost) || null, null));
      }));
    }
  }

  const rows: ReceivedRow[] = [];
  const seenLines = new Set<string>();

  for (const m of movements) {
    const base = {
      productId: m.product_id,
      productName: displayName(m.products),
      movementId: m.id,
      at: m.timestamp,
    };

    if (m.reason === UNEXPECTED_REASON) {
      const suggestion = suggestions.get(m.id);
      rows.push({
        ...base,
        key: `m-${m.id}`,
        kind: 'unexpected',
        itemId: null,
        bought: null,
        received: Number(m.quantity_change) || 0,
        unitCost: suggestion?.unitCost || 0,
        supplierId: suggestion?.supplierId || null,
        supplierName: suggestion?.supplierName || null,
      });
      continue;
    }

    const { born, line } = lineFor(m);

    if (!line) {
      const suggestion = suggestions.get(m.id);
      rows.push({
        ...base,
        key: `m-${m.id}`,
        kind: 'draft',
        itemId: null,
        bought: null,
        received: Number(m.quantity_change) || 0,
        unitCost: suggestion?.unitCost || 0,
        supplierId: suggestion?.supplierId || null,
        supplierName: suggestion?.supplierName || null,
      });
      continue;
    }

    // Several part-deliveries against one buy are one line here.
    if (seenLines.has(line.id)) continue;
    seenLines.add(line.id);

    const kind: ReceivedKind = !born ? 'checked' : isConfirmedReason(m.reason) ? 'confirmed' : 'auto';
    rows.push({
      ...base,
      key: `l-${line.id}`,
      kind,
      itemId: line.id,
      // An unchecked auto line's "bought" is just the count echoed back.
      bought: kind === 'auto' ? null : Number(line.expected_qty) || 0,
      received: Number(line.received_qty) || 0,
      unitCost: Number(line.unit_cost) || 0,
      supplierId: line.supplier_id || null,
      supplierName: line.suppliers?.name || null,
    });
  }

  // Bought this day, nothing arrived yet.
  for (const p of purchases) {
    if (seenLines.has(p.id) || p.receivedQty > 0) continue;
    rows.push({
      key: `l-${p.id}`,
      kind: 'pending',
      productId: p.productId,
      productName: p.productName,
      movementId: null,
      itemId: p.id,
      bought: p.qty,
      received: 0,
      unitCost: p.unitCost,
      supplierId: p.supplierId,
      supplierName: p.supplierName,
      at: p.purchasedAt,
    });
  }

  return rows;
}
