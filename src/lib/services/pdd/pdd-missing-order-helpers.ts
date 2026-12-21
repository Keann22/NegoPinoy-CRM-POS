import type { SupabaseClient } from '@supabase/supabase-js';
import { staffRolesOf } from '@/lib/auth/staff-roles';
import { editorFromUser } from '@/lib/services/receipt-correction-service';
import { fanOutStaffNotifications, resolveRecipientNames } from '@/lib/services/staff-message-service';
import { backfillOrderItemCosts } from '../cost-backfill-service';
import { splitStaffDraftLine } from '../procurement-service';
import { clearFlagOnPurchase, closeOldIssues } from '../supplier-stock/supplier-flag-service';
import type { OnlinePlatform } from '@/types';
import type { OwnerTodoItem } from '@/types/owner-todo.types';

export interface MissingReviewRow {
  id: string;
  platform: string | null;
  platform_order_no: string;
  pdd_goods_id: string | null;
  pdd_sku_id: string | null;
  pdd_goods_name: string | null;
  pdd_spec: string | null;
  pdd_thumb_url: string | null;
  qty: number | null;
  unit_price_cny: number | null;
  unit_price_php: number | null;
  fx_rate: number | null;
  china_tracking_nos: string[] | null;
  ph_tracking_nos: string[] | null;
  status_text: string | null;
  order_placed_at: string | null;
  kind: string | null;
  status: string | null;
}

async function getOwnerAdminNames(supabase: SupabaseClient): Promise<string[]> {
  const { data } = await supabase.auth.admin.listUsers({ perPage: 200 });
  const users = (data?.users || []) as { app_metadata?: unknown; email?: string | null; id?: string }[];
  const names = users
    .filter((u) => {
      const roles = staffRolesOf(u);
      return roles.includes('owner') || roles.includes('admin');
    })
    .map((u) => editorFromUser(u)?.name || u.email || '')
    .filter(Boolean);
  return Array.from(new Set(names));
}

export async function notifyOwnersOfMissingPddOrders(
  supabase: SupabaseClient,
  newlyMissingCount: number,
  actorName: string
) {
  if (newlyMissingCount <= 0) return;
  try {
    const owners = await getOwnerAdminNames(supabase);
    const recipients = resolveRecipientNames(owners);
    if (recipients.length === 0) return;
    await fanOutStaffNotifications(supabase, recipients, {
      senderName: actorName || 'Online Sync',
      title: 'Missed Online Orders Found',
      message: `${newlyMissingCount} unencoded order(s) from Pinduoduo / Shopee are not in the CRM yet — review or encode PO.`,
      link: '/dashboard/inventory/pdd-prices?tab=missing',
    });
  } catch (e) {
    console.error('Missing PDD order bell notification failed (non-fatal):', e);
  }
}

export async function pddMissingOrdersTodoRow(
  supabase: SupabaseClient
): Promise<OwnerTodoItem | null> {
  const { data, error } = await supabase
    .from('pdd_sync_price_reviews')
    .select('id, platform, qty, unit_price_php')
    .eq('kind', 'missing_order')
    .eq('status', 'pending');

  if (error) throw error;
  const rows = (data || []) as { id: string; platform: string | null; qty: number | null; unit_price_php: number | null }[];
  if (rows.length === 0) return null;

  const estTotal = rows.reduce(
    (s, r) => s + Math.max(1, Number(r.qty || 1)) * Number(r.unit_price_php || 0),
    0
  );
  const peso = estTotal > 0 ? ` (~₱${Math.round(estTotal).toLocaleString('en-PH')})` : '';
  const shopeeCount = rows.filter((r) => r.platform === 'Shopee').length;
  const pddCount = rows.length - shopeeCount;
  const breakdown =
    shopeeCount > 0 && pddCount > 0
      ? `${pddCount} PDD · ${shopeeCount} Shopee orders`
      : shopeeCount > 0
      ? `${shopeeCount} Shopee order${shopeeCount === 1 ? '' : 's'}`
      : `${pddCount} PDD order${pddCount === 1 ? '' : 's'}`;

  return {
    key: 'pdd_missing_orders',
    title: shopeeCount > 0 ? 'Encode missed online orders' : 'Encode missed Pinduoduo orders',
    detail: `${breakdown} not in the CRM yet${peso}.`,
    count: rows.length,
    amount: estTotal > 0 ? Math.round(estTotal) : null,
    level: 'amber',
    href: '/dashboard/inventory/pdd-prices?tab=missing',
    actionLabel: 'Review Missed Orders',
  };
}

export function trackingNosOf(rev: MissingReviewRow) {
  return {
    cnNos: (Array.isArray(rev.china_tracking_nos) ? rev.china_tracking_nos : []) as string[],
    phNos: (Array.isArray(rev.ph_tracking_nos) ? rev.ph_tracking_nos : []) as string[],
  };
}

/**
 * Closes blank duplicate missing_order stub rows (no goods_id, no goods_name, empty sku_id)
 * for the same platform order. Never closes real single-variant 2nd items that have goods metadata.
 */
export async function closeBlankDuplicateMissingOrders(
  supabase: SupabaseClient,
  params: {
    platform: OnlinePlatform;
    platformOrderNo: string;
    excludeReviewId: string;
    status: 'applied' | 'sample' | 'dismissed';
    actorName: string;
    nowIso: string;
    poId?: string | null;
    poItemId?: string | null;
    productId?: string | null;
  }
) {
  const payload: Record<string, unknown> = {
    status: params.status,
    resolved_by_name: params.actorName,
    resolved_at: params.nowIso,
    updated_at: params.nowIso,
  };
  if (params.poId !== undefined) payload.po_id = params.poId;
  if (params.poItemId !== undefined) payload.po_item_id = params.poItemId;
  if (params.productId !== undefined) payload.product_id = params.productId;

  await supabase
    .from('pdd_sync_price_reviews')
    .update(payload)
    .eq('platform', params.platform)
    .eq('platform_order_no', params.platformOrderNo)
    .eq('kind', 'missing_order')
    .eq('pdd_sku_id', '')
    .is('pdd_goods_id', null)
    .is('pdd_goods_name', null)
    .eq('status', 'pending')
    .neq('id', params.excludeReviewId);
}

/** Validates that a selected product is a leaf SKU (neither a bundle nor a parent with variants). */
export async function validateReceivableProductForPo(
  supabase: SupabaseClient,
  productId: string
): Promise<void> {
  const { data: prod, error: prodErr } = await supabase
    .from('products')
    .select('id, name, assembly_recipe')
    .eq('id', productId)
    .maybeSingle();

  if (prodErr) throw prodErr;
  if (!prod) throw new Error('Selected product was not found.');

  const prodName = prod.name || 'Selected product';
  if (Array.isArray(prod.assembly_recipe) && prod.assembly_recipe.length > 0) {
    throw new Error(`"${prodName}" is a bundle. Encode its individual parts instead.`);
  }

  const { data: children, error: childErr } = await supabase
    .from('products')
    .select('id')
    .eq('parent_id', productId)
    .not('name', 'ilike', '[DELETED]%')
    .limit(1);

  if (childErr) throw childErr;
  if (children && children.length > 0) {
    throw new Error(`"${prodName}" has variants. Pick a specific variant instead.`);
  }
}

async function removeEmptyDraftPos(supabase: SupabaseClient) {
  const { data: emptyDraftPos } = await supabase
    .from('purchase_orders')
    .select('id, purchase_order_items(id)')
    .eq('notes', 'STAFF_DRAFT');
  for (const draftPo of (emptyDraftPos || []) as { id: string; purchase_order_items?: { id: string }[] }[]) {
    if ((draftPo.purchase_order_items || []).length === 0) {
      await supabase.from('purchase_orders').delete().eq('id', draftPo.id);
    }
  }
}

/** Claims an open STAFF_DRAFT line (or inserts a new PO item) and runs non-fatal post-purchase hooks. */
export async function claimDraftOrInsertPoItem(
  supabase: SupabaseClient,
  params: {
    poId: string;
    productId: string;
    supplierId: string | null;
    qty: number;
    unitCostPhp: number;
    actorName: string;
  }
): Promise<string> {
  const { data: openDraft } = await supabase
    .from('purchase_order_items')
    .select('id, purchase_orders!inner(notes)')
    .eq('purchase_orders.notes', 'STAFF_DRAFT')
    .eq('status', 'pending_receipt')
    .eq('product_id', params.productId)
    .limit(1)
    .maybeSingle();

  let poItemId: string;
  if (openDraft?.id) {
    const claimedId = await splitStaffDraftLine(supabase, openDraft.id, params.qty, params.poId);
    const { error: claimErr } = await supabase
      .from('purchase_order_items')
      .update({
        po_id: params.poId,
        supplier_id: params.supplierId,
        expected_qty: params.qty,
        received_qty: 0,
        unit_cost: params.unitCostPhp,
        status: 'pending_receipt',
      })
      .eq('id', claimedId);
    if (claimErr) throw claimErr;
    await removeEmptyDraftPos(supabase);
    poItemId = claimedId;
  } else {
    const { data: createdPoItem, error: itemErr } = await supabase
      .from('purchase_order_items')
      .insert({
        po_id: params.poId,
        product_id: params.productId,
        supplier_id: params.supplierId,
        expected_qty: params.qty,
        received_qty: 0,
        unit_cost: params.unitCostPhp,
        status: 'pending_receipt',
      })
      .select('id')
      .single();
    if (itemErr || !createdPoItem?.id) throw itemErr || new Error('Failed to create PO item');
    poItemId = createdPoItem.id;
  }

  if (params.unitCostPhp > 0) {
    try {
      await backfillOrderItemCosts(supabase, params.productId, params.qty, params.unitCostPhp);
    } catch (e) {
      console.error('backfillOrderItemCosts failed (non-fatal):', e);
    }
  }
  try {
    await clearFlagOnPurchase(supabase, params.productId, params.actorName);
  } catch (e) {
    console.error('clearFlagOnPurchase failed (non-fatal):', e);
  }
  try {
    await closeOldIssues(
      supabase,
      params.productId,
      'Issue automatically resolved because the item was purchased.'
    );
  } catch (e) {
    console.error('closeOldIssues failed (non-fatal):', e);
  }

  return poItemId;
}
