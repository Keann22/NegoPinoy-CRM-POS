/**
 * Chatbot -> Copilot handoff routing (no database, no AI calls): a fake Supabase client records
 * what the bridge does. Run: npx tsx scripts/tests/chatbot-copilot-handoff.test.ts
 */
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { GeneratedChatbotReply } from '@/lib/services/chatbot/chatbot-reply-engine';
import { canDirectStageNewOrder, handleChatbotCopilotHandoff } from '@/lib/services/messenger-ai/messenger-chatbot-bridge';
import { buildCopilotThreadContext, COPILOT_ACTION_HINT_RE } from '@/lib/services/messenger-ai/messenger-thread-context';

type Call = { table: string; ops: string[] };

/** Every query resolves to an empty result; no Copilot rule is enabled, so nothing past routing runs. */
function fakeSupabase(calls: Call[]): SupabaseClient {
  const builder = (call: Call): unknown =>
    new Proxy(
      {},
      {
        get(_t, prop: string) {
          if (prop === 'then') return (resolve: (v: unknown) => void) => resolve({ data: [], error: null });
          return () => {
            call.ops.push(prop);
            return builder(call);
          };
        },
      }
    );
  return {
    from(table: string) {
      const call = { table, ops: [] as string[] };
      calls.push(call);
      return builder(call);
    },
  } as unknown as SupabaseClient;
}

function reply(over: Partial<GeneratedChatbotReply> = {}): GeneratedChatbotReply {
  return {
    topic: 'product_inquiry',
    confidence: 0.8,
    shouldEscalate: false,
    escalationReason: null,
    aiReasoning: '',
    draftReply: 'Hello po',
    buyerNeeds: {},
    recommendedPicks: [],
    orderDraft: null,
    copilotHandoff: { needed: false, intent: 'none', instruction: null, orderId: null },
    aiFailed: false,
    ...over,
  } as GeneratedChatbotReply;
}

async function route(text: string, generated: GeneratedChatbotReply, attachmentUrl: string | null = null) {
  const calls: Call[] = [];
  const res = await handleChatbotCopilotHandoff(fakeSupabase(calls), {
    psid: 'test-psid',
    customerId: null,
    customerName: null,
    customerMessages: [{ id: 'log-1', text, createdAt: '2026-12-04T01:00:00Z', imageUrl: attachmentUrl }],
    chatExcerpt: text,
    attachmentUrl,
    generated,
    transferReason: null,
  });
  const markedAnalyzed = calls.some((c) => c.table === 'conversation_logs' && c.ops.includes('update'));
  const reachedCopilot = calls.some((c) => c.table === 'messenger_ai_action_rules');
  return { outcome: res.outcome, markedAnalyzed, reachedCopilot };
}

async function run() {
  // 1. A real price question: hidden from Copilot (no false-positive cards).
  let r = await route('Magkano po rice barrel 25kg?', reply());
  assert.equal(r.outcome, 'skipped_inquiry');
  assert.equal(r.markedAnalyzed, true);

  // 2. Chatbot AI failed (fallback reply): never hide the chat; it goes to Copilot.
  r = await route('Magkano po rice barrel 25kg?', reply({ aiFailed: true }));
  assert.equal(r.markedAnalyzed, false, 'failed chatbot reply must not mark logs analyzed');
  assert.equal(r.reachedCopilot, true);

  // 3. Chatbot said "no action" but the text is a payment / cancel / hold: Copilot still reads it.
  for (const text of ['Nagsend na po ako 500 sa gcash', 'Paki-cancel na lang po yung order', 'Hold muna po', 'Basag po yung dumating']) {
    r = await route(text, reply());
    assert.equal(r.markedAnalyzed, false, text);
    assert.equal(r.reachedCopilot, true, text);
  }

  // 4. A photo always goes to Copilot.
  r = await route('ito po', reply(), 'https://example.test/photo.jpg');
  assert.equal(r.markedAnalyzed, false);
  assert.equal(r.reachedCopilot, true);

  // 5. Action words: no false hits on plain questions ("address" is not "add"),
  //    but Taglish add-on/hold/reschedule/mine phrases always reach Copilot.
  assert.equal(COPILOT_ACTION_HINT_RE.test('Ano po address nyo?'), false);
  assert.equal(COPILOT_ACTION_HINT_RE.test('May kulay blue po ba?'), false);
  assert.equal(COPILOT_ACTION_HINT_RE.test('Pa-add po ng isa'), true);

  for (const text of [
    'Kuha po ako mam isabay po sa foodtrays po',
    'Wag muna po iship',
    'Sa Wednesday nyo nalang po ideliver',
    'Pahabol po ng isa',
    'mine medium 2',
  ]) {
    assert.equal(COPILOT_ACTION_HINT_RE.test(text), true, `COPILOT_ACTION_HINT_RE should match: ${text}`);
    r = await route(text, reply());
    assert.equal(r.markedAnalyzed, false, text);
    assert.equal(r.reachedCopilot, true, text);
  }

  // 7. Direct new_order staging guard: never bypass Copilot on bare reservations or missing details.
  const leafDraft = {
    items: [{ productId: 'prod-leaf-1', productName: 'Vichelena 12pcs', quantity: 1, unitPrice: 2350 }],
    paymentMethod: 'COD' as const,
    receiverName: 'Eva Lopez',
    receiverPhone: '09171234567',
    deliveryAddress: 'Taguig City',
    note: null,
  };
  assert.equal(
    canDirectStageNewOrder({
      handoff: { needed: true, intent: 'new_order', instruction: 'Customer wants to reserve VICHELENA; collect missing delivery details.', orderId: null },
      draft: { ...leafDraft, paymentMethod: null, receiverPhone: null, deliveryAddress: null },
      rawEnabledTypes: ['order_edit_items'],
      parentIds: new Set(),
      chatExcerpt: 'Opo, pa-reserve po.',
    }),
    false,
    'C024 bare reservation must fall through to Copilot'
  );
  assert.equal(
    canDirectStageNewOrder({
      handoff: { needed: true, intent: 'new_order', instruction: 'Process Eva Lopez COD order.', orderId: null },
      draft: { ...leafDraft, receiverPhone: null, deliveryAddress: null },
      rawEnabledTypes: ['order_edit_items'],
      parentIds: new Set(),
      chatExcerpt: 'Cash po yan sana hapon ideliver',
    }),
    false,
    'C008 missing delivery details must fall through to Copilot'
  );
  assert.equal(
    canDirectStageNewOrder({
      handoff: { needed: true, intent: 'new_order', instruction: 'Process confirmed COD order.', orderId: null },
      draft: leafDraft,
      rawEnabledTypes: ['order_edit_items'],
      parentIds: new Set(),
      chatExcerpt: 'Opo tuloy po COD, Eva Lopez 09171234567 Taguig City',
    }),
    true,
    'Complete confirmed COD order with leaf variant should direct-stage'
  );

  // 6. With the burst's real time as the cut-off, the customer's new messages are not repeated
  //    in the "earlier chat" part (the bridge used to pass the current time).
  const rows = [
    { id: 'a', sender_type: 'agent', message_text: 'Ano pong size ang gusto nyo?', created_at: '2026-12-04T00:50:00Z' },
    { id: 'b', sender_type: 'customer', message_text: 'Yung 38cm po, order ko na', created_at: '2026-12-04T01:00:00Z' },
  ];
  const ctx = buildCopilotThreadContext(rows, '2026-12-04T01:00:00Z');
  assert.equal(ctx.earlierFormatted.includes('Yung 38cm po'), false);
  assert.equal(ctx.earlierFormatted.includes('Ano pong size'), true);

  console.log('✅ Chatbot -> Copilot handoff routing tests passed (no database, 0 LLM calls).');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
