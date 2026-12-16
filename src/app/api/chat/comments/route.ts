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

    return NextResponse.json({ comments, syncResult });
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
      action?: 'sync' | 'generate_draft' | 'send_reply' | 'dismiss';
      commentId?: string;
      generateDrafts?: boolean;
      sendPublic?: boolean;
      publicText?: unknown;
      sendPm?: boolean;
      pmText?: unknown;
      forceResendPublic?: boolean;
      forceResendPm?: boolean;
    };

    if (body.action === 'sync') {
      const syncResult = await syncRecentPancakeComments(supabase, { limit: 20, maxAgeHours: 168 });
      let processed = 0;
      if (body.generateDrafts) {
        const aiRes = await scanAndProcessPancakeComments(supabase, {
          maxComments: 6,
          maxAgeHours: 24,
          autoSendAllowed: false,
        });
        processed = aiRes.processed;
      }
      const comments = await listPancakeComments(supabase, { statusFilter: 'all', limit: 60 });
      return NextResponse.json({ ok: true, syncResult, processed, comments });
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

    return NextResponse.json({ error: 'Unsupported action.' }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
