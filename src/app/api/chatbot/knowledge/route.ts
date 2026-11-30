import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import {
  ChatbotError,
  deleteVerifiedFaq,
  dismissPendingFaq,
  listKnowledgeData,
  saveVerifiedFaq,
  seedDefaultStoreFaqs,
} from '@/lib/services/chatbot/chatbot-knowledge-service';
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

export async function GET() {
  try {
    const caller = await getTaskCaller();
    if (!caller || !caller.isManagement) {
      return NextResponse.json({ error: 'Owners only' }, { status: 403 });
    }
    return NextResponse.json(await listKnowledgeData(supabase));
  } catch (err) {
    return fail(err);
  }
}

export async function POST(req: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller || !caller.isManagement) {
      return NextResponse.json({ error: 'Owners only' }, { status: 403 });
    }

    const body = (await req.json()) as {
      action?: 'save' | 'seed_defaults' | 'dismiss_pending';
      id?: string | null;
      pendingId?: string | null;
      question?: string;
      answer?: string;
    };

    if (body.action === 'seed_defaults') {
      const res = await seedDefaultStoreFaqs(supabase);
      return NextResponse.json({ success: true, ...res });
    }

    if (body.action === 'dismiss_pending') {
      if (!body.pendingId) return NextResponse.json({ error: 'pendingId required' }, { status: 400 });
      await dismissPendingFaq(supabase, body.pendingId);
      return NextResponse.json({ success: true });
    }

    const saved = await saveVerifiedFaq(supabase, {
      id: body.id,
      pendingId: body.pendingId,
      question: body.question || '',
      answer: body.answer || '',
    });
    return NextResponse.json({ item: saved });
  } catch (err) {
    return fail(err);
  }
}

export async function DELETE(req: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller || !caller.isManagement) {
      return NextResponse.json({ error: 'Owners only' }, { status: 403 });
    }
    const id = new URL(req.url).searchParams.get('id');
    if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 });
    await deleteVerifiedFaq(supabase, id);
    return NextResponse.json({ success: true });
  } catch (err) {
    return fail(err);
  }
}
