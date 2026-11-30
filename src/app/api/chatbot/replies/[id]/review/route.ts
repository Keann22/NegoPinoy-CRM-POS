import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import type { ChatbotVerdict } from '@/types';
import { reviewChatbotReply } from '@/lib/services/chatbot/chatbot-dashboard-service';
import { ChatbotError } from '@/lib/services/chatbot/chatbot-knowledge-service';
import { getTaskCaller } from '@/lib/services/staff-tasks/task-caller';

export const dynamic = 'force-dynamic';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const caller = await getTaskCaller();
    if (!caller) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });

    const { id } = await context.params;
    const body = (await req.json()) as {
      verdict?: ChatbotVerdict;
      editedReply?: string | null;
      reviewNote?: string | null;
      saveAsFaq?: boolean;
      saveAsExample?: boolean;
    };

    if (!body.verdict || !['good', 'edited', 'wrong'].includes(body.verdict)) {
      return NextResponse.json({ error: 'Valid verdict (good, edited, wrong) is required.' }, { status: 400 });
    }

    if ((body.saveAsFaq || body.saveAsExample) && !caller.isManagement) {
      return NextResponse.json({ error: 'Only owners/admins can update knowledge base or persona examples.' }, { status: 403 });
    }

    const updated = await reviewChatbotReply(supabase, {
      replyId: id,
      verdict: body.verdict,
      editedReply: body.editedReply,
      reviewNote: body.reviewNote,
      saveAsFaq: Boolean(body.saveAsFaq),
      saveAsExample: Boolean(body.saveAsExample),
      callerName: caller.name,
    });

    return NextResponse.json({ reply: updated });
  } catch (err) {
    const status = err instanceof ChatbotError ? err.status : 500;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status }
    );
  }
}
