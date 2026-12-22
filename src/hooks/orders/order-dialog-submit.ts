import type { SupabaseClient } from '@supabase/supabase-js';
import type { UseFormReturn } from 'react-hook-form';
import type { OrderFormValues, Customer } from '@/lib/schemas/order';
import { createOrder, editOrder } from '@/lib/services/order-service';
import type { CarryOver } from '@/lib/services/carryover-service';
import { closeAddedCarryOvers, openOsProductIds, recordToFollow } from '@/lib/services/carryover-client';
import { checkSupplierFlagsBeforeSave, recordAgreedOnOrder } from '@/hooks/useSupplierFlags';

type ToastFn = (opts: { variant?: 'default' | 'destructive'; title: string; description?: string }) => void;

export interface OrderDialogEditOrder {
  id: string;
  customerId: string;
  orderDate: string;
  paymentType: string;
  installmentMonths?: number | null;
  monthlyPayment?: number | null;
  orderStatus: string;
  amountPaid?: number | null;
  notes?: string | null;
  tracking_number?: string | null;
  insurance_fee?: number | null;
  platformFees?: number | null;
}

export interface OrderDialogEditItem {
  productId: string;
  productName: string;
  quantity: number;
  costPriceAtSale: number;
  sellingPriceAtSale: number;
  discount?: number;
  priceType?: string | null;
  priceOverrideReason?: string | null;
  priceOverrideBy?: string | null;
}

interface UserProfileSummary {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  roles: string[];
}

function errMsg(e: unknown, fallback: string): string {
  return e instanceof Error ? e.message : fallback;
}

/** Ensures no parent product with active variants is ordered directly. */
async function checkParentProducts(
  supabase: SupabaseClient,
  orderItems: OrderFormValues['orderItems'],
  toast: ToastFn
): Promise<boolean> {
  const productIds = orderItems.map((i) => i.productId);
  if (productIds.length === 0) return true;

  const { data: parentCheck } = await supabase
    .from('products')
    .select('parent_id')
    .in('parent_id', productIds)
    .not('name', 'ilike', '[DELETED]%');

  if (parentCheck && parentCheck.length > 0) {
    const parentIds = new Set(parentCheck.map((c: { parent_id: string }) => c.parent_id));
    const badItems = orderItems.filter((i) => parentIds.has(i.productId));
    const names = badItems.map((i) => i.productName).join(', ');
    toast({
      variant: 'destructive',
      title: 'Cannot order parent product',
      description: `The following item(s) have variants and cannot be ordered directly: ${names}. Please remove them and select the specific variant.`,
    });
    return false;
  }
  return true;
}

export async function submitCreateOrder(params: {
  values: OrderFormValues;
  supabase: SupabaseClient | null | undefined;
  userUid: string;
  userProfile: UserProfileSummary | null | undefined;
  isManagement: boolean;
  selectedCustomer: Customer | null;
  carryOverAdds: CarryOver[];
  urgentNote: string | null;
  form: UseFormReturn<OrderFormValues>;
  toast: ToastFn;
  closeDialog: () => void;
  onOrderAdded?: () => void;
  onOrderCreated?: (orderId: string, values: OrderFormValues) => void | Promise<void>;
  pushRoute: (url: string) => void;
}) {
  const {
    values, supabase, userUid, userProfile, isManagement, selectedCustomer,
    carryOverAdds, urgentNote, form, toast, closeDialog, onOrderAdded, onOrderCreated, pushRoute,
  } = params;

  if (!userProfile || !supabase) {
    toast({ variant: 'destructive', title: 'Authentication or Database error', description: 'Could not create order.' });
    return;
  }

  const actualAmount = values.isDownpaymentCOD ? 0 : (values.amountPaid ?? 0);
  if (actualAmount > 0.009 && (!values.proofOfPayment || values.proofOfPayment.length === 0)) {
    form.setError('proofOfPayment', { type: 'manual', message: 'Proof of payment is required for upfront payments.' });
    return;
  }

  if (!(await checkParentProducts(supabase, values.orderItems, toast))) return;

  // Items out at the supplier: the customer must know (or, if we stopped selling it, only what's left).
  const flagCheck = await checkSupplierFlagsBeforeSave(values.orderItems, []);
  if (flagCheck.error) {
    toast({ variant: 'destructive', title: 'Out at supplier', description: flagCheck.error });
    return;
  }

  closeDialog();
  toast({ title: 'Creating Order...', description: 'Your new order is being saved.' });

  try {
    const newOrderId = await createOrder(supabase, values, {
      userId: userUid,
      salesPersonId: userProfile.id,
      salesPersonName: `${userProfile.firstName} ${userProfile.lastName}`.trim() || userProfile.email,
      callerIsManagement: isManagement,
      callerIsSales: userProfile.roles.some((r) => r === 'Sales'),
      selectedCustomerStoreCredit: selectedCustomer?.store_credit,
      selectedCustomerId: selectedCustomer?.id,
      onStoreCreditError: (msg) =>
        toast({
          variant: 'destructive',
          title: 'Order saved, but store credit was NOT applied',
          description: `${msg} Open the order and apply Store Credit manually.`,
        }),
    });

    toast({
      title: 'Order Created',
      description: 'The new order has been successfully saved and inventory updated.',
    });

    await recordAgreedOnOrder(newOrderId, flagCheck.agreedProductIds).catch(() => {});

    await closeAddedCarryOvers(carryOverAdds, values.orderItems, newOrderId).catch((e: unknown) =>
      toast({ variant: 'destructive', title: 'Order saved, but the to-follow list was not updated', description: errMsg(e, 'Unknown error') })
    );

    if (urgentNote !== null) {
      const res = await fetch('/api/priority/events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: newOrderId, kind: 'urgent', note: urgentNote.trim() || 'Urgent (set on New Order)' }),
      }).catch(() => null);
      if (!res?.ok) {
        toast({ variant: 'destructive', title: 'Order saved, but "urgent" was not', description: 'Set it again from the order page.' });
      }
    }

    await onOrderCreated?.(newOrderId, values);
    onOrderAdded?.();
    if (actualAmount <= 0.009) {
      try {
        const aiRes = await fetch(
          `/api/messenger-ai/for-order?orderId=${encodeURIComponent(newOrderId)}&persistProof=1`,
          { cache: 'no-store' }
        );
        if (aiRes.ok) {
          const aiData = (await aiRes.json()) as {
            primary?: Array<{ id: string; actionType: string; proposedPayload?: { kind?: string; totalAmount?: number } }>;
            hints?: Array<{ id: string; actionType: string; proposedPayload?: { kind?: string; totalAmount?: number } }>;
          };
          const payCard = [...(aiData.primary ?? []), ...(aiData.hints ?? [])].find((a) => a.actionType === 'payment_proof');
          if (payCard?.id) {
            const amt = Number(payCard.proposedPayload?.totalAmount || 0);
            toast({
              title: 'Waiting AI receipt found',
              description: `Opening Log Payment${amt > 0 ? ` for ₱${amt.toLocaleString('en-PH')}` : ''}.`,
            });
            pushRoute(`/dashboard/orders/${newOrderId}?copilotAction=${encodeURIComponent(payCard.id)}`);
            return;
          }
        }
      } catch {
        // Best-effort lookup; fall through to normal order share route.
      }
    }
    pushRoute(`/dashboard/orders/${newOrderId}?share=true`);
  } catch (e: unknown) {
    console.error('Order creation failed:', e);
    toast({
      variant: 'destructive',
      title: 'Order Failed',
      description: errMsg(e, 'Could not create the order due to an error.'),
    });
  }
}

export async function submitEditOrder(params: {
  values: OrderFormValues;
  supabase: SupabaseClient | null | undefined;
  userProfile: UserProfileSummary | null | undefined;
  isManagement: boolean;
  selectedCustomer: Customer | null;
  order: OrderDialogEditOrder;
  originalOrderItems: OrderDialogEditItem[];
  toFollow: Record<string, boolean>;
  toast: ToastFn;
  closeDialog: () => void;
  onOrderSaved?: (orderId: string, values: OrderFormValues) => void | Promise<void>;
}) {
  const {
    values, supabase, userProfile, isManagement, selectedCustomer,
    order, originalOrderItems, toFollow, toast, closeDialog, onOrderSaved,
  } = params;

  if (!userProfile || !supabase) {
    toast({ variant: 'destructive', title: 'Authentication or Database error', description: 'Could not update order.' });
    return;
  }

  const ownerId = selectedCustomer?.assigned_agent_id;
  if (!isManagement && ownerId && ownerId !== userProfile.id) {
    toast({
      variant: 'destructive',
      title: 'Customer assigned to another agent',
      description: `This customer is assigned to ${selectedCustomer?.assigned_agent_name || 'another sales agent'}. Ask an Admin to reassign if needed.`,
    });
    return;
  }

  if (!(await checkParentProducts(supabase, values.orderItems, toast))) return;

  const flagCheck = await checkSupplierFlagsBeforeSave(values.orderItems, originalOrderItems);
  if (flagCheck.error) {
    toast({ variant: 'destructive', title: 'Out at supplier', description: flagCheck.error });
    return;
  }

  closeDialog();
  toast({ title: 'Updating Order...', description: 'Your order edits are being saved.' });

  try {
    // Which items were OS must be read before the edit resolves their issues.
    const osProductIds =Object.values(toFollow).some(Boolean) ? await openOsProductIds(supabase, order.id) : new Set<string>();
    await editOrder(supabase, values, {
      userProfileId: userProfile.id,
      userProfileName: `${userProfile.firstName} ${userProfile.lastName}`.trim() || userProfile.email,
      orderId: order.id,
      originalOrderDate: order.orderDate,
      originalAmountPaid: order.amountPaid || 0,
      originalOrderItems,
    });

    toast({
      title: 'Order Updated',
      description: 'The order has been successfully edited and inventory re-adjusted.',
    });

    await recordAgreedOnOrder(order.id, flagCheck.agreedProductIds).catch(() => {});

    await recordToFollow(order.id, originalOrderItems, values.orderItems, toFollow, osProductIds).catch((e: unknown) =>
      toast({ variant: 'destructive', title: 'Order saved, but the to-follow items were not', description: errMsg(e, 'Unknown error') })
    );

    // A payment entered through the edit may have finished paying the order.
    await fetch('/api/priority/paid-check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: order.id }),
    }).catch(() => {});

    await onOrderSaved?.(order.id, values);
    window.location.reload();
  } catch (e: unknown) {
    console.error('Order edit failed:', e);
    toast({
      variant: 'destructive',
      title: 'Edit Failed',
      description: errMsg(e, 'Could not update the order due to an error.'),
    });
  }
}
