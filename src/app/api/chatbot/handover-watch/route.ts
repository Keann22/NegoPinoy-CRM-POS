import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { listDueHandoverWatchAlerts } from '@/lib/services/chatbot/handover-watch-service';
import { getTaskCaller } from '@/lib/services/staff-tasks/task-caller';

export const dynamic = 'force-dynamic';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export async function GET(req: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });
    if (!caller.isManagement && !caller.isSales) return NextResponse.json({ popupsEnabled: false, alerts: [] });

    const dryRunPreview = new URL(req.url).searchParams.get('preview') === '1';
    return NextResponse.json(await listDueHandoverWatchAlerts(supabase, caller, { dryRunPreview }));
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });

    const body = (await req.json()) as { action?: 'dismiss' | 'toggle_popups'; id?: string; enabled?: boolean };
    if (body.action === 'toggle_popups') {
      if (!caller.isManagement) return NextResponse.json({ error: 'Owners only' }, { status: 403 });
      const { error } = await supabase
        .from('chatbot_settings')
        .update({ handover_watch_popups_enabled: Boolean(body.enabled) })
        .eq('id', 1);
      if (error) throw error;
      return NextResponse.json({ ok: true });
    }

    if (body.action === 'dismiss' && body.id) {
      if (!caller.isManagement) return NextResponse.json({ error: 'Owners only' }, { status: 403 });
      const { data: row, error: rowErr } = await supabase
        .from('chat_handover_watch')
        .select('psid')
        .eq('id', body.id)
        .maybeSingle();
      if (rowErr) throw rowErr;
      // Dismiss every open row of the chat (Meta handover + chatbot escalation), or the other one
      // would pop up right after.
      const nowIso = new Date().toISOString();
      const { error } = row?.psid
        ? await supabase
            .from('chat_handover_watch')
            .update({ status: 'dismissed', updated_at: nowIso })
            .eq('psid', String(row.psid))
            .in('status', ['watching', 'replied_no_order'])
        : await supabase
            .from('chat_handover_watch')
            .update({ status: 'dismissed', updated_at: nowIso })
            .eq('id', body.id);
      if (error) throw error;
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
