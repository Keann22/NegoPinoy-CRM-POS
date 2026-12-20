import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  signShopToken,
  verifyShopToken,
  buildSignedShopUrl,
  signShopOrderReceiptToken,
  verifyShopOrderReceiptToken,
} from '../../src/lib/shop/shop-token';
import {
  classifyCustomerOrderReply,
  computePaymentPlanBreakdown,
  describeShopPriceChanges,
  shopNamesLikelySamePerson,
  evaluateOrderVerificationChecks,
  extractWebOrderCode,
  maskAddress,
  maskPhPhone,
} from '../../src/lib/shop/shop-rules';
import {
  findOpenShopOrderForThread,
  handlePendingShopOrderVerification,
  maybeAppendSignedShopLink,
  tryVerifyShopOrderOnBypassedThread,
} from '../../src/lib/services/chatbot/chatbot-shop-verifier';
import {
  isHiddenOrInvalidShopProduct,
  isUuid,
  loadEffectiveFlagsForProducts,
  sanitizePostgrestSearch,
} from '../../src/lib/services/shop/shop-order-access';
import { getPublicShopOrderStatus } from '../../src/lib/services/shop/shop-order-session';
import {
  sanitizeCustomerFacingText,
  toMessengerText,
} from '../../src/lib/services/chatbot/chatbot-text-guards';
import type { ChatbotSettings, MatchedProductContext } from '../../src/types';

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
// Audit 2026-12-16: cancel words inside a yes or a change request are not a cancellation
assert.equal(classifyCustomerOrderReply('Confirm po, wag na po yung insurance'), 'edit_or_question');
assert.equal(classifyCustomerOrderReply('Sige po, hindi na po ako magpapalit ng kulay'), 'edit_or_question');
assert.equal(classifyCustomerOrderReply('CONFIRM WEB-AB12 po, bawi ako next order'), 'confirm');
assert.equal(classifyCustomerOrderReply('Wag na po'), 'cancel');
assert.equal(classifyCustomerOrderReply('Hindi na po, salamat'), 'cancel');

// Price changes between the confirmed snapshot and today's price
assert.deepEqual(
  describeShopPriceChanges(
    [{ productName: 'Wok 34cm', quantity: 1, unitPrice: 899 }, { productName: 'Lid', quantity: 2, unitPrice: 150 }],
    [{ productName: 'Wok 34cm', quantity: 1, unitPrice: 999 }, { productName: 'Lid', quantity: 2, unitPrice: 150.2 }]
  ),
  ['Wok 34cm: ₱899 → ₱999']
);

// Phone-matched customer is linked to the chat only when the name matches too
assert.equal(shopNamesLikelySamePerson('Maria Santos', 'MARIA L. SANTOS'), true);
assert.equal(shopNamesLikelySamePerson("Ma'am Maria Santos", 'Santos, Maria'), true);
assert.equal(shopNamesLikelySamePerson('Jose Rizal', 'Maria Santos'), false);
assert.equal(shopNamesLikelySamePerson('Maria', 'Maria Santos'), false);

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

// 8. Receipt token signing & verification
const recTok = signShopOrderReceiptToken('WEB-7K4M', 14, nowSec);
assert.equal(verifyShopOrderReceiptToken(recTok, 'WEB-7K4M', nowSec + 60), true);
assert.equal(verifyShopOrderReceiptToken(recTok, 'web-7k4m', nowSec + 60), true);
assert.equal(verifyShopOrderReceiptToken(recTok, 'WEB-9999', nowSec + 60), false);
assert.equal(verifyShopOrderReceiptToken(`${recTok}x`, 'WEB-7K4M', nowSec + 60), false);
assert.equal(verifyShopOrderReceiptToken(recTok, 'WEB-7K4M', nowSec + 15 * 86400), false);

// 9. Access & PostgREST helpers
assert.equal(isUuid('11111111-1111-4111-8111-111111111111'), true);
assert.equal(isUuid('not-a-uuid'), false);
assert.equal(sanitizePostgrestSearch('Dela Cruz, Maria (VIP)*%'), 'Dela Cruz Maria VIP');
assert.equal(isHiddenOrInvalidShopProduct({ name: '[DELETED] Wok', category: 'Cookware' }), true);
assert.equal(isHiddenOrInvalidShopProduct({ name: 'Rice Cooker', category: 'Archived' }), true);
assert.equal(isHiddenOrInvalidShopProduct({ name: '34cm Wok', variant_name: 'INSTALLMENT' }), true);
assert.equal(isHiddenOrInvalidShopProduct({ name: '34cm Wok', category: 'Cookware', variant_name: 'Red' }), false);

// 10. Offline Supabase mock for public status lockdown, cross-PSID hijack guard, bypassed-thread confirm, & parent flags
function makeShopMockSupabase(seed: {
  shopOrders?: Array<Record<string, unknown>>;
  flags?: Array<Record<string, unknown>>;
  replies?: Array<Record<string, unknown>>;
  notifications?: Array<Record<string, unknown>>;
}) {
  const shopOrders = [...(seed.shopOrders ?? [])];
  const flags = [...(seed.flags ?? [])];
  const replies = [...(seed.replies ?? [])];
  const notifications = [...(seed.notifications ?? [])];

  const makeChain = (table: string) => {
    const filters: Array<(r: Record<string, unknown>) => boolean> = [];
    let isSingle = false;
    let limitCount: number | null = null;
    const getRows = () => {
      if (table === 'messenger_shop_orders') return shopOrders;
      if (table === 'supplier_stock_flags') return flags;
      if (table === 'chatbot_replies') return replies;
      if (table === 'notifications') return notifications;
      return [];
    };
    const runSelect = () => {
      let out = getRows().filter((r) => filters.every((fn) => fn(r)));
      if (limitCount !== null) out = out.slice(0, limitCount);
      return isSingle ? { data: out[0] ?? null, error: null } : { data: out, error: null };
    };
    const chain: Record<string, unknown> = {
      select: () => chain,
      eq: (col: string, val: unknown) => {
        filters.push((r) => r[col] === val);
        return chain;
      },
      in: (col: string, vals: unknown[]) => {
        filters.push((r) => vals.includes(r[col]));
        return chain;
      },
      is: (col: string, val: unknown) => {
        filters.push((r) => (val === null ? r[col] == null : r[col] === val));
        return chain;
      },
      gte: () => chain,
      order: () => chain,
      limit: (n: number) => {
        limitCount = n;
        return chain;
      },
      maybeSingle: async () => {
        isSingle = true;
        return runSelect();
      },
      single: async () => {
        isSingle = true;
        return runSelect();
      },
      then: (resolve: (v: unknown) => void) => resolve(runSelect()),
      insert: async (payload: Record<string, unknown>) => {
        getRows().push({ id: `id_${getRows().length + 1}`, ...payload });
        return { data: payload, error: null };
      },
      update: (patch: Record<string, unknown>) => {
        const updFilters: Array<(r: Record<string, unknown>) => boolean> = [];
        let applied = false;
        let updated: Array<Record<string, unknown>> = [];
        const applyOnce = () => {
          if (applied) return;
          applied = true;
          const store = getRows();
          updated = [];
          for (let i = 0; i < store.length; i++) {
            if (updFilters.every((fn) => fn(store[i]))) {
              store[i] = { ...store[i], ...patch };
              updated.push(store[i]);
            }
          }
        };
        const updChain: Record<string, unknown> = {
          eq: (col: string, val: unknown) => {
            updFilters.push((r) => r[col] === val);
            return updChain;
          },
          is: (col: string, val: unknown) => {
            updFilters.push((r) => (val === null ? r[col] == null : r[col] === val));
            return updChain;
          },
          in: (col: string, vals: unknown[]) => {
            updFilters.push((r) => vals.includes(r[col]));
            return updChain;
          },
          select: () => ({
            maybeSingle: async () => {
              applyOnce();
              return { data: updated[0] ?? null, error: null };
            },
            then: (resolve: (v: unknown) => void) => {
              applyOnce();
              resolve({ data: updated, error: null });
            },
          }),
          then: (resolve: (v: unknown) => void) => {
            applyOnce();
            resolve({ data: updated[0] ?? null, error: null });
          },
        };
        return updChain;
      },
    };
    return chain;
  };
  return {
    client: { from: (t: string) => makeChain(t) } as unknown as SupabaseClient,
    shopOrders,
    replies,
    notifications,
  };
}

async function runAsyncTests() {
  const sb = makeShopMockSupabase({
    shopOrders: [
      {
        id: 'ord-a',
        order_code: 'WEB-AAAA',
        psid: 'psid-victim',
        status: 'pending_confirmation',
        payment_type: 'COD',
        estimated_total: 1500,
        items_json: [],
        receiver_name: 'Maria Santos',
        receiver_phone: '09171234567',
        delivery_address: 'Brgy. 1, Quezon City, Metro Manila',
        verification_checks_json: { needsAttentionReasons: [] },
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      {
        id: 'ord-direct',
        order_code: 'WEB-BBBB',
        psid: null,
        status: 'pending_confirmation',
        payment_type: 'COD',
        estimated_total: 900,
        items_json: [],
        receiver_name: 'Juan Cruz',
        receiver_phone: '09181234567',
        delivery_address: 'Brgy. 2, Makati, Metro Manila',
        verification_checks_json: { needsAttentionReasons: [] },
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ],
    flags: [
      {
        id: 'flg-1',
        product_id: 'parent-1',
        status: 'stop_selling',
        note: 'Discontinued',
        alt_product_id: null,
        alt_product_ids: [],
        new_price: null,
        check_again_on: null,
        set_by_name: 'Owner',
        set_at: new Date().toISOString(),
        cleared_at: null,
      },
    ],
  });

  // Public status rejects missing/mismatched tokens and allows valid ?t= or ?r=
  assert.equal(await getPublicShopOrderStatus(sb.client, 'WEB-AAAA', null, null), null);
  const wrongUserTok = signShopToken({ p: 'psid-attacker', s: 'sales' });
  assert.equal(await getPublicShopOrderStatus(sb.client, 'WEB-AAAA', wrongUserTok, null), null);
  const victimTok = signShopToken({ p: 'psid-victim', s: 'sales' });
  const victimView = await getPublicShopOrderStatus(sb.client, 'WEB-AAAA', victimTok, null);
  assert.equal(victimView?.orderCode, 'WEB-AAAA');
  const directReceipt = signShopOrderReceiptToken('WEB-BBBB');
  const directView = await getPublicShopOrderStatus(sb.client, 'WEB-BBBB', null, directReceipt);
  assert.equal(directView?.orderCode, 'WEB-BBBB');

  // Cross-PSID WEB-XXXX hijack blocked; null-psid order binds cleanly
  const hijacked = await findOpenShopOrderForThread(sb.client, 'psid-attacker', 'CONFIRM WEB-AAAA');
  assert.equal(hijacked, null);
  const bound = await findOpenShopOrderForThread(sb.client, 'psid-juan', 'CONFIRM WEB-BBBB');
  assert.equal(bound?.orderCode, 'WEB-BBBB');
  assert.equal(sb.shopOrders[1].psid, 'psid-juan');

  // Bypassed-thread CONFIRM updates status without auto-sending
  const fakeSettings = { autoSendEnabled: true } as ChatbotSettings;
  const handled = await tryVerifyShopOrderOnBypassedThread(sb.client, {
    psid: 'psid-victim',
    logsChron: [
      {
        id: 'l1',
        sender_type: 'customer',
        message_text: 'CONFIRM',
        created_at: new Date().toISOString(),
        customer_name: 'Maria Santos',
      },
    ],
    unprocLogs: [
      {
        id: 'l1',
        sender_type: 'customer',
        message_text: 'CONFIRM',
        created_at: new Date().toISOString(),
      },
    ],
    unprocIds: ['l1'],
    lastCustomerMsgAt: new Date().toISOString(),
    settings: fakeSettings,
    suppressAutoSend: true,
  });
  assert.equal(handled, true);
  assert.equal(sb.shopOrders[0].status, 'customer_confirmed');
  assert.equal(sb.replies[0].status, 'draft');

  // Already confirmed: another "ok po" is ordinary chat (no second confirmation or bell)
  const repliesBefore = sb.replies.length;
  const again = await handlePendingShopOrderVerification(sb.client, {
    psid: 'psid-victim',
    customerName: 'Maria Santos',
    latestCustomerText: 'Ok po salamat',
    openOrder: (await findOpenShopOrderForThread(sb.client, 'psid-victim', 'Ok po salamat'))!,
    settings: fakeSettings,
    lastCustomerMsgAt: new Date().toISOString(),
    sourceLogIds: [],
    checkHumanSinceAt: null,
    classifiedLogIds: [],
    suppressAutoSend: true,
  });
  assert.equal(again.handled, false);
  assert.equal(sb.replies.length, repliesBefore);

  // Sales own the chat: a plain "no" flags the order for sales, never cancels it
  const cancelledInHumanChat = await tryVerifyShopOrderOnBypassedThread(sb.client, {
    psid: 'psid-victim',
    logsChron: [{ id: 'l2', sender_type: 'customer', message_text: 'Wag na po', created_at: new Date().toISOString() }],
    unprocLogs: [{ id: 'l2', sender_type: 'customer', message_text: 'Wag na po', created_at: new Date().toISOString() }],
    unprocIds: ['l2'],
    lastCustomerMsgAt: new Date().toISOString(),
    settings: fakeSettings,
    suppressAutoSend: true,
  });
  assert.equal(cancelledInHumanChat, true);
  assert.equal(sb.shopOrders[0].status, 'needs_attention');

  // A reply the bot is still handling never undoes a sales approval
  const staleOrder = (await findOpenShopOrderForThread(sb.client, 'psid-victim', 'Wag na po'))!;
  sb.shopOrders[0] = { ...sb.shopOrders[0], status: 'converted', converted_order_id: 'pos-1' };
  const afterApproval = await handlePendingShopOrderVerification(sb.client, {
    psid: 'psid-victim',
    customerName: 'Maria Santos',
    latestCustomerText: 'Cancel nalang po',
    openOrder: staleOrder,
    settings: { autoSendEnabled: false } as ChatbotSettings,
    lastCustomerMsgAt: new Date().toISOString(),
    sourceLogIds: [],
    checkHumanSinceAt: null,
    classifiedLogIds: [],
  });
  assert.equal(afterApproval.handled, false);
  assert.equal(sb.shopOrders[0].status, 'converted');

  // Parent supplier flag propagates to child variant
  const effFlags = await loadEffectiveFlagsForProducts(sb.client, [
    { id: 'child-1', parent_id: 'parent-1' },
  ]);
  assert.equal(effFlags['child-1']?.status, 'stop_selling');

  // 8. URL protection in chatbot text guards (regression for -crm- -> -team namin-)
  const rawShopUrl =
    'https://nego-pinoy-crm-pos.vercel.app/shop/p/52ed1c99-4f02-441e-bb30-252127f7ce77?t=abc__def__123';
  const sanitizedWithUrl = sanitizeCustomerFacingText(
    `Iche-check ng CRM at Sales Copilot.\n\nPwede nyo rin pong makita dito:\n${rawShopUrl}`
  );
  assert.ok(sanitizedWithUrl.includes(rawShopUrl), `Expected intact URL, got: ${sanitizedWithUrl}`);
  assert.ok(sanitizedWithUrl.includes('Iche-check ng team namin at aming sales team.'));

  const messengerFormatted = toMessengerText(
    `**Bold** at __italic__ lang po, hindi kasama ang https://nego-pinoy-crm-pos.vercel.app/shop?t=a__b*c`
  );
  assert.ok(messengerFormatted.startsWith('Bold at italic lang po,'));
  assert.ok(messengerFormatted.includes('https://nego-pinoy-crm-pos.vercel.app/shop?t=a__b*c'));

  const inlinePunct = sanitizeCustomerFacingText(
    'Tingnan sa https://nego-pinoy-crm-pos.vercel.app/shop. Salamat!'
  );
  assert.equal(inlinePunct, 'Tingnan sa https://nego-pinoy-crm-pos.vercel.app/shop. Salamat!');

  const e2eReply = maybeAppendSignedShopLink('Hello po! Available po ito.', {
    settings: { shopLinksEnabled: true, shopBaseUrl: 'https://nego-pinoy-crm-pos.vercel.app' },
    attachShopProductId: '52ed1c99-4f02-441e-bb30-252127f7ce77',
    matchedProducts: [
      { productId: '52ed1c99-4f02-441e-bb30-252127f7ce77', name: 'Cosova Mattress' } as MatchedProductContext,
    ],
    psid: '29729107746721896',
    customerId: 'cust-1',
    shouldEscalate: false,
  });
  const e2eSanitized = sanitizeCustomerFacingText(e2eReply);
  const urlMatch = e2eSanitized.match(/https:\/\/nego-pinoy-crm-pos\.vercel\.app\/shop\/p\/[^\s]+/);
  assert.ok(urlMatch, `Expected default shop URL in sanitized reply, got: ${e2eSanitized}`);
  const parsedToken = new URL(urlMatch[0]).searchParams.get('t');
  const verifiedPayload = verifyShopToken(parsedToken);
  assert.equal(verifiedPayload?.p, '29729107746721896');

  console.log('All messenger-shop-rules tests passed!');
}

runAsyncTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
