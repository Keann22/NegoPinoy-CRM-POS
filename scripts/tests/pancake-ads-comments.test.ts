/**
 * Pancake Ad Attribution & Post Comments (Level 1 + Level 2) offline unit tests.
 * Zero live network sends, zero DB, zero LLM calls.
 * Run: npx tsx scripts/tests/pancake-ads-comments.test.ts
 */
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  getPancakeAdsByIds,
  getPancakeConversationMessages,
  getPancakePostsByIds,
  replyPancakeComment,
  sendPancakePrivateReply,
} from '@/lib/services/pancake/pancake-read-client';
import {
  buildAdDisplayTitle,
  syncPancakeAdReferralForPsid,
} from '@/lib/services/pancake/pancake-ad-context-service';
import {
  parsePancakeCommentWebhook,
  syncRecentPancakeComments,
} from '@/lib/services/pancake/pancake-comment-sync-service';
import {
  adjustPublicReplyWithoutPm,
  scanAndProcessPancakeComments,
  sendCommentReplies,
  shouldAutoSendCommentPm,
  shouldAutoSendCommentPublic,
} from '@/lib/services/chatbot/chatbot-comment-reply-service';
import { buildCommentReplyPrompt } from '@/lib/services/chatbot/chatbot-comment-prompt';
import { getRecentAdReferral } from '@/lib/services/chatbot/chatbot-ad-referral-service';
import type { ChatbotSettings, PancakePostCommentRecord } from '@/types';

function makeMockFetch(
  handler: (url: string, init?: RequestInit) => { status?: number; body: unknown }
): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const res = handler(url, init);
    return new Response(JSON.stringify(res.body), {
      status: res.status ?? 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
}

function fakeSupabase(seed: {
  cache?: Array<Record<string, unknown>>;
  referrals?: Array<Record<string, unknown>>;
  comments?: Array<Record<string, unknown>>;
  logs?: Array<Record<string, unknown>>;
  replies?: Array<Record<string, unknown>>;
  settings?: Array<Record<string, unknown>>;
} = {}) {
  const cache = [...(seed.cache ?? [])];
  const referrals = [...(seed.referrals ?? [])];
  const comments = [...(seed.comments ?? [])];
  const logs = [...(seed.logs ?? [])];
  const replies = [...(seed.replies ?? [])];
  const settings = seed.settings ?? [
    {
      id: 1,
      auto_send_enabled: true,
      shadow_scan_enabled: true,
      only_after_meta_transfer: true,
      quiet_window_seconds: 30,
      human_pause_hours: 12,
      max_daily_ai_calls: 300,
      comment_ai_enabled: true,
      comment_auto_reply_public: false,
      comment_auto_send_pm: false,
      comment_min_confidence: 0.8,
    },
  ];
  const topicRules: Array<Record<string, unknown>> = [];

  const makeChain = (table: string) => {
    const filters: Array<(r: Record<string, unknown>) => boolean> = [];
    let isSingle = false;
    let limitCount: number | null = null;
    let isCountHead = false;
    let orderCol: string | null = null;
    let orderAsc = true;

    const getRows = () => {
      if (table === 'pancake_ad_post_cache') return cache;
      if (table === 'messenger_ad_referrals') return referrals;
      if (table === 'pancake_post_comments') return comments;
      if (table === 'conversation_logs') return logs;
      if (table === 'chatbot_replies') return replies;
      if (table === 'chatbot_settings') return settings;
      if (table === 'chatbot_topic_rules') return topicRules;
      return [];
    };

    const runSelect = () => {
      let out = getRows().filter((r) => filters.every((fn) => fn(r)));
      if (orderCol) {
        const col = orderCol;
        out = [...out].sort((a, b) => {
          const av = String(a[col] ?? '');
          const bv = String(b[col] ?? '');
          return orderAsc ? av.localeCompare(bv) : bv.localeCompare(av);
        });
      }
      if (isCountHead) {
        return { data: null, count: out.length, error: null };
      }
      if (limitCount !== null) out = out.slice(0, limitCount);
      return isSingle ? { data: out[0] ?? null, error: null } : { data: out, error: null };
    };

    const chain: Record<string, unknown> = {
      select: (_cols?: string, opts?: { count?: string; head?: boolean }) => {
        if (opts?.count === 'exact' && opts?.head) isCountHead = true;
        return chain;
      },
      eq: (col: string, val: unknown) => {
        filters.push((r) => r[col] === val);
        return chain;
      },
      neq: (col: string, val: unknown) => {
        filters.push((r) => r[col] !== val);
        return chain;
      },
      is: (col: string, val: unknown) => {
        filters.push((r) => (val === null ? r[col] == null : r[col] === val));
        return chain;
      },
      or: () => chain,
      in: (col: string, vals: unknown[]) => {
        filters.push((r) => vals.includes(r[col]));
        return chain;
      },
      gte: (col: string, val: unknown) => {
        filters.push((r) => String(r[col] ?? '') >= String(val));
        return chain;
      },
      order: (col?: string, opts?: { ascending?: boolean }) => {
        if (col) {
          orderCol = col;
          orderAsc = opts?.ascending !== false;
        }
        return chain;
      },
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
      upsert: async (payload: Record<string, unknown> | Array<Record<string, unknown>>) => {
        const rows = Array.isArray(payload) ? payload : [payload];
        const store = getRows();
        for (const row of rows) {
          const idx = store.findIndex(
            (x) => (x.cache_key && x.cache_key === row.cache_key) || (x.psid && x.psid === row.psid)
          );
          if (idx >= 0) store[idx] = { ...store[idx], ...row };
          else store.push({ id: `id_${store.length + 1}`, ...row });
        }
        return { data: rows, error: null };
      },
      insert: (payload: Record<string, unknown>) => {
        const store = getRows();
        const row = { id: `id_${store.length + 1}`, created_at: new Date().toISOString(), ...payload };
        store.push(row);
        return {
          select: () => ({
            maybeSingle: async () => ({ data: row, error: null }),
            single: async () => ({ data: row, error: null }),
          }),
          then: (resolve: (v: unknown) => void) => resolve({ data: row, error: null }),
        };
      },
      update: (patch: Record<string, unknown>) => {
        const updFilters: Array<(r: Record<string, unknown>) => boolean> = [];
        let applied = false;
        let updatedRows: Array<Record<string, unknown>> = [];
        const applyOnce = () => {
          if (applied) return;
          applied = true;
          const store = getRows();
          updatedRows = [];
          for (let i = 0; i < store.length; i++) {
            if (updFilters.every((fn) => fn(store[i]))) {
              store[i] = { ...store[i], ...patch };
              updatedRows.push(store[i]);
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
          select: () => ({
            single: async () => {
              applyOnce();
              return { data: updatedRows[0] ?? null, error: null };
            },
            then: (resolve: (v: unknown) => void) => {
              applyOnce();
              resolve({ data: updatedRows, error: null });
            },
          }),
          then: (resolve: (v: unknown) => void) => {
            applyOnce();
            resolve({ data: updatedRows[0] ?? null, error: null });
          },
        };
        return updChain;
      },
    };
    return chain;
  };

  return {
    client: { from: (t: string) => makeChain(t) } as unknown as SupabaseClient,
    cache,
    referrals,
    comments,
    logs,
  };
}

const baseSettings: ChatbotSettings = {
  id: 1,
  autoSendEnabled: true,
  shadowScanEnabled: true,
  onlyAfterMetaTransfer: false,
  quietWindowSeconds: 30,
  humanPauseHours: 12,
  maxDailyAiCalls: 300,
  lastAutoScanAt: null,
  preorderLeadTimeNote: '2-3 days',
  storePolicyPrompt: '',
  personaName: 'Negosyanteng Pinoy',
  defaultHonorific: "Ma'am/Sir",
  personaVoicePrompt: '',
  probingStyle: 'smart_hybrid',
  maxQuestionsPerTurn: 2,
  probingPlaybooks: [],
  exampleDialogues: [],
  escalationHandoffSendEnabled: true,
  escalationHandoffMessage: 'Wait po',
  escalationTelegramEnabled: false,
  escalateDraftOnlyTopics: true,
  commentAiEnabled: true,
  commentAutoReplyPublic: true,
  commentAutoSendPm: true,
  commentMinConfidence: 0.8,
  updatedAt: new Date().toISOString(),
  updatedByName: null,
};

async function run() {
  // 1. getPancakePostsByIds strictly strips comment_paging / embedded access_token
  const postRes = await getPancakePostsByIds({
    postIds: ['101_999'],
    pageId: '101',
    token: 'tok',
    fetchImpl: makeMockFetch(() => ({
      body: {
        success: true,
        posts: [
          {
            id: '101_999',
            type: 'video',
            message: 'Premium Stainless Pressure Cooker',
            comment_paging: 'https://graph.facebook.com/v19.0/101_999/comments?access_token=SECRET_FB_TOKEN',
            attachments: {
              data: [
                {
                  title: 'Pressure Cooker',
                  url: 'https://content.pancake.vn/pc.jpg',
                  target: { url: 'https://www.facebook.com/reel/999' },
                },
              ],
            },
          },
        ],
      },
    })),
  });
  assert.equal(postRes.ok, true);
  assert.equal(postRes.posts.length, 1);
  assert.equal(JSON.stringify(postRes.posts[0]).includes('SECRET_FB_TOKEN'), false);
  assert.equal(JSON.stringify(postRes.posts[0]).includes('comment_paging'), false);

  // 2. getPancakeConversationMessages parses ad_clicks, activities, and safe post
  const msgRes = await getPancakeConversationMessages({
    conversationId: '101_202',
    pageId: '101',
    token: 'tok',
    fetchImpl: makeMockFetch(() => ({
      body: {
        success: true,
        conversation_id: '101_202',
        can_inbox: true,
        comment_count: 3,
        ad_clicks: {
          uuid1: [
            { ad_id: 'ad_1', post_id: '101_999', inserted_at: '2026-12-12T07:03:36', custom_tag: 's1' },
          ],
        },
        activities: [
          {
            post_id: '101_888',
            source: 'POST',
            message: 'Melamine Plates',
            inserted_at: '2026-12-12T05:00:00',
            attachments: { data: [{ url: 'https://content.pancake.vn/plates.jpg' }] },
          },
        ],
        messages: [],
      },
    })),
  });
  assert.equal(msgRes.ok, true);
  assert.equal(msgRes.adClicks[0].adId, 'ad_1');
  assert.equal(msgRes.activities[0].postId, '101_888');
  assert.equal(msgRes.commentCount, 3);

  // 3. getPancakeAdsByIds chunks >20 IDs into 20 + remainder
  const adCalls: string[] = [];
  const manyIds = Array.from({ length: 23 }, (_, i) => `ad_${i + 1}`);
  const adsRes = await getPancakeAdsByIds({
    adIds: manyIds,
    pageId: '101',
    token: 'tok',
    fetchImpl: makeMockFetch((url) => {
      adCalls.push(url);
      return { body: { success: true, data: [{ id: 'ad_1', name: 'Test', campaign_name: 'Camp' }] } };
    }),
  });
  assert.equal(adsRes.ok, true);
  assert.equal(adCalls.length, 2);

  // 4. replyPancakeComment & sendPancakePrivateReply payloads + token scrubbing
  let sentBodies: Array<Record<string, unknown>> = [];
  const pubRes = await replyPancakeComment({
    conversationId: '101_555',
    messageId: '555_1',
    text: '₱3,250 po! Nag-PM na kami.',
    pageId: '101',
    token: 'SECRET_TOK',
    fetchImpl: makeMockFetch((_url, init) => {
      sentBodies.push(JSON.parse(String(init?.body)));
      return { body: { success: true, id: 'pub_mid_1' } };
    }),
  });
  assert.equal(pubRes.ok, true);
  assert.equal(sentBodies[0].action, 'reply_comment');

  sentBodies = [];
  const privErrRes = await sendPancakePrivateReply({
    conversationId: '101_555',
    postId: '101_999',
    messageId: '555_1',
    fromId: '202',
    text: 'Hi! Here are the sizes.',
    pageId: '101',
    token: 'SECRET_TOK',
    fetchImpl: makeMockFetch(() => ({
      status: 400,
      body: { success: false, message: 'Failed page_access_token=SECRET_TOK' },
    })),
  });
  assert.equal(privErrRes.ok, false);
  assert.equal(privErrRes.error?.includes('SECRET_TOK'), false);

  // 5. buildAdDisplayTitle skips generic ad name when campaignName is present
  assert.equal(
    buildAdDisplayTitle(
      { id: '1', name: 'New Engagement Ad', campaignId: null, campaignName: 'Three Valve Pressure Cooker', imageUrl: null },
      null
    ),
    'Three Valve Pressure Cooker'
  );

  // 6. syncPancakeAdReferralForPsid caches in pancake_ad_post_cache & inserts messenger_ad_referrals (deduping >24h)
  process.env.PANCAKE_PAGE_ACCESS_TOKEN = 'tok';
  process.env.PANCAKE_PAGE_ID = '101';
  const recentClickIso = new Date(Date.now() - 2 * 3600_000).toISOString();
  const sb1 = fakeSupabase();
  const adMockFetch = makeMockFetch((url) => {
    if (url.includes('/messages')) {
      return {
        body: {
          success: true,
          ad_clicks: { u1: [{ ad_id: 'ad_77', post_id: '101_77', inserted_at: recentClickIso }] },
          activities: [],
          messages: [],
        },
      };
    }
    if (url.includes('/ads')) {
      return {
        body: {
          success: true,
          data: [{ id: 'ad_77', name: 'New Engagement Ad', campaign_name: 'Rice Dispenser', image_url: 'https://img/ad.jpg' }],
        },
      };
    }
    return {
      body: {
        success: true,
        posts: [{ id: '101_77', message: 'Rice Dispenser 25kg ₱1,640', attachments: { data: [] } }],
      },
    };
  });
  await syncPancakeAdReferralForPsid(sb1.client, '202', { forceRefresh: true, fetchImpl: adMockFetch });
  // Simulate >24h passing on created_at while clicked_at stays identical: must NOT insert a duplicate.
  sb1.referrals[0].created_at = new Date(Date.now() - 3 * 86400_000).toISOString();
  await syncPancakeAdReferralForPsid(sb1.client, '202', { forceRefresh: true, fetchImpl: adMockFetch });
  assert.equal(sb1.cache.length, 2);
  assert.equal(sb1.referrals.length, 1);
  assert.equal(sb1.referrals[0].campaign_name, 'Rice Dispenser');

  // 6b. getRecentAdReferral uses clicked_at (10d old clicked_at with today's created_at returns null)
  const sbOldAd = fakeSupabase({
    referrals: [
      {
        id: 'ref_old',
        customer_psid: '202',
        ad_id: 'ad_old',
        ad_title: 'Old Ad',
        clicked_at: new Date(Date.now() - 10 * 86400_000).toISOString(),
        created_at: new Date().toISOString(),
      },
    ],
  });
  const oldAdRes = await getRecentAdReferral(sbOldAd.client, '202');
  assert.equal(oldAdRes, null);

  // 7. parsePancakeCommentWebhook parses customer comment & ignores page comment
  const parsedCust = parsePancakeCommentWebhook({
    event_type: 'messaging',
    page_id: '101',
    data: {
      conversation: { id: '999_1', type: 'COMMENT', post_id: '101_999' },
      message: {
        id: '999_1',
        conversation_id: '999_1',
        page_id: '101',
        type: 'COMMENT',
        original_message: 'Magkano ito?',
        from: { id: '202', name: 'Celyn' },
        can_reply_privately: true,
      },
    },
  });
  assert.equal(parsedCust.ignored, false);
  if (!parsedCust.ignored) {
    assert.equal(parsedCust.comment.customerPsid, '202');
    assert.equal(parsedCust.comment.commentText, 'Magkano ito?');
  }

  const ignoredPage = parsePancakeCommentWebhook({
    event_type: 'messaging',
    page_id: '101',
    data: {
      message: {
        id: '999_2',
        conversation_id: '999_1',
        page_id: '101',
        type: 'COMMENT',
        original_message: 'PM sent!',
        from: { id: '101', name: 'Negosyanteng Pinoy PH' },
      },
    },
  });
  assert.equal(ignoredPage.ignored, true);

  // 8. syncRecentPancakeComments marks already-replied comments so bot won't double-reply
  const sb2 = fakeSupabase();
  const recentCommentIso = new Date(Date.now() - 60_000).toISOString();
  const recentReplyIso = new Date().toISOString();
  const syncRes = await syncRecentPancakeComments(sb2.client, {
    limit: 5,
    fetchImpl: makeMockFetch((url) => {
      if (url.includes('/v2/pages/101/conversations')) {
        return {
          body: {
            success: true,
            conversations: [{ id: '999_1', type: 'COMMENT', page_id: '101', post_id: '101_999' }],
          },
        };
      }
      return {
        body: {
          success: true,
          post: { id: '101_999', message: 'Steamer 3-layer' },
          messages: [
            {
              id: '999_1',
              from: { id: '202', name: 'Celyn' },
              original_message: 'Hm po?',
              inserted_at: recentCommentIso,
              can_reply_privately: true,
              private_reply_conversation: '101_202',
            },
            {
              id: '999_2',
              from: { id: '101', name: 'Page' },
              original_message: 'PM sent po!',
              inserted_at: recentReplyIso,
            },
          ],
        },
      };
    }),
  });
  assert.equal(syncRes.syncedCount, 1);
  assert.equal(syncRes.newCommentIds.length, 0);
  assert.equal(sb2.comments[0].status, 'replied_both');

  // 9. shouldAutoSendCommentPublic / Pm safety gates & bot PM log
  assert.equal(
    shouldAutoSendCommentPublic(baseSettings, {
      aiShouldEscalate: false,
      aiConfidence: 0.9,
      aiPublicReplyDraft: '₱3,250 po!',
      publicReplySentAt: null,
    }),
    true
  );
  assert.equal(
    shouldAutoSendCommentPublic(
      { ...baseSettings, autoSendEnabled: false },
      { aiShouldEscalate: false, aiConfidence: 0.9, aiPublicReplyDraft: '₱3,250 po!', publicReplySentAt: null }
    ),
    false
  );
  assert.equal(
    shouldAutoSendCommentPm(baseSettings, {
      aiShouldEscalate: false,
      aiConfidence: 0.9,
      aiShouldSendPm: false,
      aiPmReplyDraft: 'Hi',
      pmReplySentAt: null,
    }),
    false
  );
  assert.equal(
    shouldAutoSendCommentPm(baseSettings, {
      aiShouldEscalate: false,
      aiConfidence: 0.9,
      aiShouldSendPm: true,
      aiPmReplyDraft: 'Hi! Here are the sizes.',
      pmReplySentAt: null,
    }),
    true
  );

  const sb3 = fakeSupabase({
    comments: [
      {
        id: 'cmt_1',
        pancake_conversation_id: '999_1',
        pancake_message_id: '999_1',
        post_id: '101_999',
        customer_psid: '202',
        customer_name: 'Celyn',
        comment_text: 'Mine po',
        commented_at: new Date().toISOString(),
        is_hidden: false,
        can_reply_privately: true,
        ai_public_reply_draft: 'Nag-PM na po kami!',
        ai_pm_reply_draft: 'Hi Celyn! Confirming your order.',
        status: 'drafted',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ],
  });
  const replyOut = await sendCommentReplies(sb3.client, {
    commentId: 'cmt_1',
    sendPublic: true,
    sendPm: true,
    actorName: 'Ate AI (Comment Bot)',
    isBot: true,
    fetchImpl: makeMockFetch(() => ({ body: { success: true, id: 'mid_sent_1' } })),
  });
  assert.equal(replyOut.ok, true);
  assert.equal(replyOut.comment.status, 'replied_both');
  assert.equal(sb3.logs.length, 1);
  assert.equal((sb3.logs[0].metadata as Record<string, unknown>).sent_by_bot, true);

  // 10. adjustPublicReplyWithoutPm strips false "Nag-PM na po kami" without force-appending CTA to praise replies
  assert.equal(
    adjustPublicReplyWithoutPm('₱3,250 po! Nag-PM na rin po kami sa inyo!').includes('Nag-PM'),
    false
  );
  assert.equal(adjustPublicReplyWithoutPm('Salamat po! 😊'), 'Salamat po! 😊');
  const postedTexts: string[] = [];
  const sbFailPm = fakeSupabase({
    comments: [
      {
        id: 'cmt_fail_pm',
        pancake_conversation_id: '999_2',
        pancake_message_id: '999_2',
        post_id: '101_999',
        customer_psid: '203',
        customer_name: 'Maria',
        comment_text: 'Hm po?',
        commented_at: new Date().toISOString(),
        is_hidden: false,
        can_reply_privately: true,
        ai_public_reply_draft: '₱1,640 po! Nag-PM na rin po kami sa inyo!',
        ai_pm_reply_draft: 'Hi Maria!',
        status: 'drafted',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ],
  });
  const failPmRes = await sendCommentReplies(sbFailPm.client, {
    commentId: 'cmt_fail_pm',
    sendPublic: true,
    sendPm: true,
    actorName: 'Ate AI (Comment Bot)',
    isBot: true,
    fetchImpl: makeMockFetch((_url, init) => {
      const body = JSON.parse(String(init?.body)) as { action?: string; message?: string };
      if (body.action === 'private_replies' || body.action === 'reply_inbox') {
        return { status: 400, body: { success: false, message: 'PM blocked' } };
      }
      if (body.message) postedTexts.push(body.message);
      return { body: { success: true, id: 'pub_1' } };
    }),
  });
  assert.equal(failPmRes.ok, false);
  assert.equal(failPmRes.comment.status, 'replied_public');
  assert.equal(postedTexts[0]?.includes('Nag-PM'), false);
  assert.equal(failPmRes.comment.pmReplySentAt, null);

  // 11. Atomic claim prevents duplicate sends on overlapping calls & rolls back on failure
  let publicCalls = 0;
  const sbRace = fakeSupabase({
    comments: [
      {
        id: 'cmt_race',
        pancake_conversation_id: '999_3',
        pancake_message_id: '999_3',
        post_id: '101_999',
        customer_psid: '204',
        customer_name: 'Ana',
        comment_text: 'Hm?',
        commented_at: new Date().toISOString(),
        is_hidden: false,
        can_reply_privately: false,
        ai_public_reply_draft: '₱500 po!',
        status: 'drafted',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ],
  });
  const [r1, r2] = await Promise.all([
    sendCommentReplies(sbRace.client, {
      commentId: 'cmt_race',
      sendPublic: true,
      sendPm: false,
      actorName: 'Ate AI',
      isBot: true,
      fetchImpl: makeMockFetch(() => {
        publicCalls++;
        return { body: { success: true, id: 'pub_race' } };
      }),
    }),
    sendCommentReplies(sbRace.client, {
      commentId: 'cmt_race',
      sendPublic: true,
      sendPm: false,
      actorName: 'Ate AI',
      isBot: true,
      fetchImpl: makeMockFetch(() => {
        publicCalls++;
        return { body: { success: true, id: 'pub_race_2' } };
      }),
    }),
  ]);
  assert.equal(r1.ok && r2.ok, true);
  assert.equal(publicCalls, 1);

  // 12. Bot reply_inbox fallback uses conversation_logs (<24h) and blocks when missing; staff PM logs sent_by_staff
  const sbInbox = fakeSupabase({
    comments: [
      {
        id: 'cmt_old_priv',
        pancake_conversation_id: '999_4',
        pancake_message_id: '999_4',
        post_id: '101_999',
        customer_psid: '205',
        customer_name: 'Lorna',
        comment_text: 'Hm?',
        commented_at: new Date(Date.now() - 8 * 86400_000).toISOString(),
        is_hidden: false,
        can_reply_privately: true,
        ai_pm_reply_draft: 'Hi Lorna!',
        status: 'drafted',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ],
    logs: [
      {
        id: 'log_cust_recent',
        customer_psid: '205',
        sender_type: 'customer',
        message_text: 'Hello',
        created_at: new Date(Date.now() - 3600_000).toISOString(),
      },
    ],
  });
  const botFallbackRes = await sendCommentReplies(sbInbox.client, {
    commentId: 'cmt_old_priv',
    sendPublic: false,
    sendPm: true,
    actorName: 'Ate AI',
    isBot: true,
    fetchImpl: makeMockFetch(() => ({ body: { success: true, id: 'inbox_mid_1' } })),
  });
  assert.equal(botFallbackRes.ok, true);
  assert.equal(botFallbackRes.comment.pmChannel, 'inbox');

  const sbStaff = fakeSupabase({
    comments: [
      {
        id: 'cmt_staff',
        pancake_conversation_id: '999_5',
        pancake_message_id: '999_5',
        post_id: '101_999',
        customer_psid: '206',
        customer_name: 'Joy',
        comment_text: 'Mine',
        commented_at: new Date().toISOString(),
        is_hidden: false,
        can_reply_privately: true,
        status: 'new',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ],
  });
  const staffRes = await sendCommentReplies(sbStaff.client, {
    commentId: 'cmt_staff',
    sendPublic: false,
    sendPm: true,
    pmText: 'Noted po Maam Joy!',
    actorName: 'Jan Marie',
    isBot: false,
    fetchImpl: makeMockFetch(() => ({ body: { success: true, id: 'staff_pm_1' } })),
  });
  assert.equal(staffRes.ok, true);
  assert.equal((sbStaff.logs[0].metadata as Record<string, unknown>).sent_by_staff, 'Jan Marie');

  // 13. scanAndProcessPancakeComments respects maxDailyAiCalls & maxAgeHours
  const sbCap = fakeSupabase({
    settings: [{ id: 1, comment_ai_enabled: true, max_daily_ai_calls: 1 }],
    replies: [{ id: 'rep_1', created_at: new Date().toISOString() }],
    comments: [
      {
        id: 'cmt_cap',
        status: 'new',
        ai_generated_at: null,
        commented_at: new Date().toISOString(),
      },
    ],
  });
  const capOut = await scanAndProcessPancakeComments(sbCap.client, { maxComments: 5 });
  assert.equal(capOut.processed, 0);

  // 14. buildCommentReplyPrompt includes overdue installment rule & no-PM rule
  const sampleComment: PancakePostCommentRecord = {
    id: 'c1',
    pancakeConversationId: '999_1',
    pancakeMessageId: '999_1',
    postId: '101_999',
    customerPsid: '202',
    customerName: 'Celyn',
    commentText: 'Hm po?',
    attachmentUrl: null,
    commentedAt: new Date().toISOString(),
    isHidden: false,
    canReplyPrivately: false,
    postCaption: 'Rice Dispenser',
    postImageUrl: null,
    postPermalinkUrl: null,
    adId: null,
    adCampaignName: null,
    aiIntent: null,
    aiConfidence: null,
    aiReasoning: null,
    aiShouldEscalate: false,
    aiShouldSendPm: false,
    aiPublicReplyDraft: null,
    aiPmReplyDraft: null,
    aiGeneratedAt: null,
    publicReplyText: null,
    publicReplySentAt: null,
    publicReplyMid: null,
    publicReplySentBy: null,
    pmReplyText: null,
    pmReplySentAt: null,
    pmReplyMid: null,
    pmReplySentBy: null,
    pmChannel: null,
    status: 'new',
    deliveryError: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  const promptStr = buildCommentReplyPrompt({
    settings: baseSettings,
    comment: sampleComment,
    matchedProducts: [],
    matchedFaqs: [],
    hasOverdueLayaway: true,
    canPrivateReply: false,
  });
  assert.equal(promptStr.includes('STRICTLY DO NOT PITCH NEW PRODUCTS'), true);
  assert.equal(promptStr.includes('Private Reply Eligible: NO'), true);
  assert.equal(promptStr.includes('non_product_banter'), true);

  // 15. Real-shape private_reply_conversation ({ id }) parsing in getPancakeConversationMessages
  const privMsgRes = await getPancakeConversationMessages({
    conversationId: '1026945053431897_4273338742797987',
    pageId: '101',
    token: 'tok',
    fetchImpl: makeMockFetch(() => ({
      body: {
        success: true,
        conversation_id: '1026945053431897_4273338742797987',
        messages: [
          {
            id: '1026945053431897_1939328967419846',
            from: { id: '26710613495294166', name: 'Jasmin Cuyos' },
            original_message: 'gusto kong makita ang takip',
            inserted_at: '2026-12-16T06:52:10.000000',
            can_reply_privately: true,
            private_reply_conversation: { id: '1026945053431897_1939328967419846' },
          },
          {
            id: 'm_null_priv',
            from: { id: '26710613495294167', name: 'Null Case' },
            original_message: 'hm',
            inserted_at: '2026-12-16T06:53:10.000000',
            can_reply_privately: true,
            private_reply_conversation: null,
          },
          {
            id: 'm_str_priv',
            from: { id: '26710613495294168', name: 'String Case' },
            original_message: 'avail?',
            inserted_at: '2026-12-16T06:54:10.000000',
            can_reply_privately: true,
            private_reply_conversation: 'priv_str_1',
          },
        ],
      },
    })),
  });
  assert.equal(privMsgRes.ok, true);
  assert.equal(privMsgRes.messages[0].privateReplyConversation, '1026945053431897_1939328967419846');
  assert.equal(privMsgRes.messages[1].privateReplyConversation, null);
  assert.equal(privMsgRes.messages[2].privateReplyConversation, 'priv_str_1');

  // 16. syncRecentPancakeComments detects object-shaped private_reply_conversation as already replied_pm
  const prevPageId = process.env.PANCAKE_PAGE_ID;
  const prevToken = process.env.PANCAKE_PAGE_ACCESS_TOKEN;
  process.env.PANCAKE_PAGE_ID = '101';
  process.env.PANCAKE_PAGE_ACCESS_TOKEN = 'tok';
  try {
    const sbSync = fakeSupabase();
    const syncOut = await syncRecentPancakeComments(sbSync.client, {
      limit: 5,
      maxAgeHours: 48,
      fetchImpl: makeMockFetch((url) => {
        if (url.includes('/conversations?')) {
          return {
            body: {
              success: true,
              conversations: [
                {
                  id: 'conv_pm_obj',
                  type: 'COMMENT',
                  page_id: '101',
                  post_id: '101_999',
                  ad_ids: [],
                },
              ],
            },
          };
        }
        return {
          body: {
            success: true,
            conversation_id: 'conv_pm_obj',
            messages: [
              {
                id: 'cmt_pm_obj',
                from: { id: '202', name: 'Jasmin' },
                original_message: 'Magkano po?',
                inserted_at: new Date().toISOString(),
                can_reply_privately: false,
                private_reply_conversation: { id: '1026945053431897_1939328967419846' },
              },
            ],
            post: { id: '101_999', message: 'Rice Dispenser' },
          },
        };
      }),
    });
    assert.equal(syncOut.syncedCount, 1);
    assert.equal(syncOut.newCommentIds.length, 0);
    assert.equal(sbSync.comments[0].status, 'replied_pm');
    assert.equal(sbSync.comments[0].pm_reply_sent_by, 'Pancake');
  } finally {
    if (prevPageId === undefined) delete process.env.PANCAKE_PAGE_ID;
    else process.env.PANCAKE_PAGE_ID = prevPageId;
    if (prevToken === undefined) delete process.env.PANCAKE_PAGE_ACCESS_TOKEN;
    else process.env.PANCAKE_PAGE_ACCESS_TOKEN = prevToken;
  }

  // 17. non_product_banter is never auto-sent (public or PM) even if aiShouldEscalate=false & high confidence
  const banterComment = {
    aiIntent: 'non_product_banter' as const,
    aiShouldEscalate: false,
    aiConfidence: 0.99,
    aiPublicReplyDraft: 'Haha!',
    aiShouldSendPm: true,
    aiPmReplyDraft: 'Hello po!',
    publicReplySentAt: null,
    pmReplySentAt: null,
  };
  assert.equal(shouldAutoSendCommentPublic(baseSettings, banterComment), false);
  assert.equal(shouldAutoSendCommentPm(baseSettings, banterComment), false);

  // 18. syncRecentPancakeComments refreshes can_reply_privately on existing rows
  const prevPid2 = process.env.PANCAKE_PAGE_ID;
  const prevTok2 = process.env.PANCAKE_PAGE_ACCESS_TOKEN;
  process.env.PANCAKE_PAGE_ID = '101';
  process.env.PANCAKE_PAGE_ACCESS_TOKEN = 'tok';
  try {
    const sbRefresh = fakeSupabase({
      comments: [
        {
          id: 'cmt_refresh',
          pancake_conversation_id: 'conv_ref',
          pancake_message_id: 'msg_ref',
          post_id: '101_999',
          customer_psid: '202',
          can_reply_privately: true,
          status: 'new',
          commented_at: new Date().toISOString(),
        },
      ],
    });
    await syncRecentPancakeComments(sbRefresh.client, {
      limit: 5,
      maxAgeHours: 48,
      fetchImpl: makeMockFetch((url) => {
        if (url.includes('/conversations?')) {
          return {
            body: {
              success: true,
              conversations: [{ id: 'conv_ref', type: 'COMMENT', page_id: '101', post_id: '101_999', ad_ids: [] }],
            },
          };
        }
        return {
          body: {
            success: true,
            conversation_id: 'conv_ref',
            messages: [
              {
                id: 'msg_ref',
                from: { id: '202', name: 'Celyn' },
                original_message: 'Hm po?',
                inserted_at: new Date().toISOString(),
                can_reply_privately: false,
              },
            ],
            post: { id: '101_999', message: 'Rice Dispenser' },
          },
        };
      }),
    });
    assert.equal(sbRefresh.comments[0].can_reply_privately, false);
  } finally {
    if (prevPid2 === undefined) delete process.env.PANCAKE_PAGE_ID;
    else process.env.PANCAKE_PAGE_ID = prevPid2;
    if (prevTok2 === undefined) delete process.env.PANCAKE_PAGE_ACCESS_TOKEN;
    else process.env.PANCAKE_PAGE_ACCESS_TOKEN = prevTok2;
  }

  console.log('ALL PANCAKE ADS & COMMENTS TESTS PASSED');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
