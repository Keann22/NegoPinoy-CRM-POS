import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { runThrottledChatbotScan } from '@/lib/services/chatbot/chatbot-auto-scan';
import { runThrottledFollowupScan } from '@/lib/services/chatbot/chat-followup-service';
import { runThrottledHandoverWatchScan } from '@/lib/services/chatbot/handover-watch-service';
import { getTaskCaller } from '@/lib/services/staff-tasks/task-caller';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

/**
 * Called every few minutes by open dashboards; the chatbot shadow scan runs at most once per
 * 2 minutes overall, the sales follow-up scan (24-hour window) at most once per 5 minutes.
 */
export async function POST() {
  try {
    const caller = await getTaskCaller();
    if (!caller) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });
    const [chatbot, followups, handoverWatch] = await Promise.all([
      runThrottledChatbotScan(supabase),
      runThrottledFollowupScan(supabase).catch((e) => ({ ran: false as const, error: e instanceof Error ? e.message : String(e) })),
      runThrottledHandoverWatchScan(supabase).catch((e) => ({ ran: false as const, error: e instanceof Error ? e.message : String(e) })),
    ]);
    return NextResponse.json({ ...chatbot, followups, handoverWatch });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
