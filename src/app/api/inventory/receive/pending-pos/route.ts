import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getAdminAndInventoryLeadNames, resolveRecipientNames } from '@/lib/services/staff-message-service';
import { findStage, PHASE_LABELS, transitStatus, type TrackingRoute } from '@/lib/online-order-tracking';
import { createClient as createSessionClient } from '@/lib/supabase/server';
import { insertLinkedMovement, editorFromUser } from '@/lib/services/receipt-correction-service';
import { checkReceiptGate, logReceiptOverrides } from '@/lib/services/receipt-gate-service';
import { getRecentPickerCounts } from '@/lib/services/inventory/picker-shelf-guard-service';
import { getReservations } from '@/lib/services/inventory/reservation-service';
import { leafVariantsOf, splitLineOntoVariants } from '@/lib/services/variant-receive-service';
import {
  autoResolveProcurementIssues,
  receiveSinglePoLine,
  reportShortDelivery,
} from '@/lib/services/inventory/pending-pos-receive-service';
import { resolvePurchaseDiscrepancyIssues } from '@/lib/services/inventory/purchase-discrepancy-service';
import {
  findStaleReceive,
  ReceiveConflictError,
  validateReceiveQuantities,
  type ReceiveLineState,
} from '@/lib/receive-stale-check';
import { canReceiveStock } from '@/lib/auth/receiving-roles';

export const dynamic = 'force-dynamic';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const supabase = createClient(supabaseUrl, supabaseKey);

type PoTrackRef = {
  notes: string | null;
  created_at: string | null;
  tracking_route: TrackingRoute | null;
  tracking_stage: string | null;
  expected_arrival: string | null;
};

type PendingPoJoinRow = {
  id: string;
  product_id: string;
  expected_qty: number;
  received_qty: number | null;
  products: { name: string | null; variant_name: string | null } | null;
  purchase_orders: PoTrackRef | null;
};

type VariantCountInput = { productId: string; qty: number };
type ReceivePayloadItem = {
  itemId: string;
  receivedQty: number;
  variantCounts?: VariantCountInput[];
  discrepancyReason?: string;
  seenRemainingQty?: number | null;
};
type UnexpectedPayloadItem = { productId: string; receivedQty: number; unitCost?: number };

// Where an online order is, for staff waiting on it. Status only - no
// platform, order number, supplier or cost (those are management-only).
function shippingFor(po: PoTrackRef | null | undefined) {
  if (!po) return null;
  const stage = findStage(po.tracking_route, po.tracking_stage);
  if (!stage) return null;
  return {
    phase: PHASE_LABELS[stage.phase],
    stage: stage.label,
    status: transitStatus({
      stage: stage.key,
      expectedArrival: po.expected_arrival ?? null,
      orderedAt: po.created_at || new Date().toISOString(),
    }),
    expectedArrival: po.expected_arrival || null,
  };
}

export async function GET() {
  try {
    const sessionClient = await createSessionClient();
    const { data: { user } } = await sessionClient.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
    if (!canReceiveStock(user)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const { data: items, error } = await supabase
      .from('purchase_order_items')
      .select(`
        id, product_id, expected_qty, received_qty,
        products (name, variant_name),
        purchase_orders!inner(notes, created_at, tracking_route, tracking_stage, expected_arrival)
      `)
      .eq('status', 'pending_receipt')
      .order('created_at', { ascending: false });

    if (error) throw error;

    // Only what the owners recorded as bought. STAFF_DRAFT lines are staff
    // procurement requests - the shopping list, not deliveries - so they stay on
    // the Procurement Sheet / Priority List. Receiving them here used to let
    // stock in with no purchase recorded (receipt-first receiving).
    // Also skip lines already fully received but stuck in pending_receipt.
    const rawItems = (items || []) as unknown as PendingPoJoinRow[];
    const filteredItems = rawItems.filter((i) =>
      i.purchase_orders?.notes !== 'STAFF_DRAFT' && Math.max(0, i.expected_qty - (i.received_qty || 0)) > 0);

    // Buying days are the unit staff actually receive against: management taps
    // Buy item by item, so each purchase gets its own PO with no notes. Grouping
    // those by the day they were bought turns a pile of anonymous rows into the
    // batch that physically arrives together. Deliberately no supplier anywhere
    // in this payload - buying sources are management-only.
    const phtDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' });
    const phtLabel = new Intl.DateTimeFormat('en-PH', {
      timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric',
    });
    const STAFF_REQUEST_SORT_KEY = '0000-00-00';
    // A picker count in the last 2 days may already include pieces from this delivery.
    const lineProductIds = Array.from(new Set(filteredItems.map((i) => i.product_id)));
    const [pickerCounts, reservations, variantsOf] = await Promise.all([
      getRecentPickerCounts(supabase, lineProductIds),
      // Pieces sales reserved for a replacement: staff tag them and set them aside.
      getReservations(supabase, { productIds: lineProductIds }),
      // Bought as the main product: staff count each variant (TM1, TM2...).
      leafVariantsOf(supabase, lineProductIds),
    ]);

    const mapped = filteredItems.map((i) => {
      const notes = i.purchase_orders?.notes;
      const boughtAt = i.purchase_orders?.created_at ? new Date(i.purchase_orders.created_at) : null;

      let batchName: string;
      let batchSortKey: string;
      if (notes) {
        batchName = notes;
        batchSortKey = boughtAt ? phtDay.format(boughtAt) : STAFF_REQUEST_SORT_KEY;
      } else if (boughtAt) {
        batchName = `Purchases — ${phtLabel.format(boughtAt)}`;
        batchSortKey = phtDay.format(boughtAt);
      } else {
        batchName = 'Unknown Batch';
        batchSortKey = STAFF_REQUEST_SORT_KEY;
      }

      const prodName = i.products?.name || 'Unknown product';
      const variantName = i.products?.variant_name;
      const productName = variantName && !prodName.includes(variantName) ? `${prodName} [${variantName}]` : prodName;

      return {
        id: i.id,
        productId: i.product_id,
        productName,
        expectedQty: i.expected_qty,
        alreadyReceivedQty: i.received_qty || 0,
        remainingQty: Math.max(0, i.expected_qty - (i.received_qty || 0)),
        batchName,
        batchSortKey,
        shipping: shippingFor(i.purchase_orders),
        pickerCount: pickerCounts.get(i.product_id) || null,
        reservedFor: reservations.get(i.product_id) || null,
        variants: variantsOf.get(i.product_id) || null,
      };
    });

    // Most recent buying day first, then alphabetical within it.
    mapped.sort((a, b) =>
      b.batchSortKey.localeCompare(a.batchSortKey) || a.productName.localeCompare(b.productName));

    return NextResponse.json({ pendingItems: mapped });
  } catch (error: unknown) {
    console.error('Error fetching pending POs:', error);
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Failed to fetch pending POs' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const receivedItemIds: string[] = [];
  try {
    // Who received it and where, so the receipt can be corrected later from
    // "Received today" (the person, same day, or an admin). Taken from the
    // session, not the request body.
    const sessionClient = await createSessionClient();
    const { data: { user: sessionUser } } = await sessionClient.auth.getUser();
    if (!sessionUser) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
    if (!canReceiveStock(sessionUser)) {
      return NextResponse.json({ error: 'Only owners, admins and inventory staff can receive stock.' }, { status: 403 });
    }
    const editor = editorFromUser(sessionUser);
    const actorName = editor?.name || 'Inventory Staff';

    const { receives, unexpectedItems, targetWarehouseId: reqTargetWarehouseId, overrideReason } = await req.json();

    if ((!receives || receives.length === 0) && (!unexpectedItems || unexpectedItems.length === 0)) {
      return NextResponse.json({ error: 'No items provided' }, { status: 400 });
    }

    const receiveList: ReceivePayloadItem[] = receives || [];
    const unexpectedList: UnexpectedPayloadItem[] = unexpectedItems || [];
    const qtyError = validateReceiveQuantities(receiveList, unexpectedList);
    if (qtyError) {
      return NextResponse.json({ error: qtyError }, { status: 400 });
    }

    let targetWarehouseId = reqTargetWarehouseId;
    if (!targetWarehouseId) {
      // Unit 1 unless Receiving picked Unit 2 (owner 2026-11-07: Unit 2 is only for a few SKUs).
      const { data: u1 } = await supabase.from('warehouses').select('id').eq('code', 'UNIT1').maybeSingle();
      if (u1) targetWarehouseId = u1.id;
    }

    // Receipt-first: staff requests and unexpected items need a recorded
    // purchase, or an admin override with a reason. Checked before any write.
    const gate = await checkReceiptGate(supabase, {
      receives: receiveList,
      unexpectedItems: unexpectedList,
      editor,
      overrideReason,
    });
    if ('error' in gate) return NextResponse.json({ error: gate.error }, { status: gate.status });

    const receiptLinks = {
      warehouse_id: targetWarehouseId || null,
      performed_by_id: editor?.id || null,
      performed_by_name: actorName,
    };

    // Fetched lazily (only if at least one item actually has a discrepancy) and
    // cached across the loop so multiple discrepant items in one submission
    // don't each re-fetch the same admin/lead list.
    let escalationRecipients: string[] | null = null;
    const getEscalationRecipients = async (): Promise<string[]> => {
      if (!escalationRecipients) {
        escalationRecipients = resolveRecipientNames(
          await getAdminAndInventoryLeadNames(supabase),
          actorName
        );
      }
      return escalationRecipients;
    };

    // Stock never goes on a product that has variants (orders always use a
    // variant). Lines bought as the parent ("17 x SDD-8") are counted per
    // variant and split onto them. Checked for every item before any write.
    const { data: lineProducts, error: lpErr } = receiveList.length
      ? await supabase
          .from('purchase_order_items')
          .select('id, product_id, expected_qty, received_qty, status, products(name, variant_name)')
          .in('id', receiveList.map((r) => r.itemId))
      : { data: [], error: null };
    if (lpErr) throw lpErr;
    const productOfLine = new Map(
      ((lineProducts || []) as Array<{ id: string; product_id: string }>).map((l) => [l.id, l.product_id]),
    );

    // The same purchase line can be received from Pending Incoming and from a
    // Delivery Slip, on any of Jas's accounts. Refuse a receive made from an
    // out-of-date screen before anything is written, so the pieces aren't
    // added to stock twice.
    const staleError = findStaleReceive(receiveList, (lineProducts || []) as unknown as ReceiveLineState[]);
    if (staleError) return NextResponse.json({ error: staleError }, { status: 409 });
    const variantsOf = await leafVariantsOf(supabase, [
      ...Array.from(productOfLine.values()),
      ...unexpectedList.map((u) => u.productId),
    ]);
    for (const r of receiveList) {
      const options = variantsOf.get(productOfLine.get(r.itemId) || '');
      if (options) {
        const positiveCounts = Array.isArray(r.variantCounts)
          ? r.variantCounts.filter((c) => Number(c.qty) > 0)
          : [];
        if (positiveCounts.length === 0) {
          return NextResponse.json({
            error: `This product has variants (${options.map((o) => o.label).join(', ')}). Refresh the page and enter how many of each arrived.`,
          }, { status: 400 });
        }
        const allowedIds = new Set(options.map((o) => o.id));
        if (positiveCounts.some((c) => !allowedIds.has(String(c.productId)))) {
          return NextResponse.json(
            { error: 'That is not a variant of this product. Refresh the page.' },
            { status: 400 },
          );
        }
      }
    }
    if (unexpectedList.some((u) => {
      const options = variantsOf.get(u.productId);
      return options && !options.some((o) => o.id === u.productId);
    })) {
      return NextResponse.json({ error: 'Pick the variant that arrived (size or color), not the main product.' }, { status: 400 });
    }

    for (const r of receiveList) {
      const options = variantsOf.get(productOfLine.get(r.itemId) || "");
      if (!options) {
        await receiveSinglePoLine(supabase, {
          itemId: r.itemId,
          receivedQty: Number(r.receivedQty),
          discrepancyReason: r.discrepancyReason,
          targetWarehouseId,
          receiptLinks,
          actorName,
          getEscalationRecipients,
        });
        receivedItemIds.push(r.itemId);
        continue;
      }
      // Bought as the parent: one line per variant counted, each received as usual.
      const split = await splitLineOntoVariants(supabase, r.itemId, r.variantCounts || [], options);
      for (const line of split.lines) {
        await receiveSinglePoLine(supabase, {
          itemId: line.itemId,
          receivedQty: line.qty,
          targetWarehouseId,
          receiptLinks,
          actorName,
          getEscalationRecipients,
        });
      }
      const isParentShort = split.parentLine.received + split.parentLine.total < split.parentLine.expected;
      if (r.discrepancyReason && isParentShort) {
        await reportShortDelivery(supabase, {
          poItem: {
            po_id: split.parentLine.po_id,
            product_id: productOfLine.get(r.itemId)!,
            expected_qty: split.parentLine.expected,
            received_qty: split.parentLine.received,
          },
          receivedNow: split.parentLine.total,
          note: r.discrepancyReason,
          actorName,
          getEscalationRecipients,
        });
      } else if (!isParentShort) {
        await resolvePurchaseDiscrepancyIssues(supabase, split.parentLine.po_id, productOfLine.get(r.itemId)!);
      }
      receivedItemIds.push(r.itemId);
    }

    if (unexpectedList.length > 0) {
      for (const item of unexpectedList) {
        // 1. Update Live Stock safely
        const { error: updateError } = targetWarehouseId
          ? await supabase.rpc('increment_warehouse_stock', {
              p_product_id: item.productId,
              p_warehouse_id: targetWarehouseId,
              p_qty: Number(item.receivedQty),
              p_new_unit_cost: item.unitCost || 0,
            })
          : await supabase.rpc('increment_stock', {
              p_product_id: item.productId,
              qty: Number(item.receivedQty),
              new_unit_cost: item.unitCost || 0,
            });

        if (updateError) throw updateError;

        // 2. Log Movement
        await insertLinkedMovement(supabase, {
          product_id: item.productId,
          quantity_change: Number(item.receivedQty),
          movement_type: 'RESTOCK',
          unit_cost: item.unitCost || 0,
          reason: 'Unexpected Delivery Item'
        }, receiptLinks)
          .catch((mvErr: unknown) => console.error('Receipt movement insert failed:', mvErr instanceof Error ? mvErr.message : mvErr));

        // Auto-resolve any open procurement issues for this product
        await autoResolveProcurementIssues(supabase, item.productId);
      }
    }

    if (editor && overrideReason) {
      await logReceiptOverrides(supabase, editor, overrideReason, [
        ...receiveList.filter((r) => gate.draftIds.has(r.itemId))
          .map((r) => ({ table: 'purchase_order_items' as const, id: r.itemId, qty: Number(r.receivedQty) })),
        ...unexpectedList.map((u) => ({ table: 'products' as const, id: u.productId, qty: Number(u.receivedQty) })),
      ]);
    }

    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    const partialSuffix =
      receivedItemIds.length > 0
        ? ` (${receivedItemIds.length} earlier ${receivedItemIds.length === 1 ? 'item was' : 'items were'} already saved — check what is left before retrying.)`
        : '';
    if (error instanceof ReceiveConflictError) {
      return NextResponse.json(
        { error: `${error.message}${partialSuffix}`, receivedItemIds },
        { status: 409 },
      );
    }
    console.error('Error processing PO receipts:', error);
    const baseMsg = error instanceof Error ? error.message : 'Failed to process receipts';
    return NextResponse.json(
      { error: `${baseMsg}${partialSuffix}`, receivedItemIds },
      { status: 500 },
    );
  }
}
