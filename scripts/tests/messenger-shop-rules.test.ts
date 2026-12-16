import assert from 'node:assert/strict';
import { signShopToken, verifyShopToken, buildSignedShopUrl } from '../../src/lib/shop/shop-token';
import {
  classifyCustomerOrderReply,
  computePaymentPlanBreakdown,
  evaluateOrderVerificationChecks,
  extractWebOrderCode,
  maskAddress,
  maskPhPhone,
} from '../../src/lib/shop/shop-rules';
import { maybeAppendSignedShopLink } from '../../src/lib/services/chatbot/chatbot-shop-verifier';
import type { MatchedProductContext } from '../../src/types';

process.env.SHOP_LINK_SECRET = 'test-shop-secret-key-2026';

// 1. Token signing & verification
const nowSec = 1_700_000_000;
const token = signShopToken(
  { p: '1234567890', c: 'cust-1', a: 'agent-1', n: 'Jessa', s: 'sales' },
  7,
  nowSec
);
const decoded = verifyShopToken(token, nowSec + 60);
assert.ok(decoded, 'Valid token should verify');
assert.equal(decoded?.p, '1234567890');
assert.equal(decoded?.c, 'cust-1');
assert.equal(decoded?.s, 'sales');

assert.equal(verifyShopToken(`${token}tampered`, nowSec + 60), null, 'Tampered token must fail');
assert.equal(verifyShopToken(token, nowSec + 8 * 86400), null, 'Expired token must fail');

// 2. Signed URL builder
const url = buildSignedShopUrl({
  productId: 'prod-123',
  psid: '1234567890',
  customerId: 'cust-1',
  source: 'bot',
  baseUrl: 'https://shop.negosyantengpinoy.ph/',
});
assert.ok(url.startsWith('https://shop.negosyantengpinoy.ph/shop/p/prod-123?t='));

// 3. PII masking
assert.equal(maskPhPhone('09171234567'), '0917 ••• 4567');
assert.equal(maskAddress('Blk 4 Lot 2, Brgy. Holy Spirit, Quezon City, Metro Manila'), '•••, Quezon City, Metro Manila');

// 4. Payment plan math (Rule 10)
const plan = computePaymentPlanBreakdown(2000, 2600);
assert.equal(plan.layawayDownpayment, 400);
assert.equal(plan.installmentDownpayment, 1300);
assert.equal(plan.installmentMonthly, 434);

// 5. Web order code extraction & reply classification
assert.equal(extractWebOrderCode('CONFIRM web-7k4m po'), 'WEB-7K4M');
assert.equal(classifyCustomerOrderReply('Confirm po!'), 'confirm');
assert.equal(classifyCustomerOrderReply('Yes po tama lahat'), 'confirm');
assert.equal(classifyCustomerOrderReply('WEB-7K4M'), 'confirm');
assert.equal(classifyCustomerOrderReply('Cancel nalang po'), 'cancel');
assert.equal(classifyCustomerOrderReply('Confirm pero palitan ng Red'), 'edit_or_question');
assert.equal(classifyCustomerOrderReply('Magkano po sf papuntang Cebu?'), 'edit_or_question');

// 6. Verification checks
const cleanChecks = evaluateOrderVerificationChecks({
  phone: '09171234567',
  address: '123 Mabini St, Brgy. San Jose, Quezon City, Metro Manila',
  allVariantsValid: true,
  hasStopSelling: false,
  supplierFlagIds: [],
  hasOverdueInstallment: false,
  phoneMatchesLinkedCustomer: true,
  isReturningSuki: true,
  paymentType: 'COD',
  suggestedAddToOrderId: 'ord-1',
  suggestedAddToShortId: '#ORD1234',
});
assert.equal(cleanChecks.phoneValid, true);
assert.equal(cleanChecks.addressComplete, true);
assert.equal(cleanChecks.needsAttentionReasons.length, 0);
assert.equal(cleanChecks.suggestedAddToShortId, '#ORD1234');

const flaggedChecks = evaluateOrderVerificationChecks({
  phone: '12345',
  address: 'Manila',
  allVariantsValid: true,
  hasStopSelling: false,
  supplierFlagIds: ['p1'],
  hasOverdueInstallment: true,
  phoneMatchesLinkedCustomer: false,
  isReturningSuki: false,
  paymentType: 'Installment',
});
assert.equal(flaggedChecks.phoneValid, false);
assert.ok(flaggedChecks.needsAttentionReasons.length >= 5);

// 7. Chatbot auto-link guardrails
const fakeMatched: MatchedProductContext[] = [
  {
    productId: 'prod-real',
    name: '34cm Wok',
    category: 'Cookware',
    sellingPrice: 1500,
    effectivePrice: 1500,
    isOnSale: false,
    installmentPrice: null,
    shelfStock: 5,
    availabilityStatus: 'available_on_hand',
    altProductNames: [],
    descriptionSnippet: '',
    imageUrl: null,
    matchSource: 'text',
  },
];
const appended = maybeAppendSignedShopLink('Heto po ang 34cm Wok (₱1,500).', {
  settings: { shopLinksEnabled: true, shopBaseUrl: 'https://nego-pinoy-crm-pos.vercel.app' },
  attachShopProductId: 'prod-real',
  matchedProducts: fakeMatched,
  psid: '1234567890',
  customerId: 'cust-1',
  hasOverdueInstallment: false,
  shouldEscalate: false,
});
assert.ok(appended.includes('https://nego-pinoy-crm-pos.vercel.app/shop/p/prod-real?t='));

const blockedHallucinated = maybeAppendSignedShopLink('Heto po.', {
  settings: { shopLinksEnabled: true, shopBaseUrl: null },
  attachShopProductId: 'prod-hallucinated',
  matchedProducts: fakeMatched,
  psid: '1234567890',
});
assert.equal(blockedHallucinated, 'Heto po.');

const blockedOverdue = maybeAppendSignedShopLink('Heto po.', {
  settings: { shopLinksEnabled: true, shopBaseUrl: null },
  attachShopProductId: 'prod-real',
  matchedProducts: fakeMatched,
  psid: '1234567890',
  hasOverdueInstallment: true,
});
assert.equal(blockedOverdue, 'Heto po.');

console.log('All messenger-shop-rules tests passed!');
