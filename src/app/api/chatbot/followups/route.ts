import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { createClient as createSessionClient } from '@/lib/supabase/server';
import { isStaffUser, staffRolesOf } from '@/lib/auth/staff-roles';
import { answerFollowup, listDueFollowups, type FollowupCaller } from '@/lib/services/chatbot/chat-followup-service';
import type { ChatFollowupAnswer } from '@/types/chat-followups.types';

export const dynamic = 'force-dynamic';

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const ANSWERS: ChatFollowupAnswer[] = ['sent', 'not_needed', 'ordered'];

async function getCaller(): Promise<FollowupCaller | null> {
  const session = await createSessionClient();
  const { data: { user } } = await session.auth.getUser();
  if (!user || !isStaffUser(user)) return null;
  const meta: Record<string, unknown> = user.user_metadata || {};
  return {
    id: user.id,
    name: `${meta.first_name || ''} ${meta.last_name || ''}`.trim() || user.email || 'Staff',
    isSales: staffRolesOf(user).includes('sales'),
  };
}

// GET -> follow-ups due for this person (24-hour window pop-up)
export async function GET() {
  try {
    const caller = await getCaller();
    if (!caller) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });
    return NextResponse.json({ followups: await listDueFollowups(supabase, caller) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

// POST { id, answer: 'sent' | 'not_needed' | 'ordered' }
export async function POST(req: Request) {
  try {
    const caller = await getCaller();
    if (!caller) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });
    const body = await req.json().catch(() => ({}));
    if (typeof body.id !== 'string' || !ANSWERS.includes(body.answer)) {
      return NextResponse.json({ error: 'Pick Sent, Not needed or Customer ordered' }, { status: 400 });
    }
    await answerFollowup(supabase, caller, body.id, body.answer);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
