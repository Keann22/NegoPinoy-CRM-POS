import { ROUTE_STAGES } from '@/lib/online-order-tracking';
import { MISSING_ORDER_MAX_AGE_DAYS } from '@/lib/pdd-status-mapper';
import type { CapturedPddOrder } from '@/types';

// Not "to_cancel": a cancellation the buyer asked for can still be refused by the
// seller, and a cancel closes the missed-order alert for good.
const CANCELLED_RE =
  /(label_order_cancelled|order_cancelled|order has been cancelled|cancelled|canceled)/i;

/**
 * Delivered wording. "delivered to" only after has/was/been ("Your parcel has been
 * delivered to Juan"), never "is being delivered to you" / "will be delivered to":
 * Delivered is forward-only and starts the Refund Guard clock.
 */
export const SHOPEE_DELIVERED_RE =
  /(label_order_completed|order completed|has been delivered|was delivered|successfully delivered|parcel delivered|received by buyer|delivered to (the )?(buyer|recipient|consignee))/i;
const REFUND_RE =
  /(label_order_return_refund|return\/refund|return_refund|refund_completed|refunded|refund approved|return approved)/i;

const LOCAL_STAGE_RULES: { key: string; re: RegExp }[] = [
  { key: 'delivered', re: SHOPEE_DELIVERED_RE },
  {
    key: 'out_for_delivery',
    re: /(out for delivery|delivery driver|assigned to rider|courier is on the way|on the way to deliver)/i,
  },
  {
    key: 'arrived_hub',
    re: /(delivery hub|arrived at.*hub|reached.*hub|local hub|destination hub)/i,
  },
  {
    key: 'in_transit',
    re: /(in transit|sorting center|sorting centre|sorting facility|arrived at.*soc|departed.*facility|departed from)/i,
  },
  {
    key: 'shipped_by_seller',
    re: /(label_order_to_receive|to receive|picked up|shipped|handed over|sender has shipped|dropped off)/i,
  },
  {
    key: 'packed',
    re: /(label_order_to_ship|to ship|preparing to ship|seller is preparing|pickup scheduled|packed)/i,
  },
  {
    key: 'ordered',
    re: /(label_order_to_pay|to pay|order placed|unpaid|pending payment)/i,
  },
];

const LOCAL_STAGE_INDEX = new Map<string, number>(
  ROUTE_STAGES.local.map((s, idx) => [s.key, idx])
);

export function isLocalStageForward(
  currentStage: string | null | undefined,
  nextStage: string | null
): boolean {
  if (!nextStage) return false;
  const nextIdx = LOCAL_STAGE_INDEX.get(nextStage);
  if (nextIdx === undefined) return false;
  if (!currentStage) return true;
  const curIdx = LOCAL_STAGE_INDEX.get(currentStage);
  if (curIdx === undefined) return true;
  return nextIdx > curIdx;
}

export type ShopeeStageDetection = {
  stage: string | null;
  isCancelled: boolean;
  isRefunded: boolean;
  reason: string | null;
};

export function detectShopeeTrackingStage(
  order: CapturedPddOrder,
  phTrackingNos: string[]
): ShopeeStageDetection {
  const statusText = String(order.statusText || '').trim();
  const isRefunded = REFUND_RE.test(statusText);
  const isCancelled = !isRefunded && CANCELLED_RE.test(statusText);
  if (isCancelled) {
    return { stage: null, isCancelled: true, isRefunded: false, reason: statusText };
  }

  const events = [
    statusText,
    String(order.latestEvent || '').trim(),
    ...(order.traceEvents || []).map((t) => String(t || '').trim()),
  ].filter(Boolean);

  let bestIdx = -1;
  let bestKey: string | null = null;
  const consider = (key: string) => {
    const idx = LOCAL_STAGE_INDEX.get(key) ?? -1;
    if (idx > bestIdx) {
      bestIdx = idx;
      bestKey = key;
    }
  };

  for (const ev of events) {
    for (const rule of LOCAL_STAGE_RULES) {
      if (rule.re.test(ev)) consider(rule.key);
    }
  }
  // The extension's isDelivered flag isn't trusted on its own: v2.0.0 counted "is being
  // delivered to you" as delivered. The same texts are checked above with the fixed rule.
  if (phTrackingNos.length > 0) consider('shipped_by_seller');

  return {
    stage: bestKey,
    isCancelled: false,
    isRefunded: isRefunded || Boolean(order.isCancelledOrRefunded),
    reason: order.latestEvent || statusText || null,
  };
}

/** Prefers explicit orderPlacedAt ISO, else parses leading YYMMDD of Shopee Order SN. */
export function shopeeOrderPlacedAt(
  platformOrderNo: string | null | undefined,
  orderPlacedAtIso?: string | null
): Date | null {
  if (orderPlacedAtIso) {
    const parsed = new Date(orderPlacedAtIso);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  const m = String(platformOrderNo || '').trim().toUpperCase().match(/^(\d{2})(\d{2})(\d{2})[A-Z0-9]{8}$/);
  if (!m) return null;
  const year = 2000 + Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const at = new Date(Date.UTC(year, month - 1, day));
  return at.getUTCMonth() === month - 1 ? at : null;
}

export function isTooOldForMissingShopeeAlert(
  platformOrderNo: string,
  orderPlacedAtIso?: string | null,
  now = Date.now()
): boolean {
  const placed = shopeeOrderPlacedAt(platformOrderNo, orderPlacedAtIso);
  if (!placed) return false;
  return now - placed.getTime() > MISSING_ORDER_MAX_AGE_DAYS * 86_400_000;
}
