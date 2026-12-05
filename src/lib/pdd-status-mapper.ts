import { ROUTE_STAGES } from '@/lib/online-order-tracking';
import type { CapturedPddOrder } from '@/types';

const CANCELLED_RE = /(已退款|退款成功|交易关闭|已取消|已关闭|refunded|cancelled|order closed)/i;

const STAGE_RULES: { key: string; re: RegExp }[] = [
  { key: 'delivered', re: /(已签收|签收成功|已送达|delivered|package has been delivered|signed)/i },
  { key: 'out_for_delivery', re: /(派送中|正在派送|out for delivery|with delivery rider)/i },
  { key: 'arrived_san_jose', re: /(san jose)/i },
  { key: 'departing_parada', re: /(depart(ed|ing).*parada|parada.*depart)/i },
  { key: 'arrived_parada', re: /(arrived.*parada|parada)/i },
  { key: 'departing_pasig', re: /(depart(ed|ing).*pasig(?!\s*cb)|pasig(?!\s*cb).*depart)/i },
  { key: 'arrived_pasig', re: /(arrived.*pasig|pasig)/i },
  { key: 'departing_pasig_cb', re: /(pasig\s*cb.*depart|depart.*pasig\s*cb)/i },
  { key: 'received_by_jnt', re: /(received by j&t|j&t.*received|j&t express)/i },
  { key: 'arrived_at_warehouse', re: /(arrived at.*warehouse|ph warehouse)/i },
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

export function detectPddTrackingStage(
  order: CapturedPddOrder,
  phTrackingNos: string[],
  chinaTrackingNos: string[]
): {
  stage: string | null;
  isCancelledOrRefunded: boolean;
  reason: string | null;
} {
  const statusText = String(order.statusText || '').trim();
  const isCancelledOrRefunded = Boolean(order.isCancelledOrRefunded) || CANCELLED_RE.test(statusText);
  if (isCancelledOrRefunded) {
    return {
      stage: null,
      isCancelledOrRefunded: true,
      reason: statusText || 'Refunded / Cancelled on PDD',
    };
  }

  const combined = [
    statusText,
    String(order.latestEvent || '').trim(),
    ...(order.traceEvents || []).map((t) => String(t || '').trim()),
  ]
    .filter(Boolean)
    .join(' | ');

  let bestIdx = -1;
  let bestKey: string | null = null;

  if (order.isDelivered) {
    bestKey = 'delivered';
    bestIdx = STAGE_INDEX.get('delivered') ?? 999;
  } else {
    for (const rule of STAGE_RULES) {
      if (rule.re.test(combined)) {
        const idx = STAGE_INDEX.get(rule.key) ?? -1;
        if (idx > bestIdx) {
          bestIdx = idx;
          bestKey = rule.key;
        }
      }
    }
  }

  // Tracking number presence sets a reliable minimum floor.
  if (phTrackingNos.length > 0) {
    const jntIdx = STAGE_INDEX.get('received_by_jnt') ?? -1;
    if (jntIdx > bestIdx) {
      bestIdx = jntIdx;
      bestKey = 'received_by_jnt';
    }
  } else if (chinaTrackingNos.length > 0) {
    const shippedIdx = STAGE_INDEX.get('shipped_by_seller') ?? -1;
    if (shippedIdx > bestIdx) {
      bestIdx = shippedIdx;
      bestKey = 'shipped_by_seller';
    }
  }

  return {
    stage: bestKey,
    isCancelledOrRefunded: false,
    reason: order.latestEvent || statusText || null,
  };
}
