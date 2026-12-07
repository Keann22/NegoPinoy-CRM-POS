import type { SupabaseClient } from '@supabase/supabase-js';
import { classifyTrackingCode } from '@/lib/pdd-tracking-classifier';
import { detectPddTrackingStage, isStageForward } from '@/lib/pdd-status-mapper';
import type { CapturedConsolidatedBag } from '@/types';
import {
  addPoEventOnce,
  prefetchInboundPackages,
  type PackageInput,
} from './platform-sync-helpers';

const OPEN_PO_EXCLUDED = ['received', 'cancelled', 'staff_draft', 'STAFF_DRAFT'];
const PDD_ORDER_RE = /^\d{6}-\d{12,18}$/;
const JNT_91_RE = /^91\d{10}$/;

type MatchedPoRow = {
  id: string;
  notes: string | null;
  status: string;
  tracking_no: string | null;
  tracking_stage: string | null;
  tracking_route: string | null;
  platform_order_no: string | null;
};

type ParcelLinkRow = {
  id: string;
  po_id: string | null;
  china_tracking_no: string | null;
  package_id: string | null;
  status: string;
  inbound_packages: { status: string } | { status: string }[] | null;
};

export interface BagSyncSummary {
  matchedPoCount: number;
  linkedPackagesCount: number;
  linkedParcelsCount: number;
  splitBoxesAdded: number;
  statusUpdatedCount: number;
  deliveredCount: number;
  consolidatedBagsMatched: number;
}

async function findMatchingOpenPos(
  supabase: SupabaseClient,
  orderNos: string[],
  chinaNos: string[],
  phNos: string[]
): Promise<{ pos: MatchedPoRow[]; parcels: ParcelLinkRow[] }> {
  const poMap = new Map<string, MatchedPoRow>();
  const parcelMap = new Map<string, ParcelLinkRow>();
  const poCols = 'id, notes, status, tracking_no, tracking_stage, tracking_route, platform_order_no';
  const parcelCols = 'id, po_id, china_tracking_no, package_id, status, inbound_packages(status)';

  const addPos = (rows: MatchedPoRow[] | null) => {
    for (const r of rows || []) {
      if (r.notes === 'STAFF_DRAFT' || OPEN_PO_EXCLUDED.includes(r.status)) continue;
      if (r.tracking_route && r.tracking_route !== 'china_import') continue;
      poMap.set(r.id, r);
    }
  };

  if (orderNos.length > 0) {
    const { data, error } = await supabase
      .from('purchase_orders')
      .select(poCols)
      .in('platform_order_no', orderNos);
    if (error) throw error;
    addPos(data as MatchedPoRow[] | null);
  }

  const allTrackingNos = Array.from(new Set([...chinaNos, ...phNos]));
  if (allTrackingNos.length > 0) {
    const { data, error } = await supabase
      .from('purchase_orders')
      .select(poCols)
      .in('tracking_no', allTrackingNos);
    if (error) throw error;
    addPos(data as MatchedPoRow[] | null);
  }

  if (chinaNos.length > 0) {
    const { data, error } = await supabase
      .from('inbound_parcels')
      .select(parcelCols)
      .in('china_tracking_no', chinaNos);
    if (error) throw error;
    for (const p of (data || []) as ParcelLinkRow[]) {
      parcelMap.set(p.id, p);
    }
  }

  if (phNos.length > 0) {
    const { data: pkgs, error: pkgErr } = await supabase
      .from('inbound_packages')
      .select('id')
      .in('ph_tracking_no', phNos);
    if (pkgErr) throw pkgErr;
    const pkgIds = (pkgs || []).map((p: { id: string }) => p.id);
    if (pkgIds.length > 0) {
      const { data, error } = await supabase
        .from('inbound_parcels')
        .select(parcelCols)
        .in('package_id', pkgIds);
      if (error) throw error;
      for (const p of (data || []) as ParcelLinkRow[]) {
        parcelMap.set(p.id, p);
      }
    }
  }

  const extraPoIds = Array.from(
    new Set(
      Array.from(parcelMap.values())
        .map((p) => p.po_id)
        .filter((id): id is string => Boolean(id) && !poMap.has(id!))
    )
  );
  if (extraPoIds.length > 0) {
    const { data, error } = await supabase
      .from('purchase_orders')
      .select(poCols)
      .in('id', extraPoIds);
    if (error) throw error;
    addPos(data as MatchedPoRow[] | null);
  }

  return { pos: Array.from(poMap.values()), parcels: Array.from(parcelMap.values()) };
}

export async function syncCapturedConsolidatedBags(
  supabase: SupabaseClient,
  bags: CapturedConsolidatedBag[],
  actorName: string,
  defaultWarehouseId: string | null
): Promise<BagSyncSummary> {
  const summary: BagSyncSummary = {
    matchedPoCount: 0,
    linkedPackagesCount: 0,
    linkedParcelsCount: 0,
    splitBoxesAdded: 0,
    statusUpdatedCount: 0,
    deliveredCount: 0,
    consolidatedBagsMatched: 0,
  };
  const seenPkgIds = new Set<string>();
  const seenPoIds = new Set<string>();

  for (const bag of bags) {
    const phSet = new Set<string>();
    const chinaSet = new Set<string>();
    for (const raw of [...(bag.phTrackingNos || []), ...(bag.chinaTrackingNos || [])]) {
      const cls = classifyTrackingCode(String(raw || '').trim());
      // A consolidator number is shared by several J&T bags: never a bag (2026-12-07).
      if (cls.kind === 'ph_waybill' && cls.courier !== 'Consolidator') phSet.add(cls.normalized);
      else if (cls.kind === 'china_express') chinaSet.add(cls.normalized);
    }
    const phNos = Array.from(phSet);
    const chinaNos = Array.from(chinaSet);
    const orderNos = Array.from(
      new Set((bag.platformOrderNos || []).map((n) => String(n || '').trim()).filter((n) => PDD_ORDER_RE.test(n)))
    );
    // One bag = exactly one PH number. Two or more means a list of bags (older extension builds
    // merged a whole order page into one "bag"); none means nothing to put the boxes in.
    if (phNos.length !== 1) continue;

    const primaryPhNo = phNos[0];
    const jnt91 = JNT_91_RE.test(primaryPhNo) ? primaryPhNo : null;
    const detected = detectPddTrackingStage(
      {
        platformOrderNo: orderNos[0] || '',
        chinaTrackingNos: chinaNos,
        phTrackingNos: phNos,
        statusText: bag.statusText || null,
        latestEvent: bag.latestEvent || null,
        traceEvents: bag.traceEvents || [],
        isDelivered: Boolean(bag.isDelivered),
        deliveredAt: bag.deliveredAt || null,
      },
      phNos,
      chinaNos
    );
    if (detected.isCancelled) continue;

    const { pos, parcels } = await findMatchingOpenPos(supabase, orderNos, chinaNos, phNos);
    if (pos.length === 0) continue;
    summary.consolidatedBagsMatched += 1;

    const isDeliveredNow = detected.stage === 'delivered';
    const deliveredIso = isDeliveredNow ? bag.deliveredAt || new Date().toISOString() : null;
    let primaryPkgId: string | null = null;

    if (primaryPhNo) {
      const entries = new Map<string, PackageInput>([
        [
          primaryPhNo,
          {
            courier: bag.courier || (jnt91 ? 'J&T Express' : 'J&T / PH Courier'),
            isDelivered: isDeliveredNow,
            deliveredIso,
          },
        ],
      ]);
      const pkgMap = await prefetchInboundPackages(supabase, entries, 'Pinduoduo', defaultWarehouseId);
      primaryPkgId = pkgMap.get(primaryPhNo) || null;
      if (primaryPkgId && !seenPkgIds.has(primaryPkgId)) {
        seenPkgIds.add(primaryPkgId);
        summary.linkedPackagesCount += 1;
      }
    }

    let bagLinkedAny = false;
    if (primaryPkgId) {
      for (const p of parcels) {
        if (!p.po_id || !pos.some((po) => po.id === p.po_id)) continue;
        const pkgObj = Array.isArray(p.inbound_packages) ? p.inbound_packages[0] : p.inbound_packages;
        const lockedInOpenedBag =
          p.package_id && p.package_id !== primaryPkgId && !['in_transit', 'delivered'].includes(pkgObj?.status || '');
        if (lockedInOpenedBag || p.package_id === primaryPkgId) continue;
        await supabase
          .from('inbound_parcels')
          .update({
            package_id: primaryPkgId,
            status: p.status === 'expected' ? 'in_bag' : p.status,
            updated_at: new Date().toISOString(),
          })
          .eq('id', p.id);
        summary.linkedParcelsCount += 1;
        bagLinkedAny = true;
      }

      // No split boxes are added from a bag: its China numbers can belong to other orders in it.
      // An order's own split boxes come from its own order entry (regular sync).
    }

    for (const po of pos) {
      if (!seenPoIds.has(po.id)) {
        seenPoIds.add(po.id);
        summary.matchedPoCount += 1;
      }
      const poUpdate: Record<string, string> = {};
      // Only the bag's own number (how a bag fills itself on the outer scan), never a box #
      // from the bag list: it can be another order's box.
      if (!po.tracking_no && jnt91) poUpdate.tracking_no = jnt91;
      let stageAdvanced = false;
      if (detected.stage && isStageForward(po.tracking_stage, detected.stage)) {
        poUpdate.tracking_stage = detected.stage;
        poUpdate.tracking_stage_at = detected.stage === 'delivered' ? deliveredIso! : new Date().toISOString();
        stageAdvanced = true;
        summary.statusUpdatedCount += 1;
        if (detected.stage === 'delivered') summary.deliveredCount += 1;
      }
      if (Object.keys(poUpdate).length > 0) {
        await supabase.from('purchase_orders').update(poUpdate).eq('id', po.id);
      }
      if (stageAdvanced || bagLinkedAny) {
        const note = [
          primaryPhNo ? `Bag: ${primaryPhNo}` : '',
          chinaNos.length ? `China: ${chinaNos.slice(0, 4).join(', ')}` : '',
          bag.latestEvent || bag.traceEvents?.[0] || bag.statusText || '',
        ]
          .filter(Boolean)
          .join(' · ')
          .slice(0, 280);
        await addPoEventOnce(
          supabase,
          po.id,
          stageAdvanced && detected.stage ? detected.stage : 'note',
          note || 'Synced from PDD consolidated bag',
          actorName
        );
      }
    }
  }

  return summary;
}
