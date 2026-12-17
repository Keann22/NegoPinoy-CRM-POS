import assert from 'node:assert/strict';
import { computeBoxCodToApply, detectSfOnlyUnpaid } from '../../src/lib/services/spx-remittance-rules';
import type { RemittanceOrderRow } from '../../src/lib/services/spx-remittance-service';
import type { OrderBoxConfig } from '../../src/types/order.types';

function makeOrder(overrides: Partial<RemittanceOrderRow> = {}): RemittanceOrderRow {
  return {
    id: '00000000-0000-0000-0000-000000000001',
    tracking_number: 'SPEPH00000000001',
    balance_due: 0,
    amount_paid: 0,
    status: 'Shipped',
    total_amount: 0,
    payment_method: 'COD',
    installment_months: null,
    monthly_payment: null,
    shipping_payment_type: 'sf only',
    boxes_config: null,
    customer_id: '00000000-0000-0000-0000-000000000002',
    customers: { full_name: 'Test Customer' },
    payments: [],
    ...overrides,
  };
}

function makeBox(codAmount: number | undefined, id = 'box-1'): OrderBoxConfig {
  return {
    id,
    name: id,
    items: [],
    width: 10,
    height: 10,
    length: 10,
    weight: 1,
    ...(codAmount !== undefined ? { cod_amount: codAmount } : {}),
  };
}

// 1. #26A767A: Installment, DP unlogged, shipping_payment_type = 'sf only', box.cod_amount = 0, SPX ₱645, shippingFee = 0
{
  const box = makeBox(0);
  const order = makeOrder({
    payment_method: 'Installment',
    total_amount: 6393.3,
    installment_months: 3,
    monthly_payment: 1055,
    amount_paid: 0,
    balance_due: 6393.3,
    shipping_payment_type: 'sf only',
    boxes_config: [box],
  });
  const cod = computeBoxCodToApply({ order, box, availableCod: 645, shippingFee: 0, alreadyApplied: 0 });
  const sf = detectSfOnlyUnpaid(order, 645, 0, 0);
  assert.equal(cod, 0, 'Test 1: box.cod_amount=0 must yield codToApply === 0');
  assert.equal(sf.isSfOnly, true, 'Test 1: must flag as SF-only unpaid');
}

// 2. #F7B8608: COD, balance_due = 3181.50, box.cod_amount = 1181.50, SPX ₱1,292
{
  const box = makeBox(1181.5);
  const order = makeOrder({
    payment_method: 'COD',
    total_amount: 3181.5,
    balance_due: 3181.5,
    boxes_config: [box],
  });
  const cod = computeBoxCodToApply({ order, box, availableCod: 1292, shippingFee: 0, alreadyApplied: 0 });
  assert.equal(cod, 1181.5, 'Test 2: must cap gross SPX COD at box.cod_amount 1181.50');
}

// 3. #2887415: 2-box Installment (expectedDp = 2815.20, boxes [1190.20, 1625], SPX [1340, 1725])
{
  const box1 = makeBox(1190.2, 'box-1');
  const box2 = makeBox(1625, 'box-2');
  const order = makeOrder({
    payment_method: 'Installment',
    total_amount: 5575.2,
    installment_months: 3,
    monthly_payment: 920,
    amount_paid: 0,
    balance_due: 5575.2,
    boxes_config: [box1, box2],
  });
  const c1 = computeBoxCodToApply({ order, box: box1, availableCod: 1340, shippingFee: 0, alreadyApplied: 0 });
  const c2 = computeBoxCodToApply({ order, box: box2, availableCod: 1725, shippingFee: 0, alreadyApplied: c1 });
  assert.equal(c1, 1190.2, 'Test 3: box 1 capped at 1190.20');
  assert.equal(c2, 1625, 'Test 3: box 2 capped at 1625');
  assert.equal(c1 + c2, 2815.2, 'Test 3: total equals expectedDp 2815.20');
}

// 4. #9A40D20: 2-box Lay-away (balance_due = 64.50, boxes [24, 30], SPX [180, 210])
{
  const box1 = makeBox(24, 'box-1');
  const box2 = makeBox(30, 'box-2');
  const order = makeOrder({
    payment_method: 'Lay-away',
    total_amount: 6514.5,
    amount_paid: 6450,
    balance_due: 64.5,
    boxes_config: [box1, box2],
  });
  const c1 = computeBoxCodToApply({ order, box: box1, availableCod: 180, shippingFee: 0, alreadyApplied: 0 });
  const c2 = computeBoxCodToApply({ order, box: box2, availableCod: 210, shippingFee: 0, alreadyApplied: c1 });
  assert.equal(c1, 24, 'Test 4: box 1 capped at 24');
  assert.equal(c2, 30, 'Test 4: box 2 capped at 30');
  assert.equal(c1 + c2, 54, 'Test 4: total 54 (never doubled)');
}

// 5. Free Shipping (shipping_payment_type = 'free shipping', box.cod_amount = 1000, availableCod = 1000, shippingFee = -150)
{
  const box = makeBox(1000);
  const order = makeOrder({
    payment_method: 'COD',
    total_amount: 1000,
    balance_due: 1000,
    shipping_payment_type: 'free shipping',
    boxes_config: [box],
  });
  const cod = computeBoxCodToApply({ order, box, availableCod: 1000, shippingFee: -150, alreadyApplied: 0 });
  assert.equal(cod, 1000, 'Test 5: Free Shipping applies full 1000');
}

// 6. Legacy order (no box.cod_amount), shipping_payment_type = 'sf only', availableCod = 265, shippingFee = -250, processingFee = -15, balance_due = 3000
{
  const order = makeOrder({
    payment_method: 'COD',
    total_amount: 3000,
    balance_due: 3000,
    shipping_payment_type: 'sf only',
    boxes_config: null,
  });
  const sf = detectSfOnlyUnpaid(order, 265, -250, -15);
  const codIfNotBlocked = computeBoxCodToApply({ order, box: null, availableCod: 265, shippingFee: -250, alreadyApplied: 0 });
  const codApplied = sf.isSfOnly ? 0 : codIfNotBlocked;
  assert.equal(sf.isSfOnly, true, 'Test 6: fee-match detects SF-only when SF+Proc = 265');
  assert.equal(codApplied, 0, 'Test 6: SF-only block prevents posting any amount');
}

// 7. Legacy Installment (no box.cod_amount, shippingFee = 0), expectedDp = 3228.30, amount_paid = 0, availableCod = 645
{
  const order = makeOrder({
    payment_method: 'Installment',
    total_amount: 6393.3,
    installment_months: 3,
    monthly_payment: 1055,
    amount_paid: 0,
    balance_due: 6393.3,
    boxes_config: null,
  });
  const sf = detectSfOnlyUnpaid(order, 645, 0, 0);
  assert.equal(sf.isSfOnly, true, 'Test 7: legacy Installment guard flags ₱645 vs ₱3228.30 DP');
}

// 8. Legitimate small remaining DP on legacy Installment (expectedDp = 1200, amount_paid = 1000, availableCod = 350, shippingFee = -150)
{
  const order = makeOrder({
    payment_method: 'Installment',
    total_amount: 2400,
    installment_months: 3,
    monthly_payment: 400,
    amount_paid: 1000,
    balance_due: 1400,
    boxes_config: null,
  });
  const sf = detectSfOnlyUnpaid(order, 350, -150, 0);
  const cod = computeBoxCodToApply({ order, box: null, availableCod: 350, shippingFee: -150, alreadyApplied: 0 });
  assert.equal(sf.isSfOnly, false, 'Test 8: remaining DP 200 vs net COD 200 is not SF-only');
  assert.equal(cod, 200, 'Test 8: applies the remaining DP 200 (capped at what is owed)');
}

// 9. Already-paid SF-only order (balance_due = 0, box.cod_amount = 0, availableCod = 300)
{
  const box = makeBox(0);
  const order = makeOrder({
    payment_method: 'COD',
    total_amount: 1500,
    amount_paid: 1500,
    balance_due: 0,
    boxes_config: [box],
  });
  const sf = detectSfOnlyUnpaid(order, 300, 0, 0);
  const cod = computeBoxCodToApply({ order, box, availableCod: 300, shippingFee: 0, alreadyApplied: 0 });
  assert.equal(sf.isSfOnly, false, 'Test 9: balance_due = 0 is already paid, not sf_only_unpaid');
  assert.equal(cod, 0, 'Test 9: codToApply === 0');
}

// 10. Legacy COD order: SPX billed a different SF than it added at booking (Oct 30 file: 808 orders).
// Owed 1000, SPX collected 1100 (1000 + quoted SF 100), billed SF 120 -> the order is fully paid (1000), not 980.
{
  const order = makeOrder({ payment_method: 'COD', total_amount: 1000, balance_due: 1000, boxes_config: null });
  const sf = detectSfOnlyUnpaid(order, 1100, -120, 0);
  const cod = computeBoxCodToApply({ order, box: null, availableCod: 1100, shippingFee: -120, alreadyApplied: 0 });
  assert.equal(sf.isSfOnly, false, 'Test 10: not SF-only');
  assert.equal(cod, 1000, 'Test 10: posts the full 1000 owed, SF billed is not subtracted');
}

// 11. Legacy COD order where SPX added no SF (#D369316 pattern): owed 141.40, collected 142, SF billed 83.
{
  const order = makeOrder({ payment_method: 'COD', total_amount: 141.4, balance_due: 141.4, boxes_config: null });
  const sf = detectSfOnlyUnpaid(order, 142, -83, 0);
  const cod = computeBoxCodToApply({ order, box: null, availableCod: 142, shippingFee: -83, alreadyApplied: 0 });
  assert.equal(sf.isSfOnly, false, 'Test 11: not SF-only');
  assert.equal(cod, 141.4, 'Test 11: posts 141.40 (was 59 with the SF subtracted)');
}

// 12. SPX collected a bit less than its SF while the order owes a lot (#9980FA6 pattern): flag as SF-only, post 0.
{
  const order = makeOrder({ payment_method: 'COD', total_amount: 4696.5, balance_due: 4696.5, boxes_config: null });
  const sf = detectSfOnlyUnpaid(order, 670, -721, 0);
  const cod = computeBoxCodToApply({ order, box: null, availableCod: 670, shippingFee: -721, alreadyApplied: 0 });
  assert.equal(sf.isSfOnly, true, 'Test 12: SF-only (not "already recorded via another payment")');
  assert.equal(cod, 0, 'Test 12: nothing posted');
}

// 13. Small item, SPX added no SF: owed 100, collected 100, SF billed 120 -> item money, post 100.
{
  const order = makeOrder({ payment_method: 'COD', total_amount: 100, balance_due: 100, boxes_config: null });
  const sf = detectSfOnlyUnpaid(order, 100, -120, 0);
  const cod = computeBoxCodToApply({ order, box: null, availableCod: 100, shippingFee: -120, alreadyApplied: 0 });
  assert.equal(sf.isSfOnly, false, 'Test 13: COD close to what is owed is item money');
  assert.equal(cod, 100, 'Test 13: posts 100');
}

// 14. Free Shipping legacy order: COD never includes SF, so a COD below the SF charge is still item money.
{
  const order = makeOrder({ payment_method: 'COD', total_amount: 3000, balance_due: 3000, shipping_payment_type: 'free shipping', boxes_config: null });
  const sf = detectSfOnlyUnpaid(order, 150, -160, 0);
  const cod = computeBoxCodToApply({ order, box: null, availableCod: 150, shippingFee: -160, alreadyApplied: 0 });
  assert.equal(sf.isSfOnly, false, 'Test 14: free shipping is never SF-only by fee match');
  assert.equal(cod, 150, 'Test 14: posts 150');
}

console.log('SPX_REMITTANCE_RULES_TESTS_PASSED (14/14)');
