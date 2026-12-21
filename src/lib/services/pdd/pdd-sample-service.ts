import type { SupabaseClient } from '@supabase/supabase-js';
import type { Editor } from '@/lib/services/receipt-correction-service';
import type { InnerBoxScanResult, OnlinePlatform, UnboxSampleInfo } from '@/types';
import { matchScannedCode, normalizeBoxCode } from './pdd-box-code-matcher';
import { closeBlankDuplicateMissingOrders } from './pdd-missing-order-helpers';

const cleanCnList = (raw: unknown): string[] => {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const clean = String(item || '').trim().replace(/\s+/g, '').toUpperCase();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
};

/** Build a staff-safe sample summary; confidential order/price fields are redacted unless isManagement. */
export function toUnboxSampleInfo(rev: Record<string, any>, isManagement: boolean): UnboxSampleInfo {
  const platform: OnlinePlatform = rev.platform === 'Shopee' ? 'Shopee' : 'Pinduoduo';
  return {
    reviewId: String(rev.id),
    platform,
    title: String(rev.pdd_goods_name || (platform === 'Shopee' ? 'Live Test Sample (Shopee)' : 'Live Test Sample (PDD)')),
    spec: rev.pdd_spec ? String(rev.pdd_spec) : null,
    thumbUrl: rev.pdd_thumb_url ? String(rev.pdd_thumb_url) : null,
    qty: Math.max(1, Math.round(Number(rev.qty || 1))),
    statusText: rev.status_text ? String(rev.status_text) : null,
    platformOrderNo: isManagement && rev.platform_order_no ? String(rev.platform_order_no) : null,
    unitPriceCny: isManagement && rev.unit_price_cny != null ? Number(rev.unit_price_cny) : null,
    unitPricePhp: isManagement && rev.unit_price_php != null ? Number(rev.unit_price_php) : null,
  };
}

/** Materialize or update non-inventory inbound_parcels rows for a sample review's China tracking numbers. */
export async function syncSampleParcelsForReview(
  supabase: SupabaseClient,
  rev: Record<string, any>
): Promise<void> {
  const cnNos = cleanCnList(rev.china_tracking_nos);
  const platform: OnlinePlatform = rev.platform === 'Shopee' ? 'Shopee' : 'Pinduoduo';
  const { data: existing, error } = await supabase
    .from('inbound_parcels')
    .select('id, china_tracking_no')
    .eq('sample_review_id', rev.id)
    .order('created_at', { ascending: true });
  if (error) throw error;

  const rows = (existing || []) as { id: string; china_tracking_no: string | null }[];
  if (cnNos.length === 0) {
    if (rows.length > 0) return;
    await supabase.from('inbound_parcels').insert({
      po_id: null,
      supplier_id: null,
      china_tracking_no: null,
      platform,
      platform_order_no: rev.platform_order_no || null,
      package_id: null,
      status: 'expected',
      is_extra_unlinked: false,
      sample_review_id: rev.id,
    });
    return;
  }

  for (const cnNo of cnNos) {
    const exact = rows.find((r) => normalizeBoxCode(r.china_tracking_no || '') === normalizeBoxCode(cnNo));
    if (exact) continue;
    const blank = rows.find((r) => !r.china_tracking_no);
    if (blank) {
      await supabase
        .from('inbound_parcels')
        .update({ china_tracking_no: cnNo, updated_at: new Date().toISOString() })
        .eq('id', blank.id);
      blank.china_tracking_no = cnNo;
      continue;
    }
    const { error: insErr } = await supabase.from('inbound_parcels').insert({
      po_id: null,
      supplier_id: null,
      china_tracking_no: cnNo,
      platform,
      platform_order_no: rev.platform_order_no || null,
      package_id: null,
      status: 'expected',
      is_extra_unlinked: false,
      sample_review_id: rev.id,
    });
    if (insErr && insErr.code !== '23505') throw insErr;
  }
}

async function closeMatchingUnmatchedAsSample(
  supabase: SupabaseClient,
  rev: Record<string, any>,
  actorName: string,
  nowIso: string
) {
  if (!rev.pdd_goods_id) return;
  const platform: OnlinePlatform = rev.platform === 'Shopee' ? 'Shopee' : 'Pinduoduo';
  await supabase
    .from('pdd_sync_price_reviews')
    .update({
      status: 'sample',
      resolved_by_name: actorName,
      resolved_at: nowIso,
      updated_at: nowIso,
    })
    .eq('platform', platform)
    .eq('pdd_goods_id', rev.pdd_goods_id)
    .eq('pdd_sku_id', rev.pdd_sku_id || '')
    .eq('kind', 'unmatched_product')
    .eq('status', 'pending');
}

export async function markMissingOrderAsSample(
  supabase: SupabaseClient,
  input: { reviewId: string; actorName: string }
): Promise<{ reviewId: string; status: 'sample' }> {
  const { data: rev, error } = await supabase
    .from('pdd_sync_price_reviews')
    .select('*')
    .eq('id', input.reviewId)
    .single();
  if (error || !rev) throw new Error('Missed order review row not found.');
  if (rev.kind !== 'missing_order') throw new Error('Only missed orders can be marked as live samples.');
  if (rev.status !== 'pending') throw new Error('This missed order was already handled. Refresh the page.');

  const nowIso = new Date().toISOString();
  const { error: updErr } = await supabase
    .from('pdd_sync_price_reviews')
    .update({
      status: 'sample',
      resolved_by_name: input.actorName,
      resolved_at: nowIso,
      updated_at: nowIso,
    })
    .eq('id', rev.id);
  if (updErr) throw updErr;

  const platform: OnlinePlatform = rev.platform === 'Shopee' ? 'Shopee' : 'Pinduoduo';
  await closeBlankDuplicateMissingOrders(supabase, {
    platform,
    platformOrderNo: rev.platform_order_no,
    excludeReviewId: rev.id,
    status: 'sample',
    actorName: input.actorName,
    nowIso,
  });
  await closeMatchingUnmatchedAsSample(supabase, rev, input.actorName, nowIso);
  await syncSampleParcelsForReview(supabase, rev);
  return { reviewId: rev.id, status: 'sample' };
}

export async function undoSampleOrder(
  supabase: SupabaseClient,
  input: { reviewId: string }
): Promise<{ reviewId: string; status: 'pending' }> {
  const { data: rev, error } = await supabase
    .from('pdd_sync_price_reviews')
    .select('*')
    .eq('id', input.reviewId)
    .single();
  if (error || !rev) throw new Error('Sample review row not found.');
  if (rev.status !== 'sample') throw new Error('This order is not currently marked as a live sample.');

  const nowIso = new Date().toISOString();
  const { error: updErr } = await supabase
    .from('pdd_sync_price_reviews')
    .update({
      status: 'pending',
      resolved_by_name: null,
      resolved_at: null,
      updated_at: nowIso,
    })
    .eq('id', rev.id);
  if (updErr) throw updErr;

  if (rev.pdd_goods_id) {
    const platform: OnlinePlatform = rev.platform === 'Shopee' ? 'Shopee' : 'Pinduoduo';
    await supabase
      .from('pdd_sync_price_reviews')
      .update({
        status: 'pending',
        resolved_by_name: null,
        resolved_at: null,
        updated_at: nowIso,
      })
      .eq('platform', platform)
      .eq('pdd_goods_id', rev.pdd_goods_id)
      .eq('pdd_sku_id', rev.pdd_sku_id || '')
      .eq('kind', 'unmatched_product')
      .eq('status', 'sample');
  }

  await supabase
    .from('inbound_parcels')
    .delete()
    .eq('sample_review_id', rev.id)
    .is('scanned_at', null)
    .is('package_id', null);

  return { reviewId: rev.id, status: 'pending' };
}

export async function loadSampleInfoByParcelIds(
  supabase: SupabaseClient,
  parcelIds: string[],
  isManagement: boolean
): Promise<Map<string, UnboxSampleInfo>> {
  const map = new Map<string, UnboxSampleInfo>();
  const unique = Array.from(new Set(parcelIds.filter(Boolean)));
  if (unique.length === 0) return map;

  const { data, error } = await supabase
    .from('inbound_parcels')
    .select('id, sample_review_id, pdd_sync_price_reviews(*)')
    .in('id', unique)
    .not('sample_review_id', 'is', null);
  if (error || !data) return map;

  for (const row of data as any[]) {
    const rev = Array.isArray(row.pdd_sync_price_reviews)
      ? row.pdd_sync_price_reviews[0]
      : row.pdd_sync_price_reviews;
    if (!rev) continue;
    map.set(row.id, toUnboxSampleInfo(rev, isManagement));
  }
  return map;
}

export async function findUnencodedReviewByChinaCode(
  supabase: SupabaseClient,
  scannedCode: string,
  isManagement: boolean
): Promise<(UnboxSampleInfo & { chinaTrackingNo: string }) | null> {
  const { data, error } = await supabase
    .from('pdd_sync_price_reviews')
    .select('*')
    .eq('kind', 'missing_order')
    .eq('status', 'pending')
    .order('created_at', { ascending: false })
    .limit(250);
  if (error || !data) return null;

  const byCode = new Map<string, Record<string, any>>();
  for (const rev of data as any[]) {
    for (const cnNo of cleanCnList(rev.china_tracking_nos)) {
      if (!byCode.has(cnNo)) byCode.set(cnNo, rev);
    }
  }
  const match = matchScannedCode(scannedCode, Array.from(byCode.keys()));
  if (!match) return null;
  const matchedRev = byCode.get(match.code);
  if (!matchedRev) return null;
  return { ...toUnboxSampleInfo(matchedRev, isManagement), chinaTrackingNo: match.code };
}

export async function enrichInnerScanWithSample(
  supabase: SupabaseClient,
  result: InnerBoxScanResult,
  scannedCode: string,
  isManagement: boolean
): Promise<InnerBoxScanResult> {
  try {
    if (result.outcome !== 'not_found' && result.parcelId && !result.poId) {
      const sampleMap = await loadSampleInfoByParcelIds(supabase, [result.parcelId], isManagement);
      const info = sampleMap.get(result.parcelId);
      if (info) {
        return { ...result, isSample: true, sampleTitle: info.title };
      }
      return result;
    }
    if (result.outcome === 'not_found') {
      const unencodedMatch = await findUnencodedReviewByChinaCode(supabase, scannedCode, isManagement);
      if (unencodedMatch) {
        return { ...result, unencodedMatch };
      }
    }
  } catch {
    // Non-fatal: never block inner-box scan if sample lookup fails.
  }
  return result;
}

export async function attachPendingOrderAsSampleInBag(
  supabase: SupabaseClient,
  input: { packageId: string; reviewId: string; chinaTrackingNo?: string | null },
  editor: Editor
): Promise<{ parcelId: string; chinaTrackingNo: string | null; sampleInfo: UnboxSampleInfo }> {
  const { data: rev, error } = await supabase
    .from('pdd_sync_price_reviews')
    .select('*')
    .eq('id', input.reviewId)
    .single();
  if (error || !rev) throw new Error('Missed order review row not found.');
  if (rev.kind !== 'missing_order' || !['pending', 'sample'].includes(rev.status)) {
    throw new Error('This order was already handled.');
  }

  const nowIso = new Date().toISOString();
  const cleanCode = String(input.chinaTrackingNo || '').trim().replace(/\s+/g, '').toUpperCase() || null;
  const mergedCn = cleanCnList([...(Array.isArray(rev.china_tracking_nos) ? rev.china_tracking_nos : []), ...(cleanCode ? [cleanCode] : [])]);

  if (rev.status === 'pending') {
    await supabase
      .from('pdd_sync_price_reviews')
      .update({
        status: 'sample',
        china_tracking_nos: mergedCn,
        resolved_by_name: editor.name,
        resolved_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', rev.id);
    await closeMatchingUnmatchedAsSample(supabase, rev, editor.name, nowIso);
  } else if (cleanCode) {
    await supabase
      .from('pdd_sync_price_reviews')
      .update({ china_tracking_nos: mergedCn, updated_at: nowIso })
      .eq('id', rev.id);
  }

  await syncSampleParcelsForReview(supabase, { ...rev, china_tracking_nos: mergedCn });

  const { data: parcels, error: parErr } = await supabase
    .from('inbound_parcels')
    .select('id, china_tracking_no')
    .eq('sample_review_id', rev.id)
    .order('created_at', { ascending: true });
  if (parErr || !parcels || parcels.length === 0) {
    throw new Error('Failed to create sample parcel.');
  }

  const target =
    (cleanCode && parcels.find((p: any) => normalizeBoxCode(p.china_tracking_no || '') === normalizeBoxCode(cleanCode))) ||
    parcels[0];

  const { error: bindErr } = await supabase
    .from('inbound_parcels')
    .update({
      package_id: input.packageId,
      status: 'in_bag',
      scanned_at: nowIso,
      updated_at: nowIso,
    })
    .eq('id', target.id);
  if (bindErr) throw bindErr;

  return {
    parcelId: target.id,
    chinaTrackingNo: target.china_tracking_no || cleanCode,
    sampleInfo: toUnboxSampleInfo(rev, editor.isManagement),
  };
}

export async function markSampleParcelChecked(
  supabase: SupabaseClient,
  input: { parcelId: string }
): Promise<{ parcelId: string; status: 'unboxed' }> {
  const { data: parcel, error } = await supabase
    .from('inbound_parcels')
    .select('id, sample_review_id, scanned_at')
    .eq('id', input.parcelId)
    .single();
  if (error || !parcel) throw new Error('Parcel not found.');
  if (!parcel.sample_review_id) throw new Error('This parcel is not a live test sample.');

  const nowIso = new Date().toISOString();
  const { error: updErr } = await supabase
    .from('inbound_parcels')
    .update({
      status: 'unboxed',
      scanned_at: parcel.scanned_at || nowIso,
      updated_at: nowIso,
    })
    .eq('id', parcel.id);
  if (updErr) throw updErr;

  return { parcelId: parcel.id, status: 'unboxed' };
}
