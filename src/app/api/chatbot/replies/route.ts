import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { scanTransferredInquiries } from '@/lib/services/chatbot/chatbot-burst-worker';
import {
  getChatbotDashboardData,
  getLatestDraftForPsid,
} from '@/lib/services/chatbot/chatbot-dashboard-service';
import { ChatbotError } from '@/lib/services/chatbot/chatbot-knowledge-service';
import { createPosOrderFromChatbotReply } from '@/lib/services/chatbot/chatbot-order-intake';
import { getTaskCaller } from '@/lib/services/staff-tasks/task-caller';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

function fail(err: unknown) {
  const status = err instanceof ChatbotError ? err.status : 500;
  return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status });
}

export async function GET(req: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });

    const params = new URL(req.url).searchParams;
    const view = params.get('view') || 'psid';

    if (view === 'dashboard') {
      if (!caller.isManagement) return NextResponse.json({ error: 'Owners only' }, { status: 403 });
      return NextResponse.json(await getChatbotDashboardData(supabase));
    }

    const psid = params.get('psid')?.trim();
    if (!psid) return NextResponse.json({ error: 'psid is required' }, { status: 400 });
    return NextResponse.json(await getLatestDraftForPsid(supabase, psid));
  } catch (err) {
    return fail(err);
  }
}

export async function POST(req: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });

    const body = (await req.json().catch(() => ({}))) as {
      action?: 'scan' | 'generate_for_psid' | 'mark_copied' | 'dismiss' | 'create_order';
      replyId?: string;
      psid?: string;
      maxThreads?: number;
      lookbackHours?: number;
      ackSupplierFlags?: boolean;
    };

    if (body.action === 'scan') {
      if (!caller.isManagement) return NextResponse.json({ error: 'Owners only' }, { status: 403 });
      const res = await scanTransferredInquiries(supabase, {
        maxThreads: body.maxThreads ?? 8,
        quietSeconds: 0,
        lookbackHours: body.lookbackHours ?? 48,
      });
      return NextResponse.json(res);
    }

    if (body.action === 'generate_for_psid') {
      if (!body.psid) return NextResponse.json({ error: 'psid is required' }, { status: 400 });
      const res = await scanTransferredInquiries(supabase, {
        targetPsid: body.psid,
        quietSeconds: 0,
        bypassPause: true,
        maxThreads: 1,
      });
      const latest = await getLatestDraftForPsid(supabase, body.psid);
      return NextResponse.json({ ...res, ...latest });
    }

    if (body.action === 'mark_copied') {
      if (!body.replyId) return NextResponse.json({ error: 'replyId is required' }, { status: 400 });
      const { error } = await supabase
        .from('chatbot_replies')
        .update({ status: 'copied' })
        .eq('id', body.replyId)
        .in('status', ['draft', 'escalated']);
      if (error) throw error;
      return NextResponse.json({ success: true });
    }

    if (body.action === 'dismiss') {
      if (!body.replyId) return NextResponse.json({ error: 'replyId is required' }, { status: 400 });
      const { error } = await supabase
        .from('chatbot_replies')
        .update({ status: 'dismissed' })
        .eq('id', body.replyId);
      if (error) throw error;
      return NextResponse.json({ success: true });
    }

    if (body.action === 'create_order') {
      if (!body.replyId) return NextResponse.json({ error: 'replyId is required' }, { status: 400 });
      const created = await createPosOrderFromChatbotReply(supabase, body.replyId, caller, {
        ackSupplierFlags: body.ackSupplierFlags === true,
      });
      return NextResponse.json({ success: true, ...created });
    }

    return NextResponse.json({ error: 'Unsupported action' }, { status: 400 });
  } catch (err) {
    return fail(err);
  }
}
