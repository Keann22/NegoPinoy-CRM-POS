import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import {
  hasRealHumanReplyAfter,
  isPaymentCatchupCandidate,
} from '@/lib/services/messenger-ai/copilot-offhours-catchup';
import { findReadyMessageBursts } from '@/lib/services/messenger-ai/messenger-context-builder';

if (fs.existsSync('.env.local')) {
  for (const line of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
  }
}

async function run() {
  // 1. Photo bursts: payment proofs vs non-payment product/delivery/damage photos
  assert.equal(
    isPaymentCatchupCandidate([{ text: '[Sent a photo]', imageUrl: 'https://fbcdn.example.com/gcash.jpg' }]),
    true,
    'Textless screenshot must be caught up'
  );
  assert.equal(
    isPaymentCatchupCandidate([
      { text: '[Sent a photo]', imageUrl: 'https://fbcdn.example.com/jazzly.jpg' },
      {
        text: "Mrning ma'am nakapag send n AQ ng hulog yn LNG po un na send q confirmation..dq po agad na download..un pag ka transferred..",
        imageUrl: null,
      },
    ]),
    true,
    'Jazzly Luna Sunday 9:54 AM payment proof must be caught up'
  );
  assert.equal(
    isPaymentCatchupCandidate([
      { text: '[Sent a photo]', imageUrl: 'https://fbcdn.example.com/justin.jpg' },
      { text: 'Hi\nMs jes update nlng po', imageUrl: null },
    ]),
    true,
    'JUSTIN RABANO photo + update caption must be caught up'
  );

  // Stickers & non-payment photos
  assert.equal(
    isPaymentCatchupCandidate([
      {
        text: '[Sent a photo]',
        imageUrl: 'https://scontent.xx.fbcdn.net/v/t39.1997-6/851557_369239266556155_759568595_n.png',
      },
    ]),
    false,
    'Sticker-only burst must be skipped'
  );
  assert.equal(
    isPaymentCatchupCandidate([
      { text: 'Hm?', imageUrl: null },
      { text: '[Sent a photo]', imageUrl: 'https://fbcdn.example.com/prod.jpg' },
    ]),
    false,
    'Adanar Lyam Hm? product photo must be skipped'
  );
  assert.equal(
    isPaymentCatchupCandidate([
      { text: 'Get started', imageUrl: null },
      { text: '[Sent a photo]', imageUrl: 'https://fbcdn.example.com/prod2.jpg' },
      { text: 'Magkano po', imageUrl: null },
    ]),
    false,
    'Sally Villamor Cantiga product photo must be skipped'
  );
  assert.equal(
    isPaymentCatchupCandidate([
      { text: '[Sent a photo]', imageUrl: 'https://fbcdn.example.com/knife.jpg' },
      { text: 'Mam kuha po ako nito down ako 925', imageUrl: null },
    ]),
    false,
    'Marisa Costales order-intent photo must be skipped'
  );
  assert.equal(
    isPaymentCatchupCandidate([
      { text: 'Received my order today....Thank you Negosyanteng Pinoy', imageUrl: null },
      { text: '[Sent a photo]', imageUrl: 'https://fbcdn.example.com/parcel.jpg' },
    ]),
    false,
    'Juanita Ting parcel-received photo must be skipped'
  );

  // 2. Text-only bursts: explicit payment confirmations vs questions
  assert.equal(
    isPaymentCatchupCandidate([{ text: 'Nagsend na po ako ng bayad ref 0048356359409', imageUrl: null }]),
    true,
    'Text-only payment with ref number must be caught up'
  );
  assert.equal(
    isPaymentCatchupCandidate([{ text: 'ask k lang po san ko isesend ung down payment ko', imageUrl: null }]),
    false,
    'Where-to-pay question must NOT trigger catch-up'
  );
  assert.equal(
    isPaymentCatchupCandidate([{ text: 'mgkno nga po down', imageUrl: null }]),
    false,
    'How-much-down question must NOT trigger catch-up'
  );

  // 3. hasRealHumanReplyAfter: Meta AI / bot / system vs real human sales reply
  const burstLastMs = Date.parse('2026-12-13T01:56:00Z');
  assert.equal(
    hasRealHumanReplyAfter(
      [
        {
          id: '1',
          sender_type: 'agent',
          message_text: 'Na-connect na po namin kayo sa aming team para ma-check ang payment.',
          created_at: '2026-12-13T02:00:00Z',
          metadata: {},
        },
        {
          id: '2',
          sender_type: 'agent',
          message_text: 'Your AI agent transferred this chat to you.',
          created_at: '2026-12-13T02:00:02Z',
          metadata: {},
        },
        {
          id: '3',
          sender_type: 'agent',
          message_text: 'This chat was assigned to Jessa Dalangin - Vergara through an automation.',
          created_at: '2026-12-13T02:00:03Z',
          metadata: {},
        },
        {
          id: '4',
          sender_type: 'agent',
          message_text: 'Bot draft reply',
          created_at: '2026-12-13T02:01:00Z',
          metadata: { sent_by_bot: true },
        },
        {
          id: '5',
          sender_type: 'agent',
          message_text: 'Failed reply',
          created_at: '2026-12-13T02:02:00Z',
          metadata: { delivery: 'failed' },
        },
        {
          id: '6',
          sender_type: 'agent',
          message_text: 'Follow-up message',
          created_at: '2026-12-13T02:03:00Z',
          metadata: { source: 'crm_followup' },
        },
        {
          id: '7',
          sender_type: 'agent',
          message_text: 'Sige po maam wait lang po.',
          created_at: '2026-12-13T02:04:00Z',
          metadata: {},
        },
        {
          id: '8',
          sender_type: 'agent',
          message_text: 'Your AI agent transferred this chat to you.',
          created_at: '2026-12-13T02:04:05Z',
          metadata: {},
        },
      ],
      burstLastMs
    ),
    false,
    'Meta AI handoffs, system notices, bot/failed/followup rows, and pre-transfer farewells must NOT count as human replies'
  );

  assert.equal(
    hasRealHumanReplyAfter(
      [
        {
          id: '9',
          sender_type: 'agent',
          message_text: "Noted po ma'am, na-receive na po namin!",
          created_at: '2026-12-13T02:10:00Z',
          metadata: {},
        },
      ],
      burstLastMs
    ),
    true,
    'Real human sales reply after burst must return true'
  );

  // 4. Read-only live dry-run (ZERO Gemini calls, ZERO DB writes)
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (url && key) {
    const sb = createClient(url, key, { auth: { persistSession: false } });
    const { readyBursts, trivialLogIds } = await findReadyMessageBursts(sb, { maxBursts: 10 });
    const psids = readyBursts.map((b) => b.psid);
    console.log('Live dry-run readyBursts:', psids.length, 'trivial/handled skipped:', trivialLogIds.length);
    for (const b of readyBursts) {
      console.log(` - PSID=${b.psid} photo=${Boolean(b.attachmentUrl)} excerpt=${JSON.stringify(b.chatExcerpt.slice(0, 80))}`);
    }
    assert.ok(readyBursts.length <= 10, 'Should respect maxBursts cap');
    assert.equal(psids.includes('29365106979851479'), false, 'Adanar Lyam Hm? photo must not be queued');
    assert.equal(psids.includes('5684308064988216'), false, 'Sally Villamor Cantiga product photo must not be queued');
    assert.equal(psids.includes('7547632445365880'), false, 'Juanita Ting parcel-received photo must not be queued');
    assert.equal(psids.includes('28151959984399374'), false, 'Marisa Costales order-intent photo must not be queued');
  } else {
    console.log('Skipping live dry-run (no Supabase env vars in .env.local)');
  }

  console.log('ALL COPILOT OFF-HOURS CATCH-UP TESTS PASSED');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
