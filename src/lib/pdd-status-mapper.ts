import { ROUTE_STAGES } from '@/lib/online-order-tracking';
import type { CapturedPddOrder } from '@/types';

// Whole order cancelled / closed: stop tracking it.
const CANCELLED_RE = /(已取消|交易关闭|交易已关闭|订单已关闭|已关闭|cancelled|canceled|order closed)/i;
// A refund alone is NOT a cancellation: PDD settles disputes with a (partial)
// refund while we keep the item (BUSINESS_WORKFLOW "Returns to suppliers").
const REFUND_RE = /(已退款|退款成功|部分退款|refunded|refund successful)/i;

// The China domestic courier also "signs" and "delivers" (派送 / 签收) when it
// drops the box at the consolidator warehouse. Those words only mean our
// delivery when the same event is on the Philippine leg.
const CN_WAREHOUSE_RE = /(集运|仓|驿站|代收|warehouse|consolidat)/i;
const PH_LEG_RE = /(菲律宾|马尼拉|philippine|manila|\bph\b|j&t|pasig|parada|san jose|rider)/i;
const PH_DELIVERED_RE = /(已签收|签收成功|已送达|delivered|signed)/i;
const PH_OUT_FOR_DELIVERY_RE = /(派送中|正在派送|out for delivery|with delivery rider)/i;

// Tested one event at a time, so ".*" never spans two different events.
const STAGE_RULES: { key: string; re: RegExp }[] = [
  { key: 'arrived_san_jose', re: /(san jose)/i },
  { key: 'departing_parada', re: /(depart(ed|ing).*parada|parada.*depart)/i },
  { key: 'arrived_parada', re: /(parada)/i },
  { key: 'departing_pasig', re: /(depart(ed|ing).*pasig(?!\s*cb)|pasig(?!\s*cb).*depart)/i },
  { key: 'arrived_pasig', re: /(pasig(?!\s*cb))/i },
  { key: 'departing_pasig_cb', re: /(pasig\s*cb.*depart|depart.*pasig\s*cb)/i },
  { key: 'received_by_jnt', re: /(received by j&t|j&t.*received)/i },
  { key: 'arrived_at_warehouse', re: /(arrived at.*warehouse.*(\bph\b|philippine|manila)|\bph warehouse)/i },
  { key: 'picked_up_from_shipper', re: /(picked up from shipper)/i },
  { key: 'ph_customs_completed', re: /(目的国清关完成|philippines customs.*completed|import customs.*completed|清关完成.*菲律宾)/i },
  { key: 'ph_customs_in_progress', re: /(目的国清关|philippines customs|import customs|清关中)/i },
  { key: 'vessel_berthed', re: /(vessel berthed|awaiting discharge|靠港)/i },
  { key: 'arrived_ph_port', re: /(arrived.*port|philippines.*port|到达目的港|已到港)/i },
  { key: 'in_transit_to_ph', re: /(in transit to destination|已发往菲律宾|海运中|运输中.*菲律宾|已登船|已装柜)/i },
  { key: 'cn_customs_completed', re: /(出口清关完成|china customs.*completed|export customs.*completed)/i },
  { key: 'cn_customs_in_progress', re: /(出口清关|出口报关|china customs|export customs|报关中)/i },
  { key: 'dispatched_from_warehouse', re: /(集运仓已出库|已出库|dispatched from.*warehouse|合包发货)/i },
  { key: 'reached_warehouse', re: /(已到达集运仓|集运仓已签收|已入库|reached.*warehouse|arrived at consolidat)/i },
  { key: 'accepted_by_consolidator', re: /(accepted by consolidat|集运仓已揽收|等待合包)/i },
  { key: 'shipped_by_seller', re: /(卖家已发货|已发货|揽收|shipped by seller|待收货)/i },
  { key: 'packed', re: /(已打包|待发货|packed|preparing)/i },
];

const STAGE_INDEX = new Map<string, number>(
  ROUTE_STAGES.china_import.map((s, idx) => [s.key, idx])
);

export function isStageForward(
  currentStage: string | null | undefined,
  nextStage: string | null
): boolean {
  if (!nextStage) return false;
  const nextIdx = STAGE_INDEX.get(nextStage);
  if (nextIdx === undefined) return false;
  if (!currentStage) return true;
  const curIdx = STAGE_INDEX.get(currentStage);
  if (curIdx === undefined) return true;
  return nextIdx > curIdx;
}

/** Stages one event (status line or trace line) shows, delivery words gated to the PH leg. */
function stagesInEvent(text: string): string[] {
  const keys = STAGE_RULES.filter((r) => r.re.test(text)).map((r) => r.key);
  const onPhLeg = PH_LEG_RE.test(text) && !CN_WAREHOUSE_RE.test(text);
  if (onPhLeg && PH_DELIVERED_RE.test(text)) keys.push('delivered');
  if (onPhLeg && PH_OUT_FOR_DELIVERY_RE.test(text)) keys.push('out_for_delivery');
  // J&T PH writes plain English ("Your parcel has been delivered") with no place name.
  if (!CN_WAREHOUSE_RE.test(text) && /(package has been delivered|parcel has been delivered|successfully delivered)/i.test(text)) {
    keys.push('delivered');
  }
  // PDD marks the order "Awaiting review / 待评价 / Transaction successful / Completed" once receipt is confirmed.
  if (!CN_WAREHOUSE_RE.test(text) && /(交易成功|交易已完成|订单已完成|待评价|transaction successful|order completed|awaiting review)/i.test(text)) {
    keys.push('delivered');
  }
  if (!CN_WAREHOUSE_RE.test(text) && /(out for delivery|with delivery rider)/i.test(text)) {
    keys.push('out_for_delivery');
  }
  return keys;
}

export type PddStageDetection = {
  stage: string | null;
  isCancelled: boolean;
  isRefunded: boolean;
  reason: string | null;
};

export function detectPddTrackingStage(
  order: CapturedPddOrder,
  phTrackingNos: string[],
  chinaTrackingNos: string[]
): PddStageDetection {
  const statusText = String(order.statusText || '').trim();
  if (CANCELLED_RE.test(statusText)) {
    return { stage: null, isCancelled: true, isRefunded: false, reason: statusText };
  }
  // The extension's own flag (old versions) covers both; without a matching
  // status line, treat it as a refund so tracking keeps going.
  const isRefunded = REFUND_RE.test(statusText) || Boolean(order.isCancelledOrRefunded);

  const events = [statusText, String(order.latestEvent || '').trim(), ...(order.traceEvents || []).map((t) => String(t || '').trim())]
    .filter(Boolean);

  let bestIdx = -1;
  let bestKey: string | null = null;
  const consider = (key: string) => {
    const idx = STAGE_INDEX.get(key) ?? -1;
    if (idx > bestIdx) {
      bestIdx = idx;
      bestKey = key;
    }
  };
  for (const ev of events) stagesInEvent(ev).forEach(consider);

  // Tracking numbers only set a floor. The PH (J&T) waybill is assigned when the
  // consolidator bags the boxes in China, before customs and the sea trip, so it
  // proves "dispatched from warehouse", not "received by J&T".
  if (phTrackingNos.length > 0) consider('dispatched_from_warehouse');
  else if (chinaTrackingNos.length > 0) consider('shipped_by_seller');

  return {
    stage: bestKey,
    isCancelled: false,
    isRefunded,
    reason: order.latestEvent || statusText || null,
  };
}

/**
 * PDD order numbers start with the order date (YYMMDD-…). The extension sends no
 * order or delivery date, so this is the only age we have for a captured order.
 */
export function pddOrderPlacedAt(platformOrderNo: string | null | undefined): Date | null {
  const m = String(platformOrderNo || '').trim().match(/^(\d{2})(\d{2})(\d{2})-/);
  if (!m) return null;
  const year = 2000 + Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const at = new Date(Date.UTC(year, month - 1, day));
  return at.getUTCMonth() === month - 1 ? at : null;
}

/**
 * Missed-order alerts skip orders placed more than this many days ago (owner,
 * 2026-12-05: "skip orders delivered more than 7 days ago"; shipments take about
 * 2-3 weeks and there is no delivery date, so ~30 days after ordering). Older
 * orders were encoded before PDD Sync existed, usually without the order #.
 */
export const MISSING_ORDER_MAX_AGE_DAYS = 30;

export function isTooOldForMissingAlert(platformOrderNo: string, now = Date.now()): boolean {
  const placed = pddOrderPlacedAt(platformOrderNo);
  if (!placed) return false;
  return now - placed.getTime() > MISSING_ORDER_MAX_AGE_DAYS * 86_400_000;
}
