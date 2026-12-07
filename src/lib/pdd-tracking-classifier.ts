import type { PddDisputeClaim, TrackingClassification } from '@/types';

const PDD_ORDER_RE = /^\d{6}-\d{12,18}$/;
const SHOPEE_ORDER_RE = /^\d{6}[A-Z0-9]{8}$/;
const PH_JNT_12_RE = /^91\d{10}$/;
const PH_OTHER_11_13_RE = /^(11|75|78|82)\d{9,11}$/;
// 12-digit 98… = the consolidator's number, shared by a batch of boxes (owner, 2026-12-07).
// 13-14 digit 98… = a China box (printed among the boxes on the J&T bag sticker).
const CONSOLIDATOR_98_RE = /^98\d{10}$/;
const CHINA_POST_98_RE = /^98\d{11,12}$/;
const PH_SPX_RE = /^(SPEPH|PH)[A-Z0-9]{8,}$/;
const PH_FLASH_RE = /^(FE[A-Z0-9]{8,}|P\d{11,14})$/;
const PH_NINJA_RE = /^NV[A-Z0-9]{8,}$/;
const CHINA_PREFIX_RE = /^(JT|YT|SF|ZT|ST|YD|JD|EMS|DPK|JDVA)[A-Z0-9]{9,18}$/;
const CHINA_DIGITS_RE = /^\d{14,15}$/;

export function classifyTrackingCode(raw: string): TrackingClassification {
  const normalized = (raw || '').trim().replace(/\s+/g, '');
  const upper = normalized.toUpperCase();

  if (!normalized) {
    return { kind: 'unknown', normalized: '', courier: null, label: 'Empty' };
  }
  if (PDD_ORDER_RE.test(normalized)) {
    return { kind: 'pdd_order', normalized, courier: 'Pinduoduo', label: 'PDD Order #' };
  }
  if (SHOPEE_ORDER_RE.test(upper)) {
    return { kind: 'shopee_order', normalized: upper, courier: 'Shopee', label: 'Shopee Order #' };
  }
  if (PH_SPX_RE.test(upper)) {
    return { kind: 'ph_waybill', normalized: upper, courier: 'Shopee Xpress', label: 'PH Waybill (SPX)' };
  }
  if (PH_JNT_12_RE.test(normalized)) {
    return { kind: 'ph_waybill', normalized, courier: 'J&T Express', label: 'PH Waybill (J&T)' };
  }
  if (PH_FLASH_RE.test(upper)) {
    return { kind: 'ph_waybill', normalized: upper, courier: 'Flash Express', label: 'PH Waybill (Flash)' };
  }
  if (PH_NINJA_RE.test(upper)) {
    return { kind: 'ph_waybill', normalized: upper, courier: 'NinjaVan', label: 'PH Waybill (NinjaVan)' };
  }
  if (PH_OTHER_11_13_RE.test(normalized)) {
    return { kind: 'ph_waybill', normalized, courier: 'J&T / PH Courier', label: 'PH Waybill' };
  }
  if (CONSOLIDATOR_98_RE.test(normalized)) {
    return { kind: 'ph_waybill', normalized, courier: 'Consolidator', label: 'Consolidator #' };
  }
  if (CHINA_POST_98_RE.test(normalized)) {
    return { kind: 'china_express', normalized, courier: 'China Post', label: 'China Tracking # (China Post)' };
  }
  if (CHINA_PREFIX_RE.test(upper)) {
    return { kind: 'china_express', normalized: upper, courier: 'China Express', label: 'China Tracking #' };
  }
  if (CHINA_DIGITS_RE.test(normalized)) {
    return { kind: 'china_express', normalized, courier: 'China Express', label: 'China Tracking #' };
  }
  return { kind: 'unknown', normalized, courier: null, label: 'Unknown Format' };
}

export function parseTrackingBulkText(text: string): {
  pddOrders: string[];
  phWaybills: string[];
  chinaTrackings: string[];
} {
  const tokens = (text || '')
    .split(/[\s,;|]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const pddOrders = new Set<string>();
  const phWaybills = new Set<string>();
  const chinaTrackings = new Set<string>();

  for (const token of tokens) {
    const c = classifyTrackingCode(token);
    if (c.kind === 'pdd_order') pddOrders.add(c.normalized);
    // A consolidator number isn't a PH bag (shared across bags).
    else if (c.kind === 'ph_waybill' && c.courier !== 'Consolidator') phWaybills.add(c.normalized);
    else if (c.kind === 'china_express') chinaTrackings.add(c.normalized);
  }

  return {
    pddOrders: Array.from(pddOrders),
    phWaybills: Array.from(phWaybills),
    chinaTrackings: Array.from(chinaTrackings),
  };
}

export function disputeUrgencyOf(deadlineIso: string, nowMs = Date.now()): {
  level: 'red' | 'amber' | 'green';
  hoursLeft: number;
  label: string;
} {
  const diffMs = new Date(deadlineIso).getTime() - nowMs;
  const hoursLeft = Math.floor(diffMs / 3600000);
  if (hoursLeft <= 0) {
    return { level: 'red', hoursLeft: 0, label: 'Deadline passed' };
  }
  if (hoursLeft < 48) {
    return { level: 'red', hoursLeft, label: `${hoursLeft}h left` };
  }
  const days = Math.floor(hoursLeft / 24);
  if (hoursLeft < 120) {
    return { level: 'amber', hoursLeft, label: `${days}d ${hoursLeft % 24}h left` };
  }
  return { level: 'green', hoursLeft, label: `${days}d left` };
}

const CLAIM_TYPE_ZH: Record<PddDisputeClaim['claimType'], string> = {
  shortage: '少件 / 缺货 (Shortage)',
  wrong_item: '发错货 (Wrong Item)',
  damaged: '商品破损 (Damaged)',
  missing_from_bag: '集运漏装 / 丢件 (Missing from Consolidated Bag)',
  never_arrived: '未收到货 (Never Arrived)',
};

export function buildBilingualDisputePacket(claim: PddDisputeClaim): string {
  const itemLabel = claim.variantName
    ? `${claim.productName} [${claim.variantName}]`
    : claim.productName;
  if (claim.platform === 'Shopee') {
    const issueEn = claim.claimType.replace(/_/g, ' ');
    const lines = [
      '=== SHOPEE PH RETURN / REFUND DISPUTE ===',
      `Order SN: ${claim.platformOrderNo || 'N/A'}`,
      `Tracking #: ${claim.phTrackingNo || 'N/A'}`,
      `Item: ${itemLabel}`,
      `Issue: ${issueEn}`,
      `Ordered: ${claim.expectedQty} pcs | Good Received: ${claim.receivedQty} pcs | Affected/Missing: ${claim.affectedQty} pcs`,
      claim.disputeNotes ? `Notes: ${claim.disputeNotes}` : null,
      '',
      `Hello, upon unboxing this Shopee order we confirmed ${issueEn}: ordered ${claim.expectedQty} pcs, received ${claim.receivedQty} good, and ${claim.affectedQty} affected/missing. Unboxing & waybill photos are attached. Please process the refund.`,
    ];
    return lines.filter((l): l is string => l !== null).join('\n');
  }
  const issueZh = CLAIM_TYPE_ZH[claim.claimType] || claim.claimType;
  const lines = [
    '=== PINDUODUO AFTER-SALES DISPUTE / 拼多多售后申诉 ===',
    `Order # (订单号): ${claim.platformOrderNo || 'N/A'}`,
    `China Tracking (国内快递单号): ${claim.chinaTrackingNo || 'N/A'}`,
    `PH Consolidated Waybill (菲律宾集运单号): ${claim.phTrackingNo || 'N/A'}`,
    `Item (商品): ${itemLabel}`,
    `Issue (问题类型): ${issueZh}`,
    `Ordered (下单数量): ${claim.expectedQty} pcs | Good Received (实收良品): ${claim.receivedQty} pcs | Affected/Missing (缺少/问题数量): ${claim.affectedQty} pcs`,
    claim.disputeNotes ? `Notes (备注): ${claim.disputeNotes}` : null,
    '',
    `您好，此订单拆箱核对发现${issueZh}：应发 ${claim.expectedQty} 件，实收良品 ${claim.receivedQty} 件，缺少/问题 ${claim.affectedQty} 件。已附开箱与面单照片为证，请核实并安排退款，谢谢！`,
    `Hello, upon unboxing we confirmed ${claim.claimType.replace(/_/g, ' ')}: ordered ${claim.expectedQty}, received ${claim.receivedQty} good, ${claim.affectedQty} affected. Unboxing & waybill photos are attached. Please process the refund.`,
  ];
  return lines.filter((l): l is string => l !== null).join('\n');
}

/**
 * Rejects non-tracking 2D/QR payloads (e.g. `\u0012@/TA\b2`) and plain status words
 * (e.g. `DEPARTURE`) before hitting the DB or accepting a camera scan.
 */
export function isValidTrackingBarcode(raw: string): boolean {
  const clean = (raw || '').trim();
  if (!/^[A-Za-z0-9-]{6,32}$/.test(clean)) return false;
  return clean.replace(/\D/g, '').length >= 4;
}
