import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import {
  generateCommentReplyDraft,
  scanAndProcessPancakeComments,
  sendCommentReplies,
} from '@/lib/services/chatbot/chatbot-comment-reply-service';
import {
  listPancakeComments,
  syncRecentPancakeComments,
} from '@/lib/services/pancake/pancake-comment-sync-service';
import { getPancakeConfig } from '@/lib/services/pancake/pancake-client';
import { mapCommentDbRow } from '@/lib/services/pancake/pancake-ad-context-service';
import {
  checkMetaCommentAccess,
  setMetaCommentHiddenDirect,
  syncMetaComments,
} from '@/lib/services/meta/meta-comment-client';
import { getTaskCaller } from '@/lib/services/staff-tasks/task-caller';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export async function GET(req: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller || (!caller.isManagement && !caller.isSales)) {
      return NextResponse.json({ error: 'Not allowed' }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const shouldSync = searchParams.get('sync') === '1';
    let syncResult: { syncedCount: number; newCommentIds: string[]; error?: string } | null = null;
    if (shouldSync) {
      syncResult = await syncRecentPancakeComments(supabase, { limit: 20, maxAgeHours: 168 });
    }

    const statusParam = searchParams.get('status');
    const statusFilter: 'pending' | 'replied' | 'all' =
      statusParam === 'pending' || statusParam === 'replied' ? statusParam : 'all';

    const comments = await listPancakeComments(supabase, {
      statusFilter,
      psid: searchParams.get('psid')?.trim() || undefined,
      search: searchParams.get('search')?.trim() || undefined,
      limit: 60,
    });
    const metaAccess = searchParams.get('check') === '1' ? await checkMetaCommentAccess(supabase) : undefined;

    return NextResponse.json({ comments, syncResult, ...(metaAccess ? { metaAccess } : {}) });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller || (!caller.isManagement && !caller.isSales)) {
      return NextResponse.json({ error: 'Not allowed' }, { status: 403 });
    }

    const body = (await req.json()) as {
      action?: 'sync' | 'generate_draft' | 'send_reply' | 'dismiss' | 'toggle_hide';
      commentId?: string;
      isHidden?: boolean;
      generateDrafts?: boolean;
      sendPublic?: boolean;
      publicText?: unknown;
      sendPm?: boolean;
      pmText?: unknown;
      forceResendPublic?: boolean;
      forceResendPm?: boolean;
    };

    if (body.action === 'sync') {
      const metaRes = await syncMetaComments(supabase, { postLimit: 10, commentLimit: 20, maxAgeHours: 168 });
      const pancakeConfigured = getPancakeConfig().configured;
      const pancakeRes = pancakeConfigured
        ? await syncRecentPancakeComments(supabase, { limit: 20, maxAgeHours: 168 })
        : null;

      const combinedCount = (metaRes.ok ? metaRes.syncedCount : 0) + (pancakeRes?.syncedCount ?? 0);
      const combinedNewIds = [...metaRes.newCommentIds, ...(pancakeRes?.newCommentIds ?? [])];
      const syncOk = metaRes.ok || Boolean(pancakeRes && !pancakeRes.error);
      const metaAccess = metaRes.missingPermissions ? await checkMetaCommentAccess(supabase) : undefined;

      let processed = 0;
      if (body.generateDrafts && syncOk) {
        const aiRes = await scanAndProcessPancakeComments(supabase, {
          maxComments: 6,
          maxAgeHours: 24,
          autoSendAllowed: false,
        });
        processed = aiRes.processed;
      }
      const comments = await listPancakeComments(supabase, { statusFilter: 'all', limit: 60 });
      return NextResponse.json({
        ok: syncOk,
        syncResult: {
          syncedCount: combinedCount,
          newCommentIds: combinedNewIds,
          error: !syncOk ? metaRes.error || pancakeRes?.error : undefined,
        },
        metaWarning: !metaRes.ok ? metaRes.error : undefined,
        ...(metaAccess ? { metaAccess } : {}),
        processed,
        comments,
      });
    }

    const commentId = typeof body.commentId === 'string' ? body.commentId.trim() : '';
    if (!commentId) {
      return NextResponse.json({ error: 'commentId is required.' }, { status: 400 });
    }

    if (body.action === 'generate_draft') {
      const comment = await generateCommentReplyDraft(supabase, commentId, { forceRegenerate: true });
      return NextResponse.json({ ok: true, comment });
    }

    if (body.action === 'send_reply') {
      if (body.publicText !== undefined && typeof body.publicText !== 'string') {
        return NextResponse.json({ error: 'publicText must be a string.' }, { status: 400 });
      }
      if (body.pmText !== undefined && typeof body.pmText !== 'string') {
        return NextResponse.json({ error: 'pmText must be a string.' }, { status: 400 });
      }
      const publicText = typeof body.publicText === 'string' ? body.publicText.trim() : undefined;
      const pmText = typeof body.pmText === 'string' ? body.pmText.trim() : undefined;
      if ((publicText && publicText.length > 2000) || (pmText && pmText.length > 2000)) {
        return NextResponse.json({ error: 'Reply text must be 2000 characters or less.' }, { status: 400 });
      }
      const res = await sendCommentReplies(supabase, {
        commentId,
        sendPublic: Boolean(body.sendPublic),
        publicText,
        sendPm: Boolean(body.sendPm),
        pmText,
        actorName: caller.name,
        isBot: false,
        forceResendPublic: Boolean(body.forceResendPublic),
        forceResendPm: Boolean(body.forceResendPm),
      });
      return NextResponse.json({ ok: res.ok, comment: res.comment, errors: res.errors });
    }

    if (body.action === 'dismiss') {
      const { error } = await supabase
        .from('pancake_post_comments')
        .update({ status: 'dismissed', updated_at: new Date().toISOString() })
        .eq('id', commentId);
      if (error) throw error;
      return NextResponse.json({ ok: true });
    }

    if (body.action === 'toggle_hide') {
      const { data: row, error: fetchErr } = await supabase
        .from('pancake_post_comments')
        .select('*')
        .eq('id', commentId)
        .single();
      if (fetchErr || !row) {
        return NextResponse.json({ error: 'Comment not found.' }, { status: 404 });
      }
      const nextHidden = typeof body.isHidden === 'boolean' ? body.isHidden : !Boolean(row.is_hidden);
      const hideRes = await setMetaCommentHiddenDirect(supabase, {
        commentId: String(row.pancake_message_id),
        isHidden: nextHidden,
      });
      if (!hideRes.ok) {
        return NextResponse.json({ ok: false, error: hideRes.error || 'Failed to update comment visibility.' }, { status: 400 });
      }
      const { data: updated, error: updErr } = await supabase
        .from('pancake_post_comments')
        .update({ is_hidden: nextHidden, updated_at: new Date().toISOString() })
        .eq('id', commentId)
        .select('*')
        .single();
      if (updErr) throw updErr;
      return NextResponse.json({ ok: true, comment: mapCommentDbRow(updated as Record<string, unknown>) });
    }

    return NextResponse.json({ error: 'Unsupported action.' }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
