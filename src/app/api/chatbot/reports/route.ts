import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getTaskCaller } from '@/lib/services/staff-tasks/task-caller';
import {
  createChatbotIssueReport,
  listChatbotIssueReports,
  listMyChatbotReports,
  listRecentBotChats,
  updateChatbotIssueReport,
} from '@/lib/services/chatbot/chatbot-report-service';

export const dynamic = 'force-dynamic';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export async function GET(req: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });

    const url = new URL(req.url);
    const mode = url.searchParams.get('mode') || 'list';

    if (mode === 'recent_chats') {
      if (!caller.isManagement && !caller.isSales) {
        return NextResponse.json({ error: 'Only Sales and Owners can report chatbot issues.' }, { status: 403 });
      }
      const q = url.searchParams.get('q');
      const chats = await listRecentBotChats(supabase, { q, callerId: caller.id });
      return NextResponse.json({ chats });
    }

    if (mode === 'mine') {
      const reports = await listMyChatbotReports(supabase, { id: caller.id, name: caller.name });
      return NextResponse.json({ reports });
    }

    if (!caller.isManagement) {
      return NextResponse.json({ error: 'Only Owners/Admins can view chatbot reports.' }, { status: 403 });
    }

    const status = url.searchParams.get('status') || 'open';
    const category = url.searchParams.get('category') || 'all';
    const data = await listChatbotIssueReports(supabase, { status, category });
    return NextResponse.json(data);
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
      return NextResponse.json({ error: 'Only Sales and Owners can submit chatbot reports.' }, { status: 403 });
    }

    const body = (await req.json()) as {
      category?: unknown;
      note?: string | null;
      psid?: string | null;
      customerId?: string | null;
      customerName?: string | null;
      chatbotReplyId?: string | null;
      botDraftText?: string | null;
      source?: unknown;
      screenshotBase64?: unknown;
    };

    const report = await createChatbotIssueReport(supabase, {
      category: body.category,
      note: body.note,
      psid: body.psid,
      customerId: body.customerId,
      customerName: body.customerName,
      chatbotReplyId: body.chatbotReplyId,
      botDraftText: body.botDraftText,
      source: body.source,
      screenshotBase64: body.screenshotBase64,
      reporterId: caller.id,
      reporterName: caller.name,
    });

    return NextResponse.json({ report }, { status: 201 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isClientErr = /what went wrong|Missing photo|Unsupported|too large|Empty or unreadable/i.test(msg);
    return NextResponse.json({ error: msg }, { status: isClientErr ? 400 : 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller || !caller.isManagement) {
      return NextResponse.json({ error: 'Only Owners/Admins can update chatbot reports.' }, { status: 403 });
    }

    const body = (await req.json()) as {
      id?: string;
      status?: unknown;
      resolutionNote?: string | null;
    };

    if (!body.id) {
      return NextResponse.json({ error: 'Report ID is required.' }, { status: 400 });
    }

    const report = await updateChatbotIssueReport(supabase, {
      id: body.id,
      status: body.status,
      resolutionNote: body.resolutionNote,
      callerName: caller.name,
    });

    return NextResponse.json({ report });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
