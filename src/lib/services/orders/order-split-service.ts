import type { SupabaseClient } from '@supabase/supabase-js';
import type { TaskCaller } from '@/lib/services/staff-tasks/staff-task-service';
import { recordOrderChange } from './order-change-service';
import {
  isOrderSplittableStatus,
  isSplitSaleType,
  shippingDetailsError,
  toShippingAddressJson,
} from './order-split-rules';
import type { OrderItemChange } from '@/types/order-changes';
import type { SplitOrderInput, SplitOrderResult } from '@/types/order-split.types';

// Split Items (docs/BUSINESS_WORKFLOW.md, "Splitting an order"). Checks who may split,
// then calls public.split_order, which does the whole split in one transaction.

export class OrderSplitError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
    this.name = 'OrderSplitError';
  }
}

interface CustomerRow {
  assigned_agent_id: string | null;
  assigned_agent_name: string | null;
}

interface SourceRow {
  id: string;
  status: string;
  sales_person_id: string | null;
  sales_person_name: string | null;
  customers: CustomerRow | CustomerRow[] | null;
}

interface ItemRow {
  id: string;
  product_id: string | null;
  product_name: string | null;
  quantity: number | null;
}

const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null);

export async function splitOrder(
  supabase: SupabaseClient,
  input: SplitOrderInput,
  caller: TaskCaller,
): Promise<SplitOrderResult> {
  if (!caller.isManagement && !caller.isSales) {
    throw new OrderSplitError('Only Sales and Owners can split orders.', 403);
  }
  const sourceOrderId = String(input?.sourceOrderId || '').trim();
  if (!sourceOrderId) throw new OrderSplitError('Order is required.');

  const items = (Array.isArray(input.items) ? input.items : [])
    .map((s) => ({ order_item_id: String(s?.orderItemId || ''), quantity: Math.floor(Number(s?.quantity) || 0) }))
    .filter((s) => s.order_item_id && s.quantity > 0);
  if (items.length === 0) throw new OrderSplitError('Pick at least 1 item to move to the new order.');

  if (input.saleType !== undefined && !isSplitSaleType(input.saleType)) {
    throw new OrderSplitError('Choose COD, Lay-away, Full Payment or Installment for the new order.');
  }
  const moveAmount = Number(input.moveAmount ?? 0);
  if (!Number.isFinite(moveAmount) || moveAmount < 0) throw new OrderSplitError('Invalid amount to move.');

  const addrError = shippingDetailsError(input.shippingDetails);
  if (addrError) throw new OrderSplitError(addrError);

  const [orderRes, itemsRes] = await Promise.all([
    supabase
      .from('orders')
      .select('id, status, sales_person_id, sales_person_name, customers(assigned_agent_id, assigned_agent_name)')
      .eq('id', sourceOrderId)
      .maybeSingle(),
    supabase.from('order_items').select('id, product_id, product_name, quantity').eq('order_id', sourceOrderId),
  ]);
  if (orderRes.error) throw orderRes.error;
  if (itemsRes.error) throw itemsRes.error;
  const order = orderRes.data as unknown as SourceRow | null;
  if (!order) throw new OrderSplitError('Order not found.', 404);

  const cust = one(order.customers);
  if (!caller.isManagement && cust?.assigned_agent_id && cust.assigned_agent_id !== caller.id) {
    throw new OrderSplitError(`This customer belongs to ${cust.assigned_agent_name || 'another sales agent'}.`, 403);
  }
  if (!isOrderSplittableStatus(order.status)) {
    throw new OrderSplitError(`An order that is "${order.status}" can't be split.`);
  }

  // The customer's CRM owner wins; then the order's agent; then whoever splits it.
  const salesPersonId = cust?.assigned_agent_id || order.sales_person_id || caller.id;
  const salesPersonName = cust?.assigned_agent_name || order.sales_person_name || caller.name;

  const ship = input.shippingDetails;
  const pShipping = ship
    ? {
        name: ship.name.trim(),
        phone: ship.phone.trim(),
        address: toShippingAddressJson(ship),
        delivery_instructions: (ship.deliveryInstructions || '').trim(),
      }
    : null;

  const { data, error } = await supabase.rpc('split_order', {
    p_source_order_id: sourceOrderId,
    p_items: items,
    p_include_insurance: Boolean(input.includeInsurance),
    p_move_amount: Math.round(moveAmount * 100) / 100,
    p_payment_method: input.saleType ?? null,
    p_shipping: pShipping,
    p_sales_person_id: salesPersonId,
    p_sales_person_name: salesPersonName,
    p_actor_name: caller.name,
    p_copy_bus: Boolean(input.copyBus),
    p_copy_hold: Boolean(input.copyHold),
  });
  if (error) throw new OrderSplitError(error.message || 'Failed to split the order.');
  const result = data as SplitOrderResult;

  // The warehouse works from the printed form: tell them the original lost these pieces,
  // and that they went to the new order (still picked: keep them with it, don't put them back).
  // Per product, all of its lines count (the form shows "WAS N" for the product).
  const moved = new Map(items.map((s) => [s.order_item_id, s.quantity]));
  const sourceLines = (itemsRes.data || []) as ItemRow[];
  const movedProducts = new Set(
    sourceLines.filter((it) => moved.has(it.id) && it.product_id).map((it) => it.product_id as string),
  );
  const byProduct = new Map<string, OrderItemChange>();
  for (const it of sourceLines) {
    if (!it.product_id || !movedProducts.has(it.product_id)) continue;
    const q = moved.get(it.id) || 0;
    const prev = byProduct.get(it.product_id);
    const before = (prev?.before || 0) + Number(it.quantity || 0);
    const after = (prev?.after || 0) + Number(it.quantity || 0) - q;
    byProduct.set(it.product_id, {
      product_id: it.product_id,
      name: it.product_name || 'Item',
      before,
      after,
      moved_to: result.newShortCode,
    });
  }
  if (byProduct.size > 0) {
    await recordOrderChange(supabase, sourceOrderId, Array.from(byProduct.values()), caller.name).catch((err) => {
      console.error('Split: failed to record the order change alert:', err);
    });
  }

  return result;
}
