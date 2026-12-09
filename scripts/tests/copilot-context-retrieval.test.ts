import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { isLikelyPaymentReceiptText, isPaymentReceiptCaption } from '@/lib/services/chatbot/chatbot-product-ranking';
import { loadSharedCatalogSnapshot } from '@/lib/services/customers/customer-profile-context';
import {
  copilotMessageOf,
  isConfirmationOnlyBurst,
  isTrivialBurst,
} from '@/lib/services/messenger-ai/messenger-context-builder';
import { isValidProductAliasPhrase } from '@/lib/services/messenger-ai/messenger-learning-service';
import { parseAnalyzedPayload } from '@/lib/services/messenger-ai/messenger-payload-parser';
import {
  buildCatalogLeafSummary,
  extractPriceHints,
  retrieveCopilotCandidateVariants,
} from '@/lib/services/messenger-ai/messenger-product-retrieval';
import {
  ACTION_PROMPT_RE,
  buildCopilotThreadContext,
} from '@/lib/services/messenger-ai/messenger-thread-context';

for (const line of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
}

async function run() {
  // 1. Thread context: Meta AI vs Sales vs Customer, noise stripping, gap markers, lastStaffQuestion
  const rawRows = [
    {
      id: '1',
      sender_type: 'agent',
      message_text: 'Your AI agent will respond.',
      created_at: '2026-12-01T01:00:00Z',
    },
    {
      id: '2',
      sender_type: 'customer',
      message_text: 'Magkano po kawa 34cm 38cm 40cm?',
      created_at: '2026-12-01T01:01:00Z',
    },
    {
      id: '3',
      sender_type: 'agent',
      message_text: 'Ang 34cm ay ₱625, 38cm ay ₱910, 40cm ay ₱965 po.',
      created_at: '2026-12-01T01:02:00Z',
    },
    {
      id: '4',
      sender_type: 'agent',
      message_text: 'Your AI agent transferred this chat to you.',
      created_at: '2026-12-01T01:03:00Z',
    },
    {
      id: '5',
      sender_type: 'agent',
      message_text: 'Hi Elbert! We wanted to follow up on your inquiry.',
      created_at: '2026-12-02T01:00:00Z',
    },
    {
      id: '6',
      sender_type: 'agent',
      message_text: 'Tuloy po ba natin yung 34cm, 38cm, 40cm kawa? Total ₱2,500 COD.',
      created_at: '2026-12-03T02:00:00Z',
    },
    {
      id: '7',
      sender_type: 'customer',
      message_text: 'Opo tuloy po.',
      created_at: '2026-12-03T02:05:00Z',
    },
  ];

  const threadCtx = buildCopilotThreadContext(rawRows, '2026-12-03T02:05:00Z');
  assert.equal(threadCtx.lines.length, 3, 'Should keep 3 clean lines before burst and strip noise');
  assert.equal(threadCtx.lines[0].speaker, 'customer');
  assert.equal(threadCtx.lines[1].speaker, 'meta_ai', 'Agent message while Meta AI owns thread should be [META AI]');
  assert.equal(threadCtx.lines[2].speaker, 'sales', 'Agent message after transfer should be [SALES]');
  assert.match(threadCtx.earlierFormatted, /--- 2 days later ---/);
  assert.match(threadCtx.lastStaffQuestion || '', /\[SALES @ .*?\]: Tuloy po ba natin/);

  // 2. Confirmation-only burst & trivial burst classification
  assert.equal(isTrivialBurst([{ text: 'Opo', imageUrl: null }]), false, '"Opo" must not be hard-dropped as trivial');
  assert.equal(isConfirmationOnlyBurst([{ text: 'Opo', imageUrl: null }]), true);
  assert.equal(isConfirmationOnlyBurst([{ text: 'Yes po', imageUrl: null }]), true);
  assert.equal(isTrivialBurst([{ text: 'Thank you po!', imageUrl: null }]), true);
  assert.equal(ACTION_PROMPT_RE.test('Tuloy po ba natin yung order nyo?'), true);
  assert.equal(ACTION_PROMPT_RE.test('Salamat po! Have a nice day.'), false);

  // 3. Payment receipt vs product photo heuristic
  assert.equal(isLikelyPaymentReceiptText('Sent ₱1,500 via GCash Ref No. 1234567890123'), true);
  assert.equal(isLikelyPaymentReceiptText('Paorder po nito'), false);
  assert.equal(isPaymentReceiptCaption('Magkano po ito? pwede hulog?'), false, 'price question keeps the photo search');
  assert.equal(isPaymentReceiptCaption('bayad ko po'), true);

  // 3b. Stickers are saved as photos: no photo for the Copilot, and a sticker-only burst is trivial
  const sticker = copilotMessageOf('[Sent a photo]', {
    image_url: 'https://scontent.xx.fbcdn.net/v/t39.1997-6/851557_369239266556155_759568595_n.png',
  });
  assert.deepEqual(sticker, { text: '[Sent a sticker]', imageUrl: null });
  assert.equal(isTrivialBurst([sticker]), true);
  const photo = copilotMessageOf('[Sent a photo]', { image_url: 'https://fbcdn.example.com/item.jpg' });
  assert.deepEqual(photo, { text: '[Sent a photo]', imageUrl: 'https://fbcdn.example.com/item.jpg' });
  assert.equal(isTrivialBurst([photo]), false);

  // 4. Real Dec 3 failure cases against live read-only catalog (ZERO Gemini calls)
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  });
  const catalog = await loadSharedCatalogSnapshot(sb);

  // Case A: Elbert Dejumo — "Opo tuloy po." after discussing Kawa 34cm, 38cm, 40cm
  const elbert = await retrieveCopilotCandidateVariants(sb, {
    psid: 'test-elbert',
    burstText: 'Opo tuloy po.',
    attachmentUrl: null,
    earlierSearchText: 'Magkano po kawa 34cm 38cm 40cm?\nTuloy po ba natin yung kawa 34cm, 38cm, 40cm with cover?',
    catalog,
    aliasRows: [],
    chatbotHint: null,
    skipVisualSearch: true,
  });
  const elbertNames = elbert.candidateVariants.map((v) => v.name.toLowerCase());
  assert.ok(
    elbertNames.some((n) => n.includes('wok') && n.includes('34cm')),
    `Expected 34cm wok in candidates, got: ${elbertNames.slice(0, 5).join(' | ')}`
  );
  assert.ok(
    elbertNames.some((n) => n.includes('wok') && n.includes('38cm')),
    `Expected 38cm wok in candidates, got: ${elbertNames.slice(0, 5).join(' | ')}`
  );
  assert.ok(
    elbertNames.some((n) => n.includes('wok') && n.includes('40cm')),
    `Expected 40cm wok in candidates, got: ${elbertNames.slice(0, 5).join(' | ')}`
  );

  // Case B: Melissa Trinilla — "yong silver serving spoon isama nlng Po"
  const melissa = await retrieveCopilotCandidateVariants(sb, {
    psid: 'test-melissa',
    burstText: 'yong silver serving spoon isama nlng Po',
    attachmentUrl: null,
    earlierSearchText: '',
    catalog,
    aliasRows: [],
    chatbotHint: null,
    skipVisualSearch: true,
  });
  const topServing = melissa.candidateVariants.find((v) => v.name.toLowerCase().includes('serving spoon'));
  assert.ok(topServing, 'Expected a Serving spoon variant');
  assert.ok(
    !topServing!.name.toLowerCase().includes('gold'),
    `Expected Silver/non-Gold serving spoon ahead of Gold, got: ${topServing!.name}`
  );

  // Case C: ALAS AGSALOG — "Ok lang maam White na lang po" after Coat and Hat Rack
  const alas = await retrieveCopilotCandidateVariants(sb, {
    psid: 'test-alas',
    burstText: 'Ok lang maam White na lang po',
    attachmentUrl: null,
    earlierSearchText: 'Available pa ba yung Coat and Hat Rack?\nBlack na lang po ang available o White?',
    catalog,
    aliasRows: [],
    chatbotHint: null,
    skipVisualSearch: true,
  });
  const alasTopNames = alas.candidateVariants.slice(0, 5).map((v) => v.name.toLowerCase());
  assert.ok(
    alasTopNames.some((n) => n.includes('coat and hat rack') && n.includes('white')),
    `Expected Coat and Hat Rack - White in top 5, got: ${alasTopNames.join(' | ')}`
  );

  // 5. Price-hint extraction & boosting
  assert.deepEqual(extractPriceHints('Mine 500 Orocan 09171869554 Dec 4 2026'), [500]);
  assert.deepEqual(extractPriceHints('40cm-₱3,564 madam'), [3564]);

  // 6. Alias hygiene guard
  assert.equal(isValidProductAliasPhrase('large po'), false);
  assert.equal(isValidProductAliasPhrase('medium combo'), false);
  assert.equal(isValidProductAliasPhrase('12 pcs cookware set'), true);

  // 7. Full-catalog leaf-name fallback + bus "lahat yan" multi-order expansion in parseAnalyzedPayload
  const catalogLeaves = buildCatalogLeafSummary(catalog);
  const floorSweeper = catalogLeaves.find((l) => l.name.toLowerCase().includes('floor sweeper') && l.name.toLowerCase().includes('green'));
  assert.ok(floorSweeper, 'Expected Floor Sweeper - GREEN in catalogLeaves');

  const dummyCtx = {
    burst: { psid: 'p1', logIds: ['1'], messages: [], chatExcerpt: 'Epadala nyo nlang sa victory lahat yan.', attachmentUrl: null },
    customer: { id: 'c1', fullName: 'Test', mobileNumber: '09171234567', addressSummary: 'Manila', storeCredit: 0 },
    openOrders: [
      { id: 'ord-1', shortId: '#ORD1', status: 'Processing', orderDate: '2026-12-01', paymentMethod: 'COD', totalAmount: 1000, balanceDue: 1000, isPrinted: false, itemsSummary: 'Item 1', items: [] },
      { id: 'ord-2', shortId: '#ORD2', status: 'Processing', orderDate: '2026-12-02', paymentMethod: 'COD', totalAmount: 500, balanceDue: 500, isPrinted: false, itemsSummary: 'Item 2', items: [] },
    ],
    recentClosedOrders: [],
    waitingPrompts: [],
    recentThread: [],
    formattedEarlierThread: '',
    lastStaffQuestion: null,
    chatbotHint: null,
    customerProfileHint: null,
    visualMatchCount: 0,
    candidateVariants: [],
    catalogLeaves,
    matchedAliases: [],
    lessons: [],
    assigneeIds: [],
    assigneeName: null,
  };

  const parsedFallback = parseAnalyzedPayload({
    actionType: 'order_edit_items',
    parsed: {
      order_id: null,
      payload: {
        createNewOrder: true,
        items: [{ op: 'add', productId: null, productName: floorSweeper!.name, quantity: 1, unitPrice: 0 }],
      },
    },
    ctx: dummyCtx,
    hasInlineImage: false,
    variantMap: new Map(),
    openOrderIds: new Set(['ord-1', 'ord-2']),
    allOrderIds: new Set(['ord-1', 'ord-2']),
  });
  assert.equal(parsedFallback.proposedPayload?.kind, 'order_edit_items');
  if (parsedFallback.proposedPayload?.kind === 'order_edit_items') {
    assert.equal(parsedFallback.proposedPayload.items[0]?.productId, floorSweeper!.id, 'Should resolve leaf productId from catalogLeaves');
  }

  const parsedBus = parseAnalyzedPayload({
    actionType: 'bus_shipping_request',
    parsed: {
      order_id: 'ord-1',
      payload: { orderIds: ['ord-1'], busCompany: 'Victory Liner', destination: 'Manila' },
    },
    ctx: dummyCtx,
    hasInlineImage: false,
    variantMap: new Map(),
    openOrderIds: new Set(['ord-1', 'ord-2']),
    allOrderIds: new Set(['ord-1', 'ord-2']),
  });
  assert.equal(parsedBus.proposedPayload?.kind, 'bus_shipping_request');
  if (parsedBus.proposedPayload?.kind === 'bus_shipping_request') {
    assert.deepEqual(parsedBus.proposedPayload.orderIds, ['ord-1', 'ord-2'], 'Should expand "lahat yan" to all open orders');
  }

  console.log('✅ All Copilot Shared Brain context & retrieval unit tests passed (0 LLM calls).');
}

run().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
