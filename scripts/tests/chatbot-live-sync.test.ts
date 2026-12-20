/**
 * Live Pancake/Meta sync & unanswered-message guard tests (zero DB, zero network, zero LLM).
 * Run: npx tsx scripts/tests/chatbot-live-sync.test.ts
 */
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ChatbotSettings, PancakeConversationMessageItem } from '@/types';
import {
  filterNewLivePancakeMessages,
  pickUnprocessedUnansweredCustomerLogs,
  prepareThreadWithLiveSync,
  syncThreadMessagesLive,
} from '@/lib/services/chatbot/chatbot-live-sync';
import { hasHumanInterventionDuringGeneration } from '@/lib/services/chatbot/chatbot-auto-dispatch';
import { getPancakeConversationMessages } from '@/lib/services/pancake/pancake-read-client';
import { firstCustomerMessageAfter } from '@/lib/services/chatbot/chatbot-handback';
import {
  isTrivialCustomerMessage,
  type ThreadLogRow,
} from '@/lib/services/chatbot/meta-thread-state';

const PAGE_ID = '101058226004061';
const PSID = '8235154196571200';

function makeMockFetch(body: Record<string, unknown>): typeof fetch {
  return (async () =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as unknown as typeof fetch;
}

function makeInMemorySupabase(seed: {
  logs: Array<ThreadLogRow & { customer_psid: string; customer_name?: string | null }>;
  sessions?: Array<Record<string, unknown>>;
  actions?: Array<Record<string, unknown>>;
}) {
  const logs = seed.logs.map((r) => ({ ...r }));
  const sessions = (seed.sessions || []).map((r) => ({ ...r }));
  const actions = (seed.actions || []).map((r) => ({ ...r }));
  let idSeq = 1;

  const client = {
    from(table: string) {
      const state: {
        filters: Array<(r: Record<string, unknown>) => boolean>;
        orderBy?: { col: string; asc: boolean };
        limitVal?: number;
        op?: 'select' | 'insert' | 'upsert' | 'update';
        payload?: Record<string, unknown>;
      } = { filters: [] };

      const runQuery = () => {
        const store =
          table === 'conversation_logs'
            ? logs
            : table === 'chatbot_sessions'
              ? sessions
              : table === 'messenger_ai_actions'
                ? actions
                : [];

        if (state.op === 'insert' && state.payload) {
          const mid = (state.payload.metadata as Record<string, unknown> | undefined)?.fb_mid;
          if (
            table === 'conversation_logs' &&
            typeof mid === 'string' &&
            logs.some((r) => r.metadata?.fb_mid === mid)
          ) {
            return { data: null, error: { code: '23505', message: 'duplicate fb_mid' } };
          }
          const newRow = {
            id: `inserted_${idSeq++}`,
            chatbot_processed_at: null,
            ...state.payload,
          };
          store.push(newRow as never);
          return { data: newRow, error: null };
        }

        if (state.op === 'upsert' && state.payload) {
          if (table === 'chatbot_sessions') {
            const idx = sessions.findIndex((s) => s.psid === state.payload!.psid);
            if (idx >= 0) sessions[idx] = { ...sessions[idx], ...state.payload };
            else sessions.push({ ...state.payload });
          }
          return { data: state.payload, error: null };
        }

        let rows = store.filter((r) => state.filters.every((fn) => fn(r as Record<string, unknown>)));
        if (state.op === 'update' && state.payload) {
          for (const r of rows) Object.assign(r, state.payload);
          return { data: rows, error: null };
        }
        if (state.orderBy) {
          const { col, asc } = state.orderBy;
          rows = [...rows].sort((a, b) => {
            const av = String((a as Record<string, unknown>)[col] || '');
            const bv = String((b as Record<string, unknown>)[col] || '');
            return asc ? av.localeCompare(bv) : bv.localeCompare(av);
          });
        }
        if (typeof state.limitVal === 'number') rows = rows.slice(0, state.limitVal);
        return { data: rows, error: null };
      };

      const builder: Record<string, unknown> = {
        select() {
          state.op = state.op ?? 'select';
          return builder;
        },
        insert(payload: Record<string, unknown>) {
          state.op = 'insert';
          state.payload = payload;
          return Promise.resolve(runQuery());
        },
        upsert(payload: Record<string, unknown>) {
          state.op = 'upsert';
          state.payload = payload;
          return Promise.resolve(runQuery());
        },
        update(payload: Record<string, unknown>) {
          state.op = 'update';
          state.payload = payload;
          return builder;
        },
        eq(col: string, val: unknown) {
          state.filters.push((r) => r[col] === val);
          return builder;
        },
        gte(col: string, val: string) {
          state.filters.push((r) => String(r[col] || '') >= val);
          return builder;
        },
        gt(col: string, val: string) {
          state.filters.push((r) => String(r[col] || '') > val);
          return builder;
        },
        order(col: string, opts?: { ascending?: boolean }) {
          state.orderBy = { col, asc: opts?.ascending !== false };
          return builder;
        },
        limit(n: number) {
          state.limitVal = n;
          return builder;
        },
        maybeSingle() {
          const res = runQuery();
          const first = Array.isArray(res.data) ? res.data[0] ?? null : res.data;
          return Promise.resolve({ data: first, error: res.error });
        },
        then(onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) {
          return Promise.resolve(runQuery()).then(onFulfilled, onRejected);
        },
      };
      return builder;
    },
  };

  return {
    supabase: client as unknown as SupabaseClient,
    logs,
    sessions,
    actions,
  };
}

async function run() {
  // 1. pickUnprocessedUnansweredCustomerLogs: stops at latest real reply (e.g. "Sige po maam")
  {
    const logs: ThreadLogRow[] = [
      {
        id: 'c1',
        sender_type: 'customer',
        message_text: '32cm po',
        created_at: '2026-12-18T06:22:25.000Z',
        chatbot_processed_at: null,
      },
      {
        id: 'a1',
        sender_type: 'agent',
        message_text: 'Sige po maam',
        created_at: '2026-12-18T06:27:13.000Z',
        chatbot_processed_at: null,
      },
    ];
    assert.deepEqual(
      pickUnprocessedUnansweredCustomerLogs(logs),
      [],
      'Should not answer customer message already followed by human reply'
    );

    // Meta handoff / failed agent delivery do NOT count as real replies
    const logsWithFailedAndHandoff: ThreadLogRow[] = [
      {
        id: 'c1',
        sender_type: 'customer',
        message_text: '32cm po',
        created_at: '2026-12-18T06:22:25.000Z',
        chatbot_processed_at: null,
      },
      {
        id: 'a_fail',
        sender_type: 'agent',
        message_text: 'Failed reply',
        created_at: '2026-12-18T06:23:00.000Z',
        metadata: { delivery: 'failed' },
      },
      {
        id: 'a_handoff',
        sender_type: 'agent',
        message_text: 'Someone from our team will help you shortly.',
        created_at: '2026-12-18T06:24:00.000Z',
      },
    ];
    assert.deepEqual(
      pickUnprocessedUnansweredCustomerLogs(logsWithFailedAndHandoff).map((l) => l.id),
      ['c1']
    );

    // New customer message after "Sige po maam" IS picked up
    const logsAfterReply: ThreadLogRow[] = [
      ...logs,
      {
        id: 'c2',
        sender_type: 'customer',
        message_text: 'Magkano po yung 32cm?',
        created_at: '2026-12-18T07:00:00.000Z',
        chatbot_processed_at: null,
      },
    ];
    assert.deepEqual(
      pickUnprocessedUnansweredCustomerLogs(logsAfterReply).map((l) => l.id),
      ['c2']
    );
  }

  // 2. filterNewLivePancakeMessages: inserts missing "Sige po maam", dedupes fb_mid & bot echo, skips old & removed
  {
    const existingLogs: ThreadLogRow[] = Array.from({ length: 60 }, (_, idx) => ({
      id: `old_${idx}`,
      sender_type: idx % 2 === 0 ? 'customer' : 'agent',
      message_text: `msg ${idx}`,
      created_at: new Date(Date.parse('2026-12-18T05:00:00.000Z') + idx * 60_000).toISOString(),
      metadata: { fb_mid: `m_old_${idx}` },
    }));
    existingLogs.push({
      id: 'bot_no_mid',
      sender_type: 'agent',
      message_text: 'Noted po sa 32cm!',
      created_at: '2026-12-18T06:28:00.000Z',
      metadata: { sent_by_bot: true },
    });

    const liveMessages: PancakeConversationMessageItem[] = [
      {
        id: 'm_ancient',
        conversationId: `${PAGE_ID}_${PSID}`,
        fromId: PAGE_ID,
        fromName: 'Negosyanteng Pinoy PH',
        text: 'Ancient message before 60-row window',
        attachmentUrl: null,
        insertedAt: '2026-12-17T01:00:00.000Z',
        isRemoved: false,
        isHidden: false,
        canReplyPrivately: false,
        privateReplyConversation: null,
        parentId: null,
      },
      {
        id: 'm_old_59',
        conversationId: `${PAGE_ID}_${PSID}`,
        fromId: PAGE_ID,
        fromName: 'Negosyanteng Pinoy PH',
        text: 'msg 59',
        attachmentUrl: null,
        insertedAt: '2026-12-18T05:59:00.000Z',
        isRemoved: false,
        isHidden: false,
        canReplyPrivately: false,
        privateReplyConversation: null,
        parentId: null,
      },
      {
        id: 'm_removed',
        conversationId: `${PAGE_ID}_${PSID}`,
        fromId: PAGE_ID,
        fromName: 'Negosyanteng Pinoy PH',
        text: 'Unsent message',
        attachmentUrl: null,
        insertedAt: '2026-12-18T06:26:00.000Z',
        isRemoved: true,
        isHidden: false,
        canReplyPrivately: false,
        privateReplyConversation: null,
        parentId: null,
      },
      {
        id: 'm_sige',
        conversationId: `${PAGE_ID}_${PSID}`,
        fromId: PAGE_ID,
        fromName: 'Negosyanteng Pinoy PH',
        text: 'Sige po maam',
        attachmentUrl: null,
        insertedAt: '2026-12-18T06:27:13.000Z',
        isRemoved: false,
        isHidden: false,
        canReplyPrivately: false,
        privateReplyConversation: null,
        parentId: null,
      },
      {
        id: 'm_bot_echo',
        conversationId: `${PAGE_ID}_${PSID}`,
        fromId: PAGE_ID,
        fromName: 'Negosyanteng Pinoy PH',
        text: 'Noted   po sa 32cm!',
        attachmentUrl: null,
        insertedAt: '2026-12-18T06:28:15.000Z',
        isRemoved: false,
        isHidden: false,
        canReplyPrivately: false,
        privateReplyConversation: null,
        parentId: null,
      },
    ];

    const toInsert = filterNewLivePancakeMessages({
      liveMessages,
      existingLogs,
      pageId: PAGE_ID,
      psid: PSID,
      fallbackCustomerName: 'Marjorie Kate',
      dedupWindowCount: 60,
    });
    assert.equal(toInsert.length, 1);
    assert.equal(toInsert[0].message_text, 'Sige po maam');
    assert.equal(toInsert[0].sender_type, 'agent');
    assert.equal(toInsert[0].metadata.fb_mid, 'm_sige');
    assert.equal(toInsert[0].metadata.source, 'pancake_live_sync');
  }

  // 3. parseMessageText via getPancakeConversationMessages: sticker vs photo
  {
    const res = await getPancakeConversationMessages({
      conversationId: `${PAGE_ID}_${PSID}`,
      pageId: PAGE_ID,
      token: 'tok',
      fetchImpl: makeMockFetch({
        success: true,
        conversation_id: `${PAGE_ID}_${PSID}`,
        messages: [
          {
            id: 'm_sticker',
            from: { id: PSID, name: 'Marjorie Kate' },
            inserted_at: '2026-12-18T13:05:38',
            message: '',
            attachments: [
              {
                type: 'sticker',
                url: 'https://scontent.xx.fbcdn.net/v/t39.1997-6/39178562_thumb.png',
              },
            ],
          },
          {
            id: 'm_photo',
            from: { id: PSID, name: 'Marjorie Kate' },
            inserted_at: '2026-12-18T13:06:00',
            message: '',
            attachments: [
              {
                type: 'photo',
                url: 'https://scontent.xx.fbcdn.net/v/t1.15752-9/proof.jpg',
              },
            ],
          },
        ],
      }),
    });
    assert.equal(res.ok, true);
    assert.equal(res.messages[0].text, '[Sent a sticker]');
    assert.equal(res.messages[0].attachmentUrl, null);
    assert.equal(res.messages[1].text, '[Sent a photo]');
    assert.equal(res.messages[1].attachmentUrl, 'https://scontent.xx.fbcdn.net/v/t1.15752-9/proof.jpg');
  }

  // 4. syncThreadMessagesLive + hasHumanInterventionDuringGeneration aborts send when human reply is in Pancake
  {
    const { supabase, logs } = makeInMemorySupabase({
      logs: [
        {
          id: 'c_32cm',
          customer_psid: PSID,
          customer_name: 'Marjorie Kate',
          sender_type: 'customer',
          message_text: '32cm po',
          created_at: '2026-12-18T06:22:25.000Z',
          chatbot_processed_at: '2026-12-18T06:25:38.000Z',
          metadata: { fb_mid: 'm_32cm' },
        },
      ],
    });
    const fetchImpl = makeMockFetch({
      success: true,
      conversation_id: `${PAGE_ID}_${PSID}`,
      messages: [
        {
          id: 'm_32cm',
          from: { id: PSID, name: 'Marjorie Kate' },
          inserted_at: '2026-12-18T06:22:25',
          message: '32cm po',
          attachments: [],
        },
        {
          id: 'm_sige',
          from: { id: PAGE_ID, name: 'Negosyanteng Pinoy PH' },
          inserted_at: '2026-12-18T06:27:13',
          message: 'Sige po maam',
          attachments: [],
        },
      ],
    });

    const syncRes = await syncThreadMessagesLive(supabase, PSID, {
      pageId: PAGE_ID,
      token: 'tok',
      fetchImpl,
      disableMetaFallback: true,
    });
    assert.equal(syncRes.ok, true);
    assert.equal(syncRes.insertedCount, 1);
    assert.equal(syncRes.insertedAgentCount, 1);
    assert.equal(logs.length, 2);

    const intervened = await hasHumanInterventionDuringGeneration(
      supabase,
      PSID,
      '2026-12-18T06:22:25.000Z',
      ['c_32cm'],
      { liveSyncOpts: { pageId: PAGE_ID, token: 'tok', fetchImpl, disableMetaFallback: true } }
    );
    assert.equal(intervened, true);
  }

  // 5. prepareThreadWithLiveSync: reproduces Marjorie Kate's 30-min take-back race and cancels it
  {
    const nowMs = Date.now();
    const askIso = new Date(nowMs - 40 * 60_000).toISOString();
    const custIso = new Date(nowMs - 35 * 60_000).toISOString();
    const sigeIso = new Date(nowMs - 30 * 60_000).toISOString();
    const pausedUntilIso = new Date(nowMs + 11 * 3_600_000).toISOString();

    const initialLogs = [
      {
        id: 'a_ask',
        customer_psid: PSID,
        customer_name: 'Marjorie Kate',
        sender_type: 'agent',
        message_text: 'Anong size po ba maam?',
        created_at: askIso,
        chatbot_processed_at: askIso,
        metadata: { fb_mid: 'm_ask' },
      },
      {
        id: 'c_32cm',
        customer_psid: PSID,
        customer_name: 'Marjorie Kate',
        sender_type: 'customer',
        message_text: '32cm po',
        created_at: custIso,
        chatbot_processed_at: custIso,
        metadata: { fb_mid: 'm_32cm' },
      },
    ];
    const { supabase, sessions } = makeInMemorySupabase({
      logs: initialLogs,
      sessions: [
        {
          psid: PSID,
          bot_paused: false,
          paused_until: pausedUntilIso,
          paused_reason: 'Human agent replied',
        },
      ],
    });

    const settings = {
      onlyAfterMetaTransfer: false,
      humanPauseHours: 12,
      quietWindowSeconds: 30,
    } as ChatbotSettings;

    const prepared = await prepareThreadWithLiveSync(supabase, {
      psid: PSID,
      initialLogsChron: initialLogs,
      existingSess: sessions[0],
      settings,
      quietSec: 30,
      liveSyncOpts: {
        pageId: PAGE_ID,
        token: 'tok',
        disableMetaFallback: true,
        fetchImpl: makeMockFetch({
          success: true,
          conversation_id: `${PAGE_ID}_${PSID}`,
          messages: [
            {
              id: 'm_ask',
              from: { id: PAGE_ID, name: 'Negosyanteng Pinoy PH' },
              inserted_at: askIso,
              message: 'Anong size po ba maam?',
              attachments: [],
            },
            {
              id: 'm_32cm',
              from: { id: PSID, name: 'Marjorie Kate' },
              inserted_at: custIso,
              message: '32cm po',
              attachments: [],
            },
            {
              id: 'm_sige',
              from: { id: PAGE_ID, name: 'Negosyanteng Pinoy PH' },
              inserted_at: sigeIso,
              message: 'Sige po maam',
              attachments: [],
            },
          ],
        }),
      },
    });

    assert.equal(prepared.liveSyncedCount, 1);
    assert.equal(prepared.handBack.action, 'none');
    assert.equal(prepared.customerLines.length, 0);
    assert.equal(prepared.cls.latestHumanReply, 'Sige po maam');
    assert.equal(sessions[0].paused_reason, 'Human agent replied');
  }

  // 6. Multi-word polite closings & stickers do not trigger 30-min take-back
  {
    assert.equal(isTrivialCustomerMessage('Ok po.. thank you😊'), true);
    assert.equal(isTrivialCustomerMessage('Sige po maam'), true);
    assert.equal(isTrivialCustomerMessage('Salamat po!'), true);
    assert.equal(isTrivialCustomerMessage('Maraming salamat po 🙏'), true);
    assert.equal(isTrivialCustomerMessage('Noted po, thank you'), true);

    assert.equal(isTrivialCustomerMessage('Yes po'), false);
    assert.equal(isTrivialCustomerMessage("Ma'am"), false);
    assert.equal(isTrivialCustomerMessage('Ok po magkano?'), false);
    assert.equal(isTrivialCustomerMessage('32cm po'), false);

    const agentAt = '2026-12-19T04:11:40.000Z';
    assert.equal(
      firstCustomerMessageAfter(
        [
          { sender: 'agent', text: 'Noted Mam Ruby', createdAt: agentAt, hasImage: false },
          { sender: 'customer', text: 'Ok po.. thank you😊', createdAt: '2026-12-19T04:13:52.000Z', hasImage: false },
          { sender: 'customer', text: '[Sent a sticker]', createdAt: '2026-12-19T04:14:00.000Z', hasImage: false },
        ],
        agentAt
      ),
      null
    );
    assert.equal(
      firstCustomerMessageAfter(
        [
          { sender: 'agent', text: 'Noted Mam Ruby', createdAt: agentAt, hasImage: false },
          { sender: 'customer', text: 'Ok po.. thank you😊', createdAt: '2026-12-19T04:13:52.000Z', hasImage: false },
          { sender: 'customer', text: '[Sent a photo]', createdAt: '2026-12-19T04:15:00.000Z', hasImage: true },
        ],
        agentAt
      ),
      '2026-12-19T04:15:00.000Z'
    );
    assert.equal(
      firstCustomerMessageAfter(
        [
          { sender: 'agent', text: 'Noted Mam Ruby', createdAt: agentAt, hasImage: false },
          { sender: 'customer', text: 'Magkano po ulit?', createdAt: '2026-12-19T04:16:00.000Z', hasImage: false },
        ],
        agentAt
      ),
      '2026-12-19T04:16:00.000Z'
    );
  }

  // 7. Expired 30-min human cooldown with waiting customer message & no missed reply triggers takeChatBackForBot
  {
    const nowMs = Date.now();
    const replyIso = new Date(nowMs - 40 * 60_000).toISOString();
    const custIso = new Date(nowMs - 35 * 60_000).toISOString();
    const initialLogs = [
      {
        id: 't1',
        customer_psid: PSID,
        customer_name: 'Marjorie Kate',
        sender_type: 'customer',
        message_text: 'Your AI agent transferred this chat to you because the customer is ready to buy.',
        created_at: new Date(nowMs - 50 * 60_000).toISOString(),
        chatbot_processed_at: replyIso,
      },
      {
        id: 'a1',
        customer_psid: PSID,
        customer_name: 'Marjorie Kate',
        sender_type: 'agent',
        message_text: 'Anong size po?',
        created_at: replyIso,
        chatbot_processed_at: replyIso,
        metadata: { fb_mid: 'm_a1' },
      },
      {
        id: 'c1',
        customer_psid: PSID,
        customer_name: 'Marjorie Kate',
        sender_type: 'customer',
        message_text: '32cm po',
        created_at: custIso,
        chatbot_processed_at: custIso,
        metadata: { fb_mid: 'm_c1' },
      },
    ];
    const actions = [
      {
        id: 'esc_1',
        psid: PSID,
        action_type: 'chatbot_escalation',
        status: 'pending_confirm',
        ai_reasoning: 'Needs sales reply',
        created_at: new Date(nowMs - 45 * 60_000).toISOString(),
      },
    ];
    const { supabase, sessions, actions: storeActions } = makeInMemorySupabase({
      logs: initialLogs,
      sessions: [
        {
          psid: PSID,
          bot_paused: false,
          paused_until: new Date(nowMs - 10 * 60_000).toISOString(),
          paused_reason: 'Human agent replied',
        },
      ],
      actions,
    });
    const prepared = await prepareThreadWithLiveSync(supabase, {
      psid: PSID,
      initialLogsChron: initialLogs,
      existingSess: sessions[0],
      settings: { onlyAfterMetaTransfer: true, humanPauseHours: 12, quietWindowSeconds: 30 } as ChatbotSettings,
      quietSec: 30,
      liveSyncOpts: {
        pageId: PAGE_ID,
        token: 'tok',
        disableMetaFallback: true,
        fetchImpl: makeMockFetch({ success: true, conversation_id: `${PAGE_ID}_${PSID}`, messages: [] }),
      },
    });
    assert.equal(prepared.handBack.action, 'take_back');
    assert.equal(prepared.customerLines.map((l) => l.id).join(','), 'c1');
    assert.equal(sessions[0].paused_until, null);
    assert.ok(String(sessions[0].paused_reason).startsWith('Bot took the chat back at '));
    assert.equal(storeActions[0].status, 'auto_superseded');
  }

  console.log('chatbot-live-sync.test.ts: ALL PASSED');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
