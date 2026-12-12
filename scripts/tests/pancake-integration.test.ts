/**
 * Pancake (`pages.fm`) Send & Webhook unit tests (zero live network sends, zero DB, zero LLM calls).
 * Run: npx tsx scripts/tests/pancake-integration.test.ts
 */
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  extractPageIdFromPancakeToken,
  pancakeConversationId,
  PANCAKE_MAX_IMAGE_BYTES,
  sendPancakeInboxMedia,
  sendPancakeInboxText,
  uploadPancakeMedia,
} from '@/lib/services/pancake/pancake-client';
import { sendMessengerReply } from '@/lib/services/chatbot/messenger-send-service';
import {
  ingestPancakeWebhookEvent,
  normalizePancakeTimestamp,
  parsePancakeMessagingWebhook,
  verifyPancakeWebhookSecret,
} from '@/lib/services/pancake/pancake-webhook-service';
import { maybeDispatchAutoReply } from '@/lib/services/chatbot/chatbot-auto-dispatch';
import { classifyMetaThread, pickUnansweredCustomerLogs } from '@/lib/services/chatbot/meta-thread-state';
import { acquireScanLease, releaseScanLease } from '@/lib/services/chatbot/chatbot-auto-scan';
import type { ChatbotSettings } from '@/types';

function makeFakeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.sig`;
}

interface FakeLogRow {
  id: string;
  customer_psid: string;
  sender_type: string;
  message_text: string;
  created_at: string;
  metadata?: Record<string, unknown> | null;
}

interface FakeCustomerRow {
  id: string;
  psid: string;
  full_name: string | null;
}

function fakeSupabaseForWebhook(opts: {
  existingMids?: Set<string>;
  existingLogs?: FakeLogRow[];
  customers?: FakeCustomerRow[];
  adReferrals?: Array<Record<string, unknown>>;
} = {}) {
  const existingMids = opts.existingMids ?? new Set<string>();
  const existingLogs = opts.existingLogs ?? [];
  const customers = [...(opts.customers ?? [])];
  const adReferrals = [...(opts.adReferrals ?? [])];
  const ops: Array<{ op: string; table: string; row?: Record<string, unknown> }> = [];
  const inserts: Array<{ table: string; row: Record<string, unknown> }> = [];

  const client = {
    from(table: string) {
      const filters: Record<string, unknown> = {};
      let gteVal: string | null = null;
      let lteVal: string | null = null;
      let gtVal: string | null = null;

      const queryMatches = () => {
        if (table === 'conversation_logs') {
          if (typeof filters['metadata->>fb_mid'] === 'string') {
            const mid = filters['metadata->>fb_mid'] as string;
            const hit = existingMids.has(mid)
              ? [{ id: 'existing-row-1' }]
              : existingLogs.filter((l) => l.metadata?.fb_mid === mid);
            return hit;
          }
          return existingLogs.filter((l) => {
            if (filters.customer_psid && l.customer_psid !== filters.customer_psid) return false;
            if (filters.sender_type && l.sender_type !== filters.sender_type) return false;
            if (filters.message_text && l.message_text !== filters.message_text) return false;
            if (gteVal && l.created_at < gteVal) return false;
            if (gtVal && l.created_at <= gtVal) return false;
            if (lteVal && l.created_at > lteVal) return false;
            return true;
          });
        }
        if (table === 'customers') {
          return customers.filter((c) => {
            if (filters.psid && c.psid !== filters.psid) return false;
            if (filters.id && c.id !== filters.id) return false;
            return true;
          });
        }
        if (table === 'messenger_ad_referrals') {
          return adReferrals.filter((r) => {
            if (filters.customer_psid && r.customer_psid !== filters.customer_psid) return false;
            if (gteVal && String(r.created_at || '') < gteVal) return false;
            return true;
          });
        }
        return [];
      };

      const chain: Record<string, unknown> = {
        select() {
          return chain;
        },
        eq(col: string, val: unknown) {
          filters[col] = val;
          return chain;
        },
        gte(_col: string, val: string) {
          gteVal = val;
          return chain;
        },
        gt(_col: string, val: string) {
          gtVal = val;
          return chain;
        },
        lte(_col: string, val: string) {
          lteVal = val;
          return chain;
        },
        order() {
          return chain;
        },
        limit(n: number) {
          return Promise.resolve({ data: queryMatches().slice(0, n), error: null });
        },
        maybeSingle() {
          const rows = queryMatches();
          return Promise.resolve({ data: rows[0] ?? null, error: null });
        },
        upsert(row: Record<string, unknown>) {
          ops.push({ op: 'upsert', table, row });
          if (table === 'customers' && !customers.some((c) => c.psid === row.psid)) {
            customers.push({
              id: `cust-${customers.length + 1}`,
              psid: String(row.psid),
              full_name: (row.full_name as string | null) ?? null,
            });
          }
          return Promise.resolve({ error: null });
        },
        update(patch: Record<string, unknown>) {
          return {
            eq(col: string, val: unknown) {
              ops.push({ op: 'update', table, row: patch });
              if (table === 'customers' && col === 'id') {
                const hit = customers.find((c) => c.id === val);
                if (hit && 'full_name' in patch) hit.full_name = (patch.full_name as string | null) ?? null;
              }
              return Promise.resolve({ error: null });
            },
          };
        },
        insert(row: Record<string, unknown>) {
          ops.push({ op: 'insert', table, row });
          inserts.push({ table, row });
          if (table === 'conversation_logs') {
            existingLogs.push({
              id: `log-${existingLogs.length + 1}`,
              customer_psid: String(row.customer_psid),
              sender_type: String(row.sender_type),
              message_text: String(row.message_text),
              created_at: String(row.created_at),
              metadata: (row.metadata as Record<string, unknown> | null) ?? null,
            });
          }
          if (table === 'messenger_ad_referrals') {
            adReferrals.push({ ...row, created_at: new Date().toISOString() });
          }
          return Promise.resolve({ error: null });
        },
      };
      return chain;
    },
  };
  return { client: client as unknown as SupabaseClient, inserts, ops, customers, adReferrals };
}

async function run() {
  // 1. extractPageIdFromPancakeToken
  const tok = makeFakeJwt({ page_id: '101058226004061', uid: 'u1' });
  assert.equal(extractPageIdFromPancakeToken(tok), '101058226004061');
  assert.equal(
    extractPageIdFromPancakeToken(makeFakeJwt({ id: '101058226004061', timestamp: 1795965466 })),
    '101058226004061'
  );
  assert.equal(extractPageIdFromPancakeToken('not-a-jwt'), null);
  assert.equal(extractPageIdFromPancakeToken(null), null);

  // 2. pancakeConversationId
  assert.equal(pancakeConversationId('101058226004061', '23930796483242989'), '101058226004061_23930796483242989');
  assert.equal(
    pancakeConversationId('101058226004061', '101058226004061_23930796483242989'),
    '101058226004061_23930796483242989'
  );

  // 3a. sendPancakeInboxText payload + success
  let capturedUrl = '';
  let capturedBody: Record<string, unknown> = {};
  const okFetch: typeof fetch = async (input, init) => {
    capturedUrl = String(input);
    capturedBody = JSON.parse(String(init?.body || '{}'));
    return new Response(JSON.stringify({ success: true, id: 'm_12345' }), { status: 200 });
  };
  const r1 = await sendPancakeInboxText({
    psid: '23930796483242989',
    text: 'Hello po!',
    pageId: '101058226004061',
    token: 'tok123',
    fetchImpl: okFetch,
  });
  assert.equal(r1.ok, true);
  assert.equal(r1.messageId, 'm_12345');
  assert.ok(capturedUrl.includes('/pages/101058226004061/conversations/101058226004061_23930796483242989/messages'));
  assert.ok(capturedUrl.includes('page_access_token=tok123'));
  assert.equal(capturedBody.action, 'reply_inbox');
  assert.equal(capturedBody.message, 'Hello po!');
  assert.equal('content_ids' in capturedBody, false);

  // 3b. HTTP 200 with success:false must fail
  const fail200Fetch: typeof fetch = async () =>
    new Response(JSON.stringify({ success: false, message_code: 'outside_window', message: '24h expired' }), {
      status: 200,
    });
  const r2 = await sendPancakeInboxText({
    psid: '23930796483242989',
    text: 'Late reply',
    pageId: '101058226004061',
    token: 'tok123',
    fetchImpl: fail200Fetch,
  });
  assert.equal(r2.ok, false);
  assert.equal(r2.messageCode, 'outside_window');

  // 3c. Retry on 429 (with Retry-After)
  let attempts = 0;
  const retryFetch: typeof fetch = async () => {
    attempts++;
    if (attempts === 1) {
      return new Response('rate limit', { status: 429, headers: { 'Retry-After': '0.01' } });
    }
    return new Response(JSON.stringify({ success: true, id: 'm_retry' }), { status: 200 });
  };
  const r3 = await sendPancakeInboxText({
    psid: '23930796483242989',
    text: 'Retry test',
    pageId: '101058226004061',
    token: 'tok123',
    fetchImpl: retryFetch,
  });
  assert.equal(r3.ok, true);
  assert.equal(attempts, 2);

  // 3d. Do NOT retry sendPancakeInboxText on 502 or network error (prevent double-messaging)
  let attempts502 = 0;
  const fail502 = await sendPancakeInboxText({
    psid: '23930796483242989',
    text: 'No retry on 502',
    pageId: '101058226004061',
    token: 'tok123',
    fetchImpl: async () => {
      attempts502++;
      return new Response('bad gateway', { status: 502 });
    },
  });
  assert.equal(fail502.ok, false);
  assert.equal(attempts502, 1);

  let attemptsNet = 0;
  const failNet = await sendPancakeInboxText({
    psid: '23930796483242989',
    text: 'No retry on throw',
    pageId: '101058226004061',
    token: 'tok123',
    fetchImpl: async () => {
      attemptsNet++;
      throw new Error('socket hangup');
    },
  });
  assert.equal(failNet.ok, false);
  assert.equal(attemptsNet, 1);

  // 3e. Reject empty psid or empty text before calling fetch
  let emptyCalled = false;
  const emptyTextRes = await sendPancakeInboxText({
    psid: '23930796483242989',
    text: '   ',
    pageId: '101058226004061',
    token: 'tok123',
    fetchImpl: async () => {
      emptyCalled = true;
      return new Response('{}', { status: 200 });
    },
  });
  assert.equal(emptyTextRes.ok, false);
  assert.equal(emptyCalled, false);

  // 4. uploadPancakeMedia rejects > 500 KB image before network call, and DOES retry on 502
  let uploadCalled = false;
  const upFail = await uploadPancakeMedia({
    buffer: Buffer.alloc(PANCAKE_MAX_IMAGE_BYTES + 10),
    filename: 'big.jpg',
    mimeType: 'image/jpeg',
    pageId: '101058226004061',
    token: 'tok123',
    fetchImpl: async () => {
      uploadCalled = true;
      return new Response('{}', { status: 200 });
    },
  });
  assert.equal(upFail.ok, false);
  assert.equal(uploadCalled, false);

  let upAttempts = 0;
  const upRetry = await uploadPancakeMedia({
    buffer: Buffer.alloc(1024),
    filename: 'ok.jpg',
    mimeType: 'image/jpeg',
    pageId: '101058226004061',
    token: 'tok123',
    fetchImpl: async () => {
      upAttempts++;
      if (upAttempts === 1) return new Response('bad gateway', { status: 502 });
      return new Response(JSON.stringify({ success: true, id: 'cid_1' }), { status: 200 });
    },
  });
  assert.equal(upRetry.ok, true);
  assert.equal(upRetry.contentId, 'cid_1');
  assert.equal(upAttempts, 2);

  // 5. sendMessengerReply 24h automated window enforcement
  const now = new Date('2026-12-09T12:00:00Z').getTime();
  const dummyClient = {} as SupabaseClient;
  const blockedOld = await sendMessengerReply(dummyClient, {
    psid: 'p1',
    text: 'Auto',
    isAutomated: true,
    lastCustomerMsgAt: new Date(now - 24.5 * 3600_000).toISOString(),
    nowMs: now,
    pancakeSender: async () => ({ ok: true, messageId: 'should-not-send' }),
  });
  assert.equal(blockedOld.ok, false);

  const blockedMissing = await sendMessengerReply(dummyClient, {
    psid: 'p1',
    text: 'Auto',
    isAutomated: true,
    lastCustomerMsgAt: null,
    nowMs: now,
    pancakeSender: async () => ({ ok: true, messageId: 'should-not-send' }),
  });
  assert.equal(blockedMissing.ok, false);

  const allowedRecent = await sendMessengerReply(dummyClient, {
    psid: 'p1',
    text: 'Auto OK',
    isAutomated: true,
    lastCustomerMsgAt: new Date(now - 2 * 3600_000).toISOString(),
    nowMs: now,
    pancakeSender: async () => ({ ok: true, messageId: 'm_auto' }),
  });
  assert.equal(allowedRecent.ok, true);
  assert.equal(allowedRecent.channel, 'pancake');
  assert.equal(allowedRecent.messageId, 'm_auto');

  const allowedManual = await sendMessengerReply(dummyClient, {
    psid: 'p1',
    text: 'Manual OK',
    isAutomated: false,
    pancakeSender: async () => ({ ok: true, messageId: 'm_manual' }),
  });
  assert.equal(allowedManual.ok, true);
  assert.equal(allowedManual.messageId, 'm_manual');

  // 5b. Meta fallback passes isAutomated & parses JSON error from error.context (when Pancake env not set)
  const prevTok = process.env.PANCAKE_PAGE_ACCESS_TOKEN;
  const prevPid = process.env.PANCAKE_PAGE_ID;
  delete process.env.PANCAKE_PAGE_ACCESS_TOKEN;
  delete process.env.PANCAKE_PAGE_ID;
  try {
    let invokedBody: Record<string, unknown> = {};
    const metaFallbackClient = {
      functions: {
        invoke: async (_fn: string, opts: { body: Record<string, unknown> }) => {
          invokedBody = opts.body;
          return {
            data: null,
            error: {
              message: 'Edge Function returned a non-2xx status code',
              context: new Response(JSON.stringify({ error: 'Outside 24h Meta window' }), { status: 400 }),
            },
          };
        },
      },
    } as unknown as SupabaseClient;
    const metaFail = await sendMessengerReply(metaFallbackClient, {
      psid: 'p1',
      text: 'Auto Meta fallback',
      isAutomated: true,
      lastCustomerMsgAt: new Date(now - 2 * 3600_000).toISOString(),
      nowMs: now,
    });
    assert.equal(metaFail.channel, 'meta');
    assert.equal(metaFail.ok, false);
    assert.equal(invokedBody.isAutomated, true);
    assert.equal(metaFail.error, 'Outside 24h Meta window');
  } finally {
    if (prevTok !== undefined) process.env.PANCAKE_PAGE_ACCESS_TOKEN = prevTok;
    if (prevPid !== undefined) process.env.PANCAKE_PAGE_ID = prevPid;
  }

  // 6. Webhook parsing + timestamp normalization
  assert.equal(normalizePancakeTimestamp('2026-12-09T11:06:07.000000'), '2026-12-09T11:06:07.000Z');
  const custPayload = {
    event_type: 'messaging',
    page_id: '101058226004061',
    data: {
      conversation: {
        id: '101058226004061_23930796483242989',
        type: 'INBOX',
        from: { id: '23930796483242989', name: 'Maria Cruz' },
      },
      message: {
        id: 'm_cust_1',
        conversation_id: '101058226004061_23930796483242989',
        page_id: '101058226004061',
        type: 'INBOX',
        message: '',
        inserted_at: '2026-12-09T11:06:07.000000',
        from: { id: '23930796483242989', name: 'Maria Cruz' },
        attachments: [{ type: 'photo', url: 'https://cdn.example.com/item.jpg' }],
      },
    },
  };
  const parsedCust = parsePancakeMessagingWebhook(custPayload);
  assert.equal(parsedCust.ignored, false);
  if (!parsedCust.ignored) {
    assert.equal(parsedCust.message.psid, '23930796483242989');
    assert.equal(parsedCust.message.senderType, 'customer');
    assert.equal(parsedCust.message.text, '[Sent a photo]');
    assert.equal(parsedCust.message.imageUrl, 'https://cdn.example.com/item.jpg');
    assert.equal(parsedCust.message.createdAt, '2026-12-09T11:06:07.000Z');
  }

  const echoPayload = {
    event_type: 'messaging',
    page_id: '101058226004061',
    data: {
      conversation: {
        id: '101058226004061_23930796483242989',
        type: 'INBOX',
        from: { id: '23930796483242989', name: 'Maria Cruz' },
      },
      message: {
        id: 'm_bot_echo',
        conversation_id: '101058226004061_23930796483242989',
        page_id: '101058226004061',
        type: 'INBOX',
        message: 'Hello po Maria!',
        inserted_at: '2026-12-09T11:07:00.000000',
        from: { id: '101058226004061', name: 'Negosyanteng Pinoy PH' },
      },
    },
  };
  const parsedEcho = parsePancakeMessagingWebhook(echoPayload);
  assert.equal(parsedEcho.ignored, false);
  if (!parsedEcho.ignored) {
    assert.equal(parsedEcho.message.senderType, 'agent');
    assert.equal(parsedEcho.message.psid, '23930796483242989');
  }

  assert.equal(
    parsePancakeMessagingWebhook({
      event_type: 'messaging',
      page_id: '101',
      data: { message: { id: 'c1', conversation_id: '101_202', page_id: '101', type: 'COMMENT', message: 'HM' } },
    }).ignored,
    true
  );
  assert.equal(parsePancakeMessagingWebhook({ event_type: 'subscription', data: {} }).ignored, true);

  // 6b. Stickers & non-image attachments & missing from.id
  const stickerParsed = parsePancakeMessagingWebhook({
    event_type: 'messaging',
    page_id: '101',
    data: {
      conversation: { id: '101_202', type: 'INBOX', from: { id: '202', name: 'Ana' } },
      message: {
        id: 'm_stk',
        conversation_id: '101_202',
        page_id: '101',
        type: 'INBOX',
        message: '',
        inserted_at: '2026-12-09T11:06:07.000000',
        from: { id: '202', name: 'Ana' },
        attachments: [{ type: 'sticker', url: 'https://scontent.xx.fbcdn.net/v/t39.1997-6/369239263_thumb.png' }],
      },
    },
  });
  assert.equal(stickerParsed.ignored, false);
  if (!stickerParsed.ignored) {
    assert.equal(stickerParsed.message.imageUrl, null);
    assert.equal(stickerParsed.message.text, '[Sent a sticker]');
  }

  const videoParsed = parsePancakeMessagingWebhook({
    event_type: 'messaging',
    page_id: '101',
    data: {
      conversation: { id: '101_202', type: 'INBOX', from: { id: '202', name: 'Ana' } },
      message: {
        id: 'm_vid',
        conversation_id: '101_202',
        page_id: '101',
        type: 'INBOX',
        message: '',
        inserted_at: '2026-12-09T11:06:07.000000',
        from: { id: '202', name: 'Ana' },
        attachments: [{ type: 'video', url: 'https://cdn.example.com/clip.mp4' }],
      },
    },
  });
  assert.equal(videoParsed.ignored, false);
  if (!videoParsed.ignored) {
    assert.equal(videoParsed.message.imageUrl, null);
    assert.equal(videoParsed.message.text, '[Sent an attachment: video]');
  }

  assert.equal(
    parsePancakeMessagingWebhook({
      event_type: 'messaging',
      page_id: '101',
      data: {
        conversation: { id: '101_202', type: 'INBOX', from: { id: '202', name: 'Ana' } },
        message: { id: 'm_nofrom', conversation_id: '101_202', page_id: '101', type: 'INBOX', message: 'sys' },
      },
    }).ignored,
    true
  );

  // 7. verifyPancakeWebhookSecret
  assert.equal(verifyPancakeWebhookSecret('secret-123', 'secret-123'), true);
  assert.equal(verifyPancakeWebhookSecret('secret-124', 'secret-123'), false);
  assert.equal(verifyPancakeWebhookSecret('short', 'secret-123'), false);
  assert.equal(verifyPancakeWebhookSecret('', 'secret-123'), false);

  // 8. ingestPancakeWebhookEvent: customers upsert, ad referral, echo & cross-source dedup
  const dupSb = fakeSupabaseForWebhook({ existingMids: new Set(['m_bot_echo']) });
  const dupRes = await ingestPancakeWebhookEvent(dupSb.client, echoPayload);
  assert.equal(dupRes.status, 'duplicate');
  assert.equal(dupRes.shouldTriggerScan, false);
  assert.equal(dupSb.inserts.length, 0);

  // 8b. New customer -> customers upsert runs BEFORE conversation_logs insert; ad referral has event_kind + raw
  const custWithAdPayload = {
    ...custPayload,
    data: {
      ...custPayload.data,
      conversation: { ...custPayload.data.conversation, ad_ids: ['ad_999'] },
      post: { message: '43cm Stainless Wokpan' },
    },
  };
  const newSb = fakeSupabaseForWebhook();
  const newRes = await ingestPancakeWebhookEvent(newSb.client, custWithAdPayload);
  assert.equal(newRes.status, 'ingested');
  assert.equal(newRes.shouldTriggerScan, true);
  assert.equal(newRes.messageId, 'm_cust_1');
  assert.equal(newSb.ops[0]?.op, 'upsert');
  assert.equal(newSb.ops[0]?.table, 'customers');
  assert.equal(newSb.ops[1]?.op, 'insert');
  assert.equal(newSb.ops[1]?.table, 'conversation_logs');
  const adInsert = newSb.inserts.find((i) => i.table === 'messenger_ad_referrals');
  assert.ok(adInsert);
  assert.equal(adInsert.row.event_kind, 'message');
  assert.ok(adInsert.row.raw && typeof adInsert.row.raw === 'object');

  // 8c. Existing linked customer's real name is NOT overwritten by Facebook name
  const linkedSb = fakeSupabaseForWebhook({
    customers: [{ id: 'c_linked', psid: '23930796483242989', full_name: 'Maria Reyes (Linked Shipping)' }],
  });
  await ingestPancakeWebhookEvent(linkedSb.client, custPayload);
  assert.equal(linkedSb.customers[0].full_name, 'Maria Reyes (Linked Shipping)');

  // 8d. Secondary agent echo dedup (different fb_mid, same psid + text within ±45s)
  const agentFallbackSb = fakeSupabaseForWebhook({
    existingLogs: [
      {
        id: 'bot-row-1',
        customer_psid: '23930796483242989',
        sender_type: 'agent',
        message_text: 'Hello po Maria!',
        created_at: '2026-12-09T11:06:50.000Z',
        metadata: { sent_by_bot: true, fb_mid: 'different_mid_format' },
      },
    ],
  });
  const agentFallbackRes = await ingestPancakeWebhookEvent(agentFallbackSb.client, echoPayload);
  assert.equal(agentFallbackRes.status, 'duplicate');
  assert.equal(agentFallbackSb.inserts.length, 0);

  // 8e. Cross-source customer text dedup vs back-to-back photo bursts
  const textCustPayload = {
    event_type: 'messaging',
    page_id: '101058226004061',
    data: {
      conversation: {
        id: '101058226004061_23930796483242989',
        type: 'INBOX',
        from: { id: '23930796483242989', name: 'Maria Cruz' },
      },
      message: {
        id: 'm_pancake_text_1',
        conversation_id: '101058226004061_23930796483242989',
        page_id: '101058226004061',
        type: 'INBOX',
        message: 'Magkano po?',
        inserted_at: '2026-12-09T11:08:00.000000',
        from: { id: '23930796483242989', name: 'Maria Cruz' },
      },
    },
  };
  const crossSourceSb = fakeSupabaseForWebhook({
    existingLogs: [
      {
        id: 'meta-sync-row',
        customer_psid: '23930796483242989',
        sender_type: 'customer',
        message_text: 'Magkano po?',
        created_at: '2026-12-09T11:07:55.000Z',
        metadata: { fb_mid: 'm_graph_id_only' },
      },
    ],
  });
  const crossRes = await ingestPancakeWebhookEvent(crossSourceSb.client, textCustPayload);
  assert.equal(crossRes.status, 'duplicate');

  // Two back-to-back photo-only messages from Pancake must BOTH be ingested
  const photoBurstSb = fakeSupabaseForWebhook();
  const p1 = await ingestPancakeWebhookEvent(photoBurstSb.client, custPayload);
  const p2 = await ingestPancakeWebhookEvent(photoBurstSb.client, {
    ...custPayload,
    data: {
      ...custPayload.data,
      message: { ...custPayload.data.message, id: 'm_cust_2' },
    },
  });
  assert.equal(p1.status, 'ingested');
  assert.equal(p2.status, 'ingested');
  assert.equal(photoBurstSb.inserts.length, 2);

  // 8f. Back-to-back Pancake agent photos are BOTH ingested (not dropped by cross-source echo dedup)
  const agentPhoto1 = {
    ...echoPayload,
    data: {
      ...echoPayload.data,
      message: {
        ...echoPayload.data.message,
        id: 'm_agent_photo_1',
        message: '',
        attachments: [{ type: 'photo', url: 'https://cdn.example.com/p1.jpg' }],
      },
    },
  };
  const agentPhoto2 = {
    ...echoPayload,
    data: {
      ...echoPayload.data,
      message: {
        ...echoPayload.data.message,
        id: 'm_agent_photo_2',
        message: '',
        attachments: [{ type: 'photo', url: 'https://cdn.example.com/p2.jpg' }],
      },
    },
  };
  const agentBurstSb = fakeSupabaseForWebhook();
  const ap1 = await ingestPancakeWebhookEvent(agentBurstSb.client, agentPhoto1);
  const ap2 = await ingestPancakeWebhookEvent(agentBurstSb.client, agentPhoto2);
  assert.equal(ap1.status, 'ingested');
  assert.equal(ap2.status, 'ingested');
  assert.equal(agentBurstSb.inserts.length, 2);

  // 8g. Duplicate messenger_ad_referrals suppressed within 24h for the same ad_id
  const adRepeatSb = fakeSupabaseForWebhook();
  await ingestPancakeWebhookEvent(adRepeatSb.client, custWithAdPayload);
  await ingestPancakeWebhookEvent(adRepeatSb.client, {
    ...custWithAdPayload,
    data: {
      ...custWithAdPayload.data,
      message: { ...custWithAdPayload.data.message, id: 'm_cust_ad_2', message: 'May COD?' },
    },
  });
  assert.equal(adRepeatSb.inserts.filter((i) => i.table === 'messenger_ad_referrals').length, 1);

  // 9. Hardening: text trimming, token scrubbing, sendPancakeInboxMedia, top-level sticker_id, HTML strip
  let trimmedSentBody: Record<string, unknown> = {};
  await sendPancakeInboxText({
    psid: 'p1',
    text: '  Hello po!  \n',
    pageId: '101',
    token: 'secret_tok',
    fetchImpl: async (_u, init) => {
      trimmedSentBody = JSON.parse(String(init?.body || '{}'));
      return new Response(JSON.stringify({ success: true, id: 'm_trim' }), { status: 200 });
    },
  });
  assert.equal(trimmedSentBody.message, 'Hello po!');

  const scrubbedErr = await sendPancakeInboxText({
    psid: 'p1',
    text: 'Hi',
    pageId: '101',
    token: 'super_secret_token_value',
    fetchImpl: async () => {
      throw new Error('Failed fetching https://pages.fm/x?page_access_token=super_secret_token_value&foo=1');
    },
  });
  assert.equal(scrubbedErr.ok, false);
  assert.ok(!scrubbedErr.error?.includes('super_secret_token_value'));
  assert.ok(scrubbedErr.error?.includes('page_access_token=[REDACTED]'));

  const emptyBufUpload = await uploadPancakeMedia({
    buffer: Buffer.alloc(0),
    filename: 'empty.jpg',
    mimeType: 'image/jpeg',
    pageId: '101',
    token: 'tok',
  });
  assert.equal(emptyBufUpload.ok, false);

  let mediaAttempts = 0;
  let mediaPayloadIds: string[] = [];
  const mediaRes = await sendPancakeInboxMedia({
    psid: 'p1',
    contentIds: Array.from({ length: 35 }, (_, i) => `cid_${i}`),
    pageId: '101',
    token: 'tok',
    fetchImpl: async (_u, init) => {
      mediaAttempts++;
      if (mediaAttempts === 1) return new Response('rate', { status: 429, headers: { 'Retry-After': '0.01' } });
      mediaPayloadIds = JSON.parse(String(init?.body || '{}')).content_ids;
      return new Response(JSON.stringify({ success: true, id: 'm_media_1' }), { status: 200 });
    },
  });
  assert.equal(mediaRes.ok, true);
  assert.equal(mediaAttempts, 2);
  assert.equal(mediaPayloadIds.length, 30);

  // Top-level msg.sticker_id with Pancake-rehosted CDN URL must still become [Sent a sticker] with imageUrl: null
  const topLevelSticker = parsePancakeMessagingWebhook({
    event_type: 'messaging',
    page_id: 101,
    data: {
      conversation: { id: '101_202', type: 'INBOX', customers: [{ fb_id: 202, name: 'Ana' }] },
      message: {
        id: 999,
        conversation_id: '101_202',
        page_id: 101,
        type: 'INBOX',
        sticker_id: 369239263222822,
        message: '',
        inserted_at: '2026-12-09T11:06:07.000000',
        from: { id: 202, name: 'Ana' },
        attachments: [{ type: 'photo', url: 'https://pancake-cdn.example.com/rehosted_sticker.png' }],
      },
    },
  });
  assert.equal(topLevelSticker.ignored, false);
  if (!topLevelSticker.ignored) {
    assert.equal(topLevelSticker.message.imageUrl, null);
    assert.equal(topLevelSticker.message.text, '[Sent a sticker]');
    assert.equal(topLevelSticker.message.psid, '202');
  }

  const htmlFallbackParsed = parsePancakeMessagingWebhook({
    event_type: 'messaging',
    page_id: '101',
    data: {
      conversation: { id: '101_202', type: 'INBOX', from: { id: '202', name: 'Ana' } },
      message: {
        id: 'm_html',
        conversation_id: '101_202',
        page_id: '101',
        type: 'INBOX',
        message: '<p>Magkano&nbsp;po &amp; available?</p>',
        inserted_at: '2026-12-09T11:06:07.000000',
        from: { id: '202', name: 'Ana' },
      },
    },
  });
  assert.equal(htmlFallbackParsed.ignored, false);
  if (!htmlFallbackParsed.ignored) {
    assert.equal(htmlFallbackParsed.message.text, 'Magkano po & available?');
  }

  // 10. Failed manual sends must NOT pause the bot or count as human takeover
  const failedSendLogs = [
    { id: '1', sender_type: 'customer', message_text: 'Magkano po?', created_at: '2026-12-09T10:00:00Z' },
    {
      id: '2',
      sender_type: 'agent',
      message_text: 'Failed draft',
      created_at: '2026-12-09T10:01:00Z',
      metadata: { delivery: 'failed', sent_by_staff: 'Staff' },
    },
  ];
  const clsFailed = classifyMetaThread(failedSendLogs);
  assert.equal(clsFailed.state, 'idle');
  assert.equal(clsFailed.latestHumanReply, null);
  assert.equal(pickUnansweredCustomerLogs(failedSendLogs).length, 1);

  // 11. maybeDispatchAutoReply: unattributed Meta/sync echo merge & human-intervention abort
  const baseSettings: ChatbotSettings = {
    id: 1,
    autoSendEnabled: true,
    shadowScanEnabled: true,
    onlyAfterMetaTransfer: true,
    quietWindowSeconds: 30,
    humanPauseHours: 12,
    maxDailyAiCalls: 300,
    lastAutoScanAt: null,
    preorderLeadTimeNote: '',
    storePolicyPrompt: '',
    personaName: 'NP',
    defaultHonorific: "Ma'am",
    personaVoicePrompt: '',
    probingStyle: 'smart_hybrid',
    maxQuestionsPerTurn: 2,
    probingPlaybooks: [],
    exampleDialogues: [],
    updatedAt: '2026-12-09T00:00:00Z',
    updatedByName: null,
  };

  // 11a. Merge onto unattributed Meta/sync echo (even when Pancake returns a different fbMid)
  process.env.PANCAKE_PAGE_ACCESS_TOKEN = 'tok_test';
  process.env.PANCAKE_PAGE_ID = '101';
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ success: true, id: 'm_pancake_mid' }), { status: 200 })) as typeof fetch;

    const updatedRows: Array<{ id: string; patch: Record<string, unknown> }> = [];
    let insertedAutoLogs = 0;
    const echoMergeClient = {
      from(table: string) {
        let isHumanCheck = false;
        return {
          select() {
            return this;
          },
          eq() {
            return this;
          },
          gt() {
            isHumanCheck = true;
            return this;
          },
          gte() {
            isHumanCheck = false;
            return this;
          },
          order() {
            return this;
          },
          maybeSingle() {
            return Promise.resolve({ data: null, error: null });
          },
          limit() {
            if (table === 'conversation_logs' && !isHumanCheck) {
              return Promise.resolve({
                data: [
                  {
                    id: 'meta-echo-1',
                    message_text: 'Hello po!',
                    created_at: new Date().toISOString(),
                    metadata: { fb_mid: 'm_graph_echo_mid' },
                  },
                ],
                error: null,
              });
            }
            return Promise.resolve({ data: [], error: null });
          },
          insert() {
            insertedAutoLogs++;
            return Promise.resolve({ error: null });
          },
          update(patch: Record<string, unknown>) {
            return {
              eq(_c: string, val: string) {
                updatedRows.push({ id: val, patch });
                return Promise.resolve({ error: null });
              },
            };
          },
        };
      },
    } as unknown as SupabaseClient;

    await maybeDispatchAutoReply(echoMergeClient, {
      settings: baseSettings,
      ruleMode: 'auto_send',
      ruleMinConfidence: 0.8,
      confidence: 0.95,
      shouldEscalate: false,
      sessionPaused: false,
      lastCustomerMsgAt: new Date(Date.now() - 60_000).toISOString(),
      psid: 'psid_merge',
      customerName: 'Ana',
      replyId: 'rep_1',
      text: '  Hello po!  ',
    });

    assert.equal(insertedAutoLogs, 0);
    const mergedUpdate = updatedRows.find((u) => u.id === 'meta-echo-1');
    assert.ok(mergedUpdate);
    assert.equal((mergedUpdate.patch.metadata as Record<string, unknown>).sent_by_bot, true);
    assert.equal((mergedUpdate.patch.metadata as Record<string, unknown>).fb_mid, 'm_graph_echo_mid');

    // 11b. Abort auto-send if human replied during generation
    let fetchedDuringAbort = false;
    globalThis.fetch = (async () => {
      fetchedDuringAbort = true;
      return new Response(JSON.stringify({ success: true, id: 'should_not_send' }), { status: 200 });
    }) as typeof fetch;
    const humanRepliedClient = {
      from(table: string) {
        return {
          select() {
            return this;
          },
          eq() {
            return this;
          },
          gt() {
            return this;
          },
          maybeSingle() {
            return Promise.resolve({ data: null, error: null });
          },
          limit() {
            if (table === 'conversation_logs') {
              return Promise.resolve({
                data: [{ id: 'human-1', message_text: 'Ako na po sasagot', metadata: null }],
                error: null,
              });
            }
            return Promise.resolve({ data: [], error: null });
          },
        };
      },
    } as unknown as SupabaseClient;

    await maybeDispatchAutoReply(humanRepliedClient, {
      settings: baseSettings,
      ruleMode: 'auto_send',
      ruleMinConfidence: 0.8,
      confidence: 0.95,
      shouldEscalate: false,
      sessionPaused: false,
      lastCustomerMsgAt: new Date(Date.now() - 60_000).toISOString(),
      psid: 'psid_abort',
      customerName: 'Ana',
      replyId: 'rep_2',
      text: 'Hello po!',
    });
    assert.equal(fetchedDuringAbort, false);
  } finally {
    globalThis.fetch = origFetch;
    if (prevTok !== undefined) process.env.PANCAKE_PAGE_ACCESS_TOKEN = prevTok;
    else delete process.env.PANCAKE_PAGE_ACCESS_TOKEN;
    if (prevPid !== undefined) process.env.PANCAKE_PAGE_ID = prevPid;
    else delete process.env.PANCAKE_PAGE_ID;
  }

  // 12. Scan lease acquire & release + 42703 fallback
  let leaseHolder: string | null = null;
  const leaseClient = {
    from() {
      return {
        update(patch: Record<string, unknown>) {
          return {
            eq() {
              return {
                or() {
                  return {
                    select() {
                      if (leaseHolder !== null) return Promise.resolve({ data: [], error: null });
                      leaseHolder = String(patch.scan_lease_until);
                      return Promise.resolve({ data: [{ id: 1 }], error: null });
                    },
                  };
                },
                eq(_c: string, val: unknown) {
                  if (leaseHolder === val) leaseHolder = null;
                  return Promise.resolve({ error: null });
                },
              };
            },
          };
        },
      };
    },
  } as unknown as SupabaseClient;

  const t1 = await acquireScanLease(leaseClient, 65);
  assert.ok(t1 && t1 !== 'fallback');
  const t2 = await acquireScanLease(leaseClient, 65);
  assert.equal(t2, null);
  await releaseScanLease(leaseClient, t1);
  const t3 = await acquireScanLease(leaseClient, 65);
  assert.ok(t3);

  // 13. Audit follow-up tests:
  // 13a. maybeDispatchAutoReply with checkHumanSinceAt + classifiedLogIds:
  //      Meta AI handoff in classifiedLogIds does NOT block auto-send, while post-classification
  //      [System] takeover or human reply DOES abort auto-send.
  process.env.PANCAKE_PAGE_ACCESS_TOKEN = 'tok_test';
  process.env.PANCAKE_PAGE_ID = '101';
  try {
    let handoffSent = false;
    globalThis.fetch = (async () => {
      handoffSent = true;
      return new Response(JSON.stringify({ success: true, data: { id: 'm_nested_data_id' } }), { status: 200 });
    }) as typeof fetch;

    const handoffClient = {
      from(table: string) {
        let isHumanCheck = false;
        return {
          select() { return this; },
          eq() { return this; },
          gt() { isHumanCheck = true; return this; },
          gte() { isHumanCheck = true; return this; },
          order() { return this; },
          maybeSingle() { return Promise.resolve({ data: null, error: null }); },
          limit() {
            if (table === 'conversation_logs' && isHumanCheck) {
              return Promise.resolve({
                data: [
                  { id: 'classified-1', message_text: "I've connected you with our team.", metadata: null },
                  { id: 'new-handoff', message_text: 'Our team will help you shortly', metadata: null },
                ],
                error: null,
              });
            }
            return Promise.resolve({ data: [], error: null });
          },
          insert() { return Promise.resolve({ error: null }); },
          update() { return { eq() { return Promise.resolve({ error: null }); } }; },
        };
      },
    } as unknown as SupabaseClient;

    await maybeDispatchAutoReply(handoffClient, {
      settings: baseSettings,
      ruleMode: 'auto_send',
      ruleMinConfidence: 0.8,
      confidence: 0.95,
      shouldEscalate: false,
      sessionPaused: false,
      lastCustomerMsgAt: new Date(Date.now() - 120_000).toISOString(),
      checkHumanSinceAt: new Date(Date.now() - 30_000).toISOString(),
      classifiedLogIds: ['classified-1'],
      psid: 'psid_handoff',
      customerName: 'Ana',
      replyId: 'rep_3',
      text: 'Hello po!',
    });
    assert.equal(handoffSent, true);

    let takeoverSent = false;
    globalThis.fetch = (async () => {
      takeoverSent = true;
      return new Response(JSON.stringify({ success: true, id: 'should_not_send' }), { status: 200 });
    }) as typeof fetch;
    const takeoverClient = {
      from(table: string) {
        return {
          select() { return this; },
          eq() { return this; },
          gte() { return this; },
          gt() { return this; },
          maybeSingle() { return Promise.resolve({ data: null, error: null }); },
          limit() {
            if (table === 'conversation_logs') {
              return Promise.resolve({
                data: [
                  {
                    id: 'takeover-1',
                    message_text: '[System] You took over this chat from your AI agent.',
                    metadata: null,
                  },
                ],
                error: null,
              });
            }
            return Promise.resolve({ data: [], error: null });
          },
        };
      },
    } as unknown as SupabaseClient;

    await maybeDispatchAutoReply(takeoverClient, {
      settings: baseSettings,
      ruleMode: 'auto_send',
      ruleMinConfidence: 0.8,
      confidence: 0.95,
      shouldEscalate: false,
      sessionPaused: false,
      lastCustomerMsgAt: new Date(Date.now() - 120_000).toISOString(),
      checkHumanSinceAt: new Date(Date.now() - 30_000).toISOString(),
      classifiedLogIds: ['classified-1'],
      psid: 'psid_takeover',
      customerName: 'Ana',
      replyId: 'rep_4',
      text: 'Hello po!',
    });
    assert.equal(takeoverSent, false);
  } finally {
    globalThis.fetch = origFetch;
    if (prevTok !== undefined) process.env.PANCAKE_PAGE_ACCESS_TOKEN = prevTok;
    else delete process.env.PANCAKE_PAGE_ACCESS_TOKEN;
    if (prevPid !== undefined) process.env.PANCAKE_PAGE_ID = prevPid;
    else delete process.env.PANCAKE_PAGE_ID;
  }

  // 13b. Recent delivery: 'failed' agent row does NOT block ingesting a real Pancake agent reply
  const failedRetrySb = fakeSupabaseForWebhook({
    existingLogs: [
      {
        id: 'failed-crm-1',
        customer_psid: '23930796483242989',
        sender_type: 'agent',
        message_text: 'Hello po Maria!',
        created_at: '2026-12-09T11:06:50.000Z',
        metadata: { delivery: 'failed', sent_by_staff: 'Staff' },
      },
    ],
  });
  const retryEchoRes = await ingestPancakeWebhookEvent(failedRetrySb.client, echoPayload);
  assert.equal(retryEchoRes.status, 'ingested');
  assert.equal(failedRetrySb.inserts.length, 1);

  // 13c. Parser hardening: HTML &#39; & <3 emoticons, non-image mime_type, empty attachment {}
  const emoticonParsed = parsePancakeMessagingWebhook({
    event_type: 'messaging',
    page_id: '101',
    data: {
      conversation: { id: '101_202', type: 'INBOX', from: { id: '202', name: 'Ana' } },
      message: {
        id: 'm_emo',
        conversation_id: '101_202',
        page_id: '101',
        type: 'INBOX',
        message: "<p>Thank you Ma&#39;am! &lt;3 <3</p>",
        inserted_at: '2026-12-09T11:06:07.000000',
        from: { id: '202', name: 'Ana' },
      },
    },
  });
  assert.equal(emoticonParsed.ignored, false);
  if (!emoticonParsed.ignored) {
    assert.equal(emoticonParsed.message.text, "Thank you Ma'am! <3 <3");
  }

  const pdfMimeParsed = parsePancakeMessagingWebhook({
    event_type: 'messaging',
    page_id: '101',
    data: {
      conversation: { id: '101_202', type: 'INBOX', from: { id: '202', name: 'Ana' } },
      message: {
        id: 'm_pdf',
        conversation_id: '101_202',
        page_id: '101',
        type: 'INBOX',
        message: '',
        inserted_at: '2026-12-09T11:06:07.000000',
        from: { id: '202', name: 'Ana' },
        attachments: [{ mime_type: 'application/pdf', url: 'https://cdn.example.com/inv.pdf' }],
      },
    },
  });
  assert.equal(pdfMimeParsed.ignored, false);
  if (!pdfMimeParsed.ignored) {
    assert.equal(pdfMimeParsed.message.imageUrl, null);
    assert.equal(pdfMimeParsed.message.text, '[Sent an attachment: application]');
  }

  const emptyAttParsed = parsePancakeMessagingWebhook({
    event_type: 'messaging',
    page_id: '101',
    data: {
      conversation: { id: '101_202', type: 'INBOX', from: { id: '202', name: 'Ana' } },
      message: {
        id: 'm_empty_att',
        conversation_id: '101_202',
        page_id: '101',
        type: 'INBOX',
        message: '',
        inserted_at: '2026-12-09T11:06:07.000000',
        from: { id: '202', name: 'Ana' },
        attachments: [{}],
      },
    },
  });
  assert.equal(emptyAttParsed.ignored, true);

  // 13d. sendPancakeInboxText extracts messageId from nested data.id / message_id
  const nestedIdRes = await sendPancakeInboxText({
    psid: 'p1',
    text: 'Hi',
    pageId: '101',
    token: 'tok',
    fetchImpl: async () =>
      new Response(JSON.stringify({ success: true, data: { id: 'm_nested_1' } }), { status: 200 }),
  });
  assert.equal(nestedIdRes.ok, true);
  assert.equal(nestedIdRes.messageId, 'm_nested_1');

  const msgIdRes = await sendPancakeInboxText({
    psid: 'p1',
    text: 'Hi',
    pageId: '101',
    token: 'tok',
    fetchImpl: async () =>
      new Response(JSON.stringify({ success: true, message_id: 'm_alt_2' }), { status: 200 }),
  });
  assert.equal(msgIdRes.ok, true);
  assert.equal(msgIdRes.messageId, 'm_alt_2');

  console.log('PANCAKE_INTEGRATION_TESTS_PASSED');
}

run();
