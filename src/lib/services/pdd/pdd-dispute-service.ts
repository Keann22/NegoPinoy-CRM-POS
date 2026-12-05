import type { SupabaseClient } from '@supabase/supabase-js';
import type { OwnerTodoItem } from '@/types/owner-todo.types';
import type { PddClaimStatus, PddDisputeClaim, PddDisputeKpis, PddFaultParty } from '@/types';
import { signUnboxPaths } from './pdd-receiving-service';

const OPEN_STATUSES: PddClaimStatus[] = ['open', 'submitted_pdd', 'escalated'];
const CLOSED_STATUSES: PddClaimStatus[] = ['refunded', 'rejected', 'closed'];

export async function listPddDisputes(supabase: SupabaseClient): Promise<{
  claims: PddDisputeClaim[];
  kpis: PddDisputeKpis;
}> {
  const { data, error } = await supabase
    .from('pdd_dispute_claims')
    .select(`
      *,
      products(name, variant_name, sku, images),
      purchase_order_items(suppliers(name)),
      inbound_packages(ph_tracking_no, outer_photo_path)
    `)
    .order('dispute_deadline_at', { ascending: true })
    .limit(300);

  if (error) throw error;

  const allPaths: string[] = [];
  for (const row of data || []) {
    for (const p of (row.proof_photo_paths || []) as string[]) allPaths.push(p);
    const pkg: any = Array.isArray(row.inbound_packages) ? row.inbound_packages[0] : row.inbound_packages;
    if (pkg?.outer_photo_path) allPaths.push(pkg.outer_photo_path);
  }
  const signedMap = await signUnboxPaths(supabase, allPaths);

  const nowMs = Date.now();
  let openCount = 0;
  let phpAtRisk = 0;
  let urgentUnder48hCount = 0;
  let phpRecovered = 0;

  const claims: PddDisputeClaim[] = (data || []).map((row: any) => {
    const prod = Array.isArray(row.products) ? row.products[0] : row.products;
    const poi = Array.isArray(row.purchase_order_items) ? row.purchase_order_items[0] : row.purchase_order_items;
    const sup = poi?.suppliers ? (Array.isArray(poi.suppliers) ? poi.suppliers[0] : poi.suppliers) : null;
    const pkg = Array.isArray(row.inbound_packages) ? row.inbound_packages[0] : row.inbound_packages;

    const rawPaths: string[] = Array.isArray(row.proof_photo_paths) ? row.proof_photo_paths : [];
    const mergedPaths = pkg?.outer_photo_path && !rawPaths.includes(pkg.outer_photo_path)
      ? [...rawPaths, pkg.outer_photo_path]
      : rawPaths;

    const estLoss = Number(row.estimated_loss_php || 0);
    const refunded = Number(row.refunded_amount_php || 0);
    const status = row.status as PddClaimStatus;

    if (OPEN_STATUSES.includes(status)) {
      openCount += 1;
      phpAtRisk += estLoss;
      const hoursLeft = (new Date(row.dispute_deadline_at).getTime() - nowMs) / 3600000;
      if (hoursLeft < 48) urgentUnder48hCount += 1;
    }
    if (status === 'refunded') {
      phpRecovered += refunded;
    }

    return {
      id: row.id,
      platform: row.platform === 'Shopee' ? 'Shopee' : 'Pinduoduo',
      orderIssueId: row.order_issue_id || null,
      poId: row.po_id || null,
      poItemId: row.po_item_id || null,
      parcelId: row.parcel_id || null,
      parcelItemId: row.parcel_item_id || null,
      packageId: row.package_id || null,
      productId: row.product_id || null,
      productName: prod?.name || 'Unknown Product',
      variantName: prod?.variant_name || null,
      sku: prod?.sku || null,
      productImageUrl: Array.isArray(prod?.images) ? prod.images[0] || null : null,
      supplierName: sup?.name || null,
      platformOrderNo: row.platform_order_no || null,
      chinaTrackingNo: row.china_tracking_no || null,
      phTrackingNo: row.ph_tracking_no || pkg?.ph_tracking_no || null,
      claimType: row.claim_type,
      faultParty: row.fault_party,
      expectedQty: Number(row.expected_qty || 0),
      receivedQty: Number(row.received_qty || 0),
      shortageQty: Number(row.shortage_qty || 0),
      affectedQty: Number(row.affected_qty || 0),
      estimatedLossPhp: estLoss,
      refundedAmountPhp: refunded,
      proofPhotoPaths: mergedPaths,
      proofPhotoUrls: mergedPaths.map((p) => signedMap.get(p) || '').filter(Boolean),
      deliveredAt: row.delivered_at || null,
      disputeDeadlineAt: row.dispute_deadline_at,
      status,
      disputeNotes: row.dispute_notes || null,
      createdByName: row.created_by_name || null,
      resolvedAt: row.resolved_at || null,
      createdAt: row.created_at,
    };
  });

  // Sort open claims first by deadline ASC, then closed claims by createdAt DESC
  claims.sort((a, b) => {
    const aOpen = OPEN_STATUSES.includes(a.status);
    const bOpen = OPEN_STATUSES.includes(b.status);
    if (aOpen !== bOpen) return aOpen ? -1 : 1;
    if (aOpen) return a.disputeDeadlineAt.localeCompare(b.disputeDeadlineAt);
    return b.createdAt.localeCompare(a.createdAt);
  });

  return {
    claims,
    kpis: { openCount, phpAtRisk, urgentUnder48hCount, phpRecovered },
  };
}

export async function updatePddDispute(
  supabase: SupabaseClient,
  id: string,
  patch: {
    status?: PddClaimStatus;
    faultParty?: PddFaultParty;
    refundedAmountPhp?: number;
    disputeNotes?: string;
  }
) {
  const { data: existing, error: fetchErr } = await supabase
    .from('pdd_dispute_claims')
    .select('id, status, order_issue_id')
    .eq('id', id)
    .single();
  if (fetchErr || !existing) throw new Error('Dispute claim not found');

  const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (patch.status !== undefined) {
    if (![...OPEN_STATUSES, ...CLOSED_STATUSES].includes(patch.status)) {
      throw new Error('Invalid claim status');
    }
    update.status = patch.status;
    update.resolved_at = CLOSED_STATUSES.includes(patch.status) ? new Date().toISOString() : null;
  }
  if (patch.faultParty !== undefined) update.fault_party = patch.faultParty;
  if (patch.refundedAmountPhp !== undefined) {
    update.refunded_amount_php = Math.max(0, Number(patch.refundedAmountPhp) || 0);
  }
  if (patch.disputeNotes !== undefined) update.dispute_notes = patch.disputeNotes;

  const { error: updErr } = await supabase.from('pdd_dispute_claims').update(update).eq('id', id);
  if (updErr) throw updErr;

  if (patch.status && ['refunded', 'closed', 'rejected'].includes(patch.status) && existing.order_issue_id) {
    await supabase
      .from('order_issues')
      .update({ status: 'resolved' })
      .eq('id', existing.order_issue_id)
      .eq('status', 'open');
  }
}

export async function pddDisputesTodoRow(
  supabase: SupabaseClient,
  now: number
): Promise<OwnerTodoItem | null> {
  const { data, error } = await supabase
    .from('pdd_dispute_claims')
    .select('id, platform, estimated_loss_php, dispute_deadline_at')
    .in('status', OPEN_STATUSES);

  if (error) throw error;
  const rows = (data || []) as {
    id: string;
    platform: string | null;
    estimated_loss_php: number;
    dispute_deadline_at: string;
  }[];
  if (rows.length === 0) return null;

  const urgent = rows.filter((r) => (new Date(r.dispute_deadline_at).getTime() - now) / 3600000 < 48).length;
  const amount = rows.reduce((s, r) => s + Number(r.estimated_loss_php || 0), 0);
  const peso = `₱${Math.round(amount).toLocaleString('en-PH')}`;
  const hasShopee = rows.some((r) => r.platform === 'Shopee');

  return {
    key: 'pdd_disputes',
    title: hasShopee ? 'File online refund claims' : 'File Pinduoduo refund claims',
    detail: `${rows.length} open claim${rows.length === 1 ? '' : 's'} (${peso} at risk)${urgent > 0 ? ` — ${urgent} urgent (< 48h to 7-day deadline)` : ''}.`,
    count: rows.length,
    amount,
    level: urgent > 0 ? 'red' : 'amber',
    href: '/dashboard/inventory/pdd-disputes',
    actionLabel: hasShopee ? 'Open Refund Guard' : 'Open PDD Refund Guard',
  };
}
