import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getTaskCaller } from '@/lib/services/staff-tasks/task-caller';
import { formatManualResumeReason } from '@/lib/services/chatbot/meta-thread-state';

export const dynamic = 'force-dynamic';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export async function POST(req: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });

    const body = (await req.json()) as { psid?: string; botPaused?: boolean; resetMemory?: boolean };
    const psid = body.psid?.trim();
    if (!psid) return NextResponse.json({ error: 'psid is required' }, { status: 400 });

    const nowIso = new Date().toISOString();
    const patch: Record<string, unknown> = {
      psid,
      updated_at: nowIso,
    };

    if (typeof body.botPaused === 'boolean') {
      patch.bot_paused = body.botPaused;
      patch.paused_until = null;
      patch.paused_reason = body.botPaused
        ? `Manually paused by ${caller.name}`
        : formatManualResumeReason(nowIso, caller.name);
    }

    if (body.resetMemory) {
      patch.buyer_needs_json = {};
      patch.order_draft_json = null;
      patch.pending_handoff_json = null;
    }

    const { error } = await supabase.from('chatbot_sessions').upsert(patch);
    if (error) throw error;

    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
