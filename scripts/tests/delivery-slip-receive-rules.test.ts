import assert from 'node:assert/strict';
import {
  buildPendingPosReceivesPayload,
  computeLineReceivableQty,
  parseLineReceiveDraft,
} from '../../src/lib/delivery-slip-receive-rules';
import {
  buildReceiptCounterCheckLines,
  summarizeLines,
  type RawPoItemRow,
  type RawReceiptLineRow,
} from '../../src/lib/services/purchase-receipt-check-helpers';
import type { DeliverySlipLine, DeliverySlipLineDraft } from '../../src/types';

function makeLine(overrides: Partial<DeliverySlipLine> = {}): DeliverySlipLine {
  return {
    id: 'line-1',
    description: 'Glass Pitcher 1.5L',
    matchedProductName: 'Glass Pitcher 1.5L',
    qty: 10,
    receivedQty: 0,
    status: 'pending',
    variantSplits: [],
    receive: {
      poItemId: 'poi-1',
      productId: 'prod-1',
      remainingQty: 10,
      poItemRemainingQty: 10,
      variants: null,
      pickerCount: null,
      reservedFor: null,
    },
    ...overrides,
  };
}

// 1. computeLineReceivableQty
assert.equal(computeLineReceivableQty(10, 0, 10), 10, 'full pending');
assert.equal(computeLineReceivableQty(10, 4, 6), 6, 'partial short remaining');
assert.equal(computeLineReceivableQty(10, 10, 0), 0, 'fully received');
assert.equal(computeLineReceivableQty(10, 6, 0), 0, 'closed short poItemRemaining=0');
assert.equal(computeLineReceivableQty(5, 0, 10), 5, 'shared PO item capped by line remaining');

// 2. parseLineReceiveDraft
{
  const line = makeLine();
  assert.deepEqual(parseLineReceiveDraft(line, undefined), { kind: 'empty' });
  assert.deepEqual(
    parseLineReceiveDraft(line, { qty: '10', variantCounts: {}, discrepancyReason: '' }),
    {
      kind: 'valid',
      itemId: 'poi-1',
      receivedQty: 10,
      discrepancyReason: undefined,
      isShort: false,
    },
  );
  assert.deepEqual(
    parseLineReceiveDraft(line, { qty: '12', variantCounts: {}, discrepancyReason: '' }),
    {
      kind: 'valid',
      itemId: 'poi-1',
      receivedQty: 12,
      discrepancyReason: undefined,
      isShort: false,
    },
    'over-delivery allowed without reason',
  );

  const shortNoReason = parseLineReceiveDraft(line, {
    qty: '8',
    variantCounts: {},
    discrepancyReason: '   ',
  });
  assert.equal(shortNoReason.kind, 'error', 'short without reason rejected');

  const shortWithReason = parseLineReceiveDraft(line, {
    qty: '8',
    variantCounts: {},
    discrepancyReason: 'Kulang 2 pcs',
  });
  assert.deepEqual(shortWithReason, {
    kind: 'valid',
    itemId: 'poi-1',
    receivedQty: 8,
    discrepancyReason: 'Kulang 2 pcs',
    isShort: true,
  });

  // Strict whole-number validation: decimals, zero, and negative entries are rejected (not rounded/skipped)
  assert.equal(
    parseLineReceiveDraft(line, { qty: '1.5', variantCounts: {}, discrepancyReason: '' }).kind,
    'error',
    'decimal non-variant rejected',
  );
  assert.equal(
    parseLineReceiveDraft(line, { qty: '0', variantCounts: {}, discrepancyReason: '' }).kind,
    'error',
    'zero non-variant rejected',
  );
  assert.equal(
    parseLineReceiveDraft(line, { qty: '-2', variantCounts: {}, discrepancyReason: '' }).kind,
    'error',
    'negative non-variant rejected',
  );
}

// 3. Variant product drafts
{
  const variantLine = makeLine({
    id: 'line-var',
    receive: {
      poItemId: 'poi-var',
      productId: 'prod-parent',
      remainingQty: 6,
      poItemRemainingQty: 6,
      variants: [
        { id: 'v-red', label: 'Red' },
        { id: 'v-blue', label: 'Blue' },
      ],
      pickerCount: null,
      reservedFor: null,
    },
  });

  assert.equal(
    parseLineReceiveDraft(variantLine, {
      qty: '',
      variantCounts: { 'v-red': '0', 'v-blue': '' },
      discrepancyReason: '',
    }).kind,
    'empty',
    'variant product with 0 total is empty',
  );

  assert.equal(
    parseLineReceiveDraft(variantLine, {
      qty: '',
      variantCounts: { 'v-red': '2', 'v-blue': '2' },
      discrepancyReason: '',
    }).kind,
    'error',
    'variant short without reason rejected',
  );

  assert.deepEqual(
    parseLineReceiveDraft(variantLine, {
      qty: '',
      variantCounts: { 'v-red': '4', 'v-blue': '2' },
      discrepancyReason: '',
    }),
    {
      kind: 'valid',
      itemId: 'poi-var',
      receivedQty: 6,
      variantCounts: [
        { productId: 'v-red', qty: 4 },
        { productId: 'v-blue', qty: 2 },
      ],
      discrepancyReason: undefined,
      isShort: false,
    },
  );

  assert.equal(
    parseLineReceiveDraft(variantLine, {
      qty: '',
      variantCounts: { 'v-red': '1.5', 'v-blue': '2' },
      discrepancyReason: '',
    }).kind,
    'error',
    'decimal variant count rejected',
  );
  assert.equal(
    parseLineReceiveDraft(variantLine, {
      qty: '',
      variantCounts: { 'v-red': '-1', 'v-blue': '2' },
      discrepancyReason: '',
    }).kind,
    'error',
    'negative variant count rejected',
  );
}

// 4. buildPendingPosReceivesPayload — empty, single, multiple, and shared poItemId aggregation
{
  const l1 = makeLine({ id: 'l1' });
  const emptyRes = buildPendingPosReceivesPayload([l1], {});
  assert.equal(emptyRes.ok, false, 'empty payload returns error');

  const l2 = makeLine({
    id: 'l2',
    qty: 5,
    receive: {
      poItemId: 'poi-2',
      productId: 'prod-2',
      remainingQty: 5,
      poItemRemainingQty: 5,
      variants: null,
      pickerCount: null,
      reservedFor: null,
    },
  });

  const multiRes = buildPendingPosReceivesPayload([l1, l2], {
    l1: { qty: '10', variantCounts: {}, discrepancyReason: '' },
    l2: { qty: '4', variantCounts: {}, discrepancyReason: '1 broken' },
  });
  assert.deepEqual(multiRes, {
    ok: true,
    receives: [
      { itemId: 'poi-1', receivedQty: 10, seenRemainingQty: 10 },
      { itemId: 'poi-2', receivedQty: 4, seenRemainingQty: 5, discrepancyReason: '1 broken' },
    ],
    lineIds: ['l1', 'l2'],
  });

  // Two receipt lines sharing one poItemId merge into 1 payload item
  const sharedA = makeLine({
    id: 'sa',
    qty: 3,
    receive: {
      poItemId: 'poi-shared',
      productId: 'prod-shared',
      remainingQty: 3,
      poItemRemainingQty: 8,
      variants: [
        { id: 'v1', label: 'S' },
        { id: 'v2', label: 'M' },
      ],
      pickerCount: null,
      reservedFor: null,
    },
  });
  const sharedB = makeLine({
    id: 'sb',
    qty: 5,
    receive: {
      poItemId: 'poi-shared',
      productId: 'prod-shared',
      remainingQty: 5,
      poItemRemainingQty: 8,
      variants: [
        { id: 'v1', label: 'S' },
        { id: 'v2', label: 'M' },
      ],
      pickerCount: null,
      reservedFor: null,
    },
  });
  const drafts: Record<string, DeliverySlipLineDraft> = {
    sa: { qty: '', variantCounts: { v1: '2' }, discrepancyReason: 'short batch A' },
    sb: { qty: '', variantCounts: { v1: '1', v2: '4' }, discrepancyReason: '' },
  };
  const mergedRes = buildPendingPosReceivesPayload([sharedA, sharedB], drafts);
  assert.deepEqual(mergedRes, {
    ok: true,
    receives: [
      {
        itemId: 'poi-shared',
        receivedQty: 7,
        seenRemainingQty: 8,
        variantCounts: [
          { productId: 'v1', qty: 3 },
          { productId: 'v2', qty: 4 },
        ],
        discrepancyReason: 'short batch A',
      },
    ],
    lineIds: ['sa', 'sb'],
  });

  // If line A is short (with reason) and line B is over so total >= seenRemainingQty, omit discrepancyReason.
  const mergedFullRes = buildPendingPosReceivesPayload([sharedA, sharedB], {
    sa: { qty: '', variantCounts: { v1: '2' }, discrepancyReason: 'short batch A' },
    sb: { qty: '', variantCounts: { v1: '2', v2: '4' }, discrepancyReason: '' },
  });
  assert.deepEqual(mergedFullRes, {
    ok: true,
    receives: [
      {
        itemId: 'poi-shared',
        receivedQty: 8,
        seenRemainingQty: 8,
        variantCounts: [
          { productId: 'v1', qty: 4 },
          { productId: 'v2', qty: 4 },
        ],
      },
    ],
    lineIds: ['sa', 'sb'],
  });
}

// 5. buildReceiptCounterCheckLines + summarizeLines — closed-short 0-received vs open pending
{
  const makeRawLine = (id: string, qty: number, createdAt: string): RawReceiptLineRow => ({
    id,
    photo_id: null,
    created_at: createdAt,
    raw_text: 'Glass Pitcher',
    description: 'Glass Pitcher',
    code: null,
    qty,
    unit_cost: 100,
    status: 'recorded',
    product_id: 'prod-1',
    po_id: 'po-1',
    matched_by: 'manual',
    resolved_by_name: 'Jas',
    resolved_at: createdAt,
    products: { id: 'prod-1', name: 'Glass Pitcher', variant_name: null },
  });

  const makeDeps = (pois: RawPoItemRow[]) => ({
    matchPoItems: (poId: string, productId: string) =>
      pois.filter((p) => p.po_id === poId && p.product_id === productId),
    movementsByPoItem: new Map(),
    fallbackMovementsByRoot: new Map(),
    poIdByFallbackItem: new Map(),
  });

  // 5a. 0-received closed-short PO item -> 'short' + 'mismatch'
  const closedShortZero = buildReceiptCounterCheckLines(
    [makeRawLine('rl-1', 5, '2026-12-12T00:00:00Z')],
    '2026-12-12T00:00:00Z',
    makeDeps([
      {
        id: 'poi-1',
        po_id: 'po-1',
        product_id: 'prod-1',
        expected_qty: 0,
        received_qty: 0,
        unit_cost: 100,
        status: 'received',
        products: { id: 'prod-1', name: 'Glass Pitcher', variant_name: null },
      },
    ]),
  );
  assert.equal(closedShortZero[0].checkStatus, 'short', '0-received closed-short line is short');
  assert.equal(summarizeLines(closedShortZero, null).overallStatus, 'mismatch');

  // 5b. 0-received open PO item -> 'pending' + 'waiting'
  const openZero = buildReceiptCounterCheckLines(
    [makeRawLine('rl-1', 5, '2026-12-12T00:00:00Z')],
    '2026-12-12T00:00:00Z',
    makeDeps([
      {
        id: 'poi-1',
        po_id: 'po-1',
        product_id: 'prod-1',
        expected_qty: 5,
        received_qty: 0,
        unit_cost: 100,
        status: 'pending_receipt',
        products: { id: 'prod-1', name: 'Glass Pitcher', variant_name: null },
      },
    ]),
  );
  assert.equal(openZero[0].checkStatus, 'pending', '0-received open line is pending');
  assert.equal(summarizeLines(openZero, null).overallStatus, 'waiting');

  // 5c. Merged 2-line receipt closed short after 3 of 8 received -> Line A matched, Line B short
  const mergedClosedShort = buildReceiptCounterCheckLines(
    [
      makeRawLine('rl-a', 3, '2026-12-12T00:00:00Z'),
      makeRawLine('rl-b', 5, '2026-12-12T00:01:00Z'),
    ],
    '2026-12-12T00:00:00Z',
    makeDeps([
      {
        id: 'poi-1',
        po_id: 'po-1',
        product_id: 'prod-1',
        expected_qty: 3,
        received_qty: 3,
        unit_cost: 100,
        status: 'received',
        products: { id: 'prod-1', name: 'Glass Pitcher', variant_name: null },
      },
    ]),
  );
  assert.equal(mergedClosedShort[0].checkStatus, 'matched', 'merged line A matched');
  assert.equal(mergedClosedShort[1].checkStatus, 'short', 'merged line B closed short is short');
}

console.log('DELIVERY_SLIP_RECEIVE_RULES_PASSED');
