/**
 * Meta Direct Post Comments offline unit tests.
 * Zero live network sends, zero DB, zero LLM calls.
 * Run: npx tsx scripts/tests/meta-direct-comments.test.ts
 */
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  isPlaceholderCommenterPsid,
  parseMetaFeedCommentValue,
  shouldUseMetaForComment,
  summarizeMetaCommentScopes,
} from '@/lib/meta/meta-comment-rules';
import { sendCommentReplies } from '@/lib/services/chatbot/chatbot-comment-dispatch';
import {
  replyMetaCommentDirect,
  sendMetaPrivateReplyDirect,
  setMetaCommentHiddenDirect,
  syncMetaComments,
} from '@/lib/services/meta/meta-comment-client';

function makeFakeSupabase(seedComment: Record<string, unknown>) {
  const comments = [{ ...seedComment }];
  const customers: Array<Record<string, unknown>> = [];
  const logs: Array<Record<string, unknown>> = [];

  const makeChain = (table: string) => {
    const filters: Array<(r: Record<string, unknown>) => boolean> = [];
    let isSingle = false;
    let limitCount: number | null = null;

    const getRows = () => {
      if (table === 'pancake_post_comments') return comments;
      if (table === 'customers') return customers;
      if (table === 'conversation_logs') return logs;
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
      is: (col: string, val: unknown) => {
        filters.push((r) => (val === null ? r[col] == null : r[col] === val));
        return chain;
      },
      gte: (col: string, val: string) => {
        filters.push((r) => String(r[col] ?? '') >= val);
        return chain;
      },
      order: () => chain,
      limit: (n: number) => {
        limitCount = n;
        return chain;
      },
      single: () => {
        isSingle = true;
        return Promise.resolve(runSelect());
      },
      maybeSingle: () => {
        isSingle = true;
        return Promise.resolve(runSelect());
      },
      upsert: (payload: Record<string, unknown>) => {
        customers.push(payload);
        return Promise.resolve({ data: payload, error: null });
      },
      insert: (payload: Record<string, unknown> | Array<Record<string, unknown>>) => {
        const list = Array.isArray(payload) ? payload : [payload];
        for (const item of list) getRows().push({ id: `row-${getRows().length + 1}`, ...item });
        return Promise.resolve({ data: list, error: null });
      },
      update: (patch: Record<string, unknown>) => {
        const subFilters: Array<(r: Record<string, unknown>) => boolean> = [];
        const applyUpdate = () => {
          const matched: Array<Record<string, unknown>> = [];
          for (const row of getRows()) {
            if (filters.every((fn) => fn(row)) && subFilters.every((fn) => fn(row))) {
              Object.assign(row, patch);
              matched.push(row);
            }
          }
          return matched;
        };
        const updChain: Record<string, unknown> = {
          eq: (col: string, val: unknown) => {
            subFilters.push((r) => r[col] === val);
            return updChain;
          },
          is: (col: string, val: unknown) => {
            subFilters.push((r) => (val === null ? r[col] == null : r[col] === val));
            return updChain;
          },
          select: () => ({
            single: () => Promise.resolve({ data: applyUpdate()[0] ?? null, error: null }),
            then: (resolve: (v: unknown) => void) => resolve({ data: applyUpdate(), error: null }),
          }),
          then: (resolve: (v: unknown) => void) => resolve({ data: applyUpdate(), error: null }),
        };
        return updChain;
      },
      then: (resolve: (v: unknown) => void) => resolve(runSelect()),
    };
    return chain;
  };

  const client = {
    from: (table: string) => makeChain(table),
    functions: { invoke: async () => ({ data: null, error: null }) },
  } as unknown as SupabaseClient;

  return { client, comments, customers, logs };
}

async function run() {
  // 1. parseMetaFeedCommentValue tests
  const addCust = parseMetaFeedCommentValue({
    item: 'comment',
    verb: 'add',
    comment_id: '101058226004061_999',
    post_id: '101058226004061_123',
    from: { id: '4643561922410827', name: 'Keneth Ornos' },
    message: 'Hm po rice barrel?',
    created_time: 1797518000,
  });
  assert.ok(addCust);
  assert.equal(addCust.isFromPage, false);
  assert.equal(addCust.verb, 'add');
  assert.equal(addCust.fromName, 'Keneth Ornos');
  assert.equal(addCust.message, 'Hm po rice barrel?');

  const addPage = parseMetaFeedCommentValue({
    item: 'comment',
    verb: 'add',
    comment_id: '101058226004061_1000',
    post_id: '101058226004061_123',
    parent_id: '101058226004061_999',
    from: { id: '101058226004061', name: 'Negosyanteng Pinoy PH' },
    message: 'Nag-PM na po kami!',
  });
  assert.ok(addPage);
  assert.equal(addPage.isFromPage, true);

  const photoOnly = parseMetaFeedCommentValue({
    item: 'comment',
    verb: 'add',
    comment_id: '101058226004061_1001',
    post_id: '101058226004061_123',
    photo: 'https://scontent.xx.fbcdn.net/photo.jpg',
  });
  assert.ok(photoOnly);
  assert.equal(photoOnly.fromId, null);
  assert.equal(photoOnly.message, '[Sent a photo]');

  const hideEv = parseMetaFeedCommentValue({
    item: 'comment',
    verb: 'hide',
    comment_id: '101058226004061_999',
    post_id: '101058226004061_123',
  });
  assert.equal(hideEv?.verb, 'hide');

  const unhideEv = parseMetaFeedCommentValue({
    item: 'comment',
    verb: 'unhide',
    comment_id: '101058226004061_999',
    post_id: '101058226004061_123',
  });
  assert.equal(unhideEv?.verb, 'unhide');

  const removeEv = parseMetaFeedCommentValue({
    item: 'comment',
    verb: 'remove',
    comment_id: '101058226004061_999',
    post_id: '101058226004061_123',
  });
  assert.equal(removeEv?.verb, 'remove');

  assert.equal(parseMetaFeedCommentValue({ item: 'status', verb: 'add' }), null);

  // 2. Routing & scope helpers
  assert.equal(shouldUseMetaForComment({ source: 'meta', pancakeConversationId: 'meta:123' }, true), true);
  assert.equal(shouldUseMetaForComment({ source: 'pancake', pancakeConversationId: '101_222' }, true), false);
  assert.equal(shouldUseMetaForComment({ source: 'pancake', pancakeConversationId: '101_222' }, false), true);
  assert.equal(isPlaceholderCommenterPsid('fb_commenter_123'), true);
  assert.equal(isPlaceholderCommenterPsid('4643561922410827'), false);

  const scopesMissing = summarizeMetaCommentScopes(['pages_messaging', 'pages_read_engagement']);
  assert.equal(scopesMissing.readyForDirectComments, false);
  assert.deepEqual(scopesMissing.missingScopes, ['pages_read_user_content', 'pages_manage_engagement']);

  const scopesReady = summarizeMetaCommentScopes([
    'pages_messaging',
    'pages_read_engagement',
    'pages_read_user_content',
    'pages_manage_engagement',
  ]);
  assert.equal(scopesReady.readyForDirectComments, true);
  assert.deepEqual(scopesReady.missingScopes, []);

  // 3. sendCommentReplies with Meta Direct (PM-first + PSID backfill + Public reply)
  const callOrder: string[] = [];
  const { client, comments, logs } = makeFakeSupabase({
    id: 'cmt-1',
    source: 'meta',
    pancake_conversation_id: 'meta:101058226004061_123',
    pancake_message_id: '101058226004061_999',
    post_id: '101058226004061_123',
    customer_psid: 'fb_commenter_101058226004061_999',
    customer_name: 'Keneth Ornos',
    comment_text: 'Hm po rice barrel?',
    commented_at: new Date().toISOString(),
    is_hidden: false,
    can_reply_privately: true,
    status: 'new',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });

  const dispatchRes = await sendCommentReplies(client, {
    commentId: 'cmt-1',
    sendPublic: true,
    publicText: 'Nag-PM na po kami!',
    sendPm: true,
    pmText: 'Hello Keneth! ₱1,640 po ang 25kg rice barrel.',
    actorName: 'Keneth Ornos',
    isBot: false,
    metaSenders: {
      privateReply: async ({ commentId, text }) => {
        callOrder.push(`pm:${commentId}:${text}`);
        return { ok: true, messageId: 'm_meta_pm_1', recipientId: '4643561922410827' };
      },
      publicReply: async ({ commentId, text }) => {
        callOrder.push(`pub:${commentId}:${text}`);
        return { ok: true, replyId: '101058226004061_1002' };
      },
    },
  });

  assert.equal(dispatchRes.ok, true);
  assert.equal(callOrder.length, 2);
  assert.ok(callOrder[0].startsWith('pm:101058226004061_999:'));
  assert.ok(callOrder[1].startsWith('pub:101058226004061_999:'));
  assert.equal(comments[0].customer_psid, '4643561922410827');
  assert.equal(comments[0].status, 'replied_both');
  assert.equal(logs.length, 1);
  assert.equal(logs[0].customer_psid, '4643561922410827');

  // 4. Demo Mode guard on meta-comment-client
  const prevDemo = process.env.NEXT_PUBLIC_DEMO_MODE;
  process.env.NEXT_PUBLIC_DEMO_MODE = 'true';
  try {
    const syncBlocked = await syncMetaComments(client);
    assert.equal(syncBlocked.ok, false);
    assert.match(syncBlocked.error || '', /Demo Mode/i);

    const repBlocked = await replyMetaCommentDirect(client, { commentId: '1', text: 'hi' });
    assert.equal(repBlocked.ok, false);

    const pmBlocked = await sendMetaPrivateReplyDirect(client, { commentId: '1', text: 'hi' });
    assert.equal(pmBlocked.ok, false);

    const hideBlocked = await setMetaCommentHiddenDirect(client, { commentId: '1', isHidden: true });
    assert.equal(hideBlocked.ok, false);
  } finally {
    if (prevDemo === undefined) delete process.env.NEXT_PUBLIC_DEMO_MODE;
    else process.env.NEXT_PUBLIC_DEMO_MODE = prevDemo;
  }

  console.log('All meta-direct-comments tests passed!');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
