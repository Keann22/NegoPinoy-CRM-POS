import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { runThrottledChatbotScan } from '@/lib/services/chatbot/chatbot-auto-scan';
import { getTaskCaller } from '@/lib/services/staff-tasks/task-caller';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

/** Called every few minutes by open dashboards; scans at most once per 2 minutes overall. */
export async function POST() {
  try {
    const caller = await getTaskCaller();
    if (!caller) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });
    return NextResponse.json(await runThrottledChatbotScan(supabase));
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
