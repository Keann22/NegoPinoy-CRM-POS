import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { sendFollowupViaPancake } from '@/lib/services/chatbot/chat-followup-sender';
import {
  answerFollowup,
  getFollowupPerformanceSummary,
  listDueFollowups,
  type FollowupCaller,
} from '@/lib/services/chatbot/chat-followup-service';
import { loadChatbotSettingsAndRules } from '@/lib/services/chatbot/chatbot-settings-service';
import { getTaskCaller } from '@/lib/services/staff-tasks/task-caller';
import type { ChatFollowupAnswer } from '@/types/chat-followups.types';

export const dynamic = 'force-dynamic';

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const ANSWERS: ChatFollowupAnswer[] = ['sent', 'not_needed', 'ordered'];

async function authorizeFollowupAction(
  followupId: string,
  caller: FollowupCaller
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const { data: row, error } = await supabase
    .from('chat_followups')
    .select('id, assigned_user_ids')
    .eq('id', followupId)
    .maybeSingle();
  if (error) throw error;
  if (!row) {
    return { ok: false, status: 404, error: 'Follow-up not found.' };
  }
  const ids = (row.assigned_user_ids as string[] | null) ?? [];
  const canAct = caller.isManagement || ids.includes(caller.id) || (ids.length === 0 && caller.isSales);
  if (!canAct) {
    return { ok: false, status: 403, error: 'You are not assigned to this follow-up.' };
  }
  return { ok: true };
}

async function getFollowupCaller(): Promise<FollowupCaller | null> {
  const raw = await getTaskCaller();
  if (!raw) return null;
  return {
    id: raw.id,
    name: raw.name,
    isSales: Boolean(raw.isSales),
    isManagement: Boolean(raw.isManagement),
  };
}

// GET -> follow-ups due for this person (+ defaultIncludePhoto), or ?stats=1 for management attribution summary
export async function GET(req: Request) {
  try {
    const caller = await getFollowupCaller();
    if (!caller) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });
    const params = new URL(req.url).searchParams;
    if (params.get('stats') === '1') {
      if (!caller.isManagement) return NextResponse.json({ error: 'Owners only' }, { status: 403 });
      const days = Math.min(90, Math.max(7, Number(params.get('days')) || 30));
      return NextResponse.json({ summary: await getFollowupPerformanceSummary(supabase, days) });
    }
    const settingsRes = await loadChatbotSettingsAndRules(supabase);
    const autoSendActive = Boolean(
      settingsRes.settings.autoSendEnabled && settingsRes.settings.followupAutoSendEnabled
    );
    const followups = await listDueFollowups(supabase, caller, { autoSendActive });
    return NextResponse.json({
      followups,
      defaultIncludePhoto: settingsRes.settings.followupIncludeProductPhoto,
      autoSendActive,
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

// POST { action: 'send_pancake', id, draft?, includePhoto? } OR { id, answer }
export async function POST(req: Request) {
  try {
    const caller = await getFollowupCaller();
    if (!caller) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });
    const body = (await req.json().catch(() => ({}))) as {
      action?: string;
      id?: string;
      draft?: string;
      includePhoto?: boolean;
      answer?: ChatFollowupAnswer;
    };

    if (typeof body.id !== 'string' || !body.id.trim()) {
      return NextResponse.json({ error: 'Follow-up ID is required' }, { status: 400 });
    }

    const authz = await authorizeFollowupAction(body.id, caller);
    if (!authz.ok) {
      return NextResponse.json({ error: authz.error }, { status: authz.status });
    }

    if (body.action === 'send_pancake') {
      const { settings } = await loadChatbotSettingsAndRules(supabase);
      const includePhoto = typeof body.includePhoto === 'boolean' ? body.includePhoto : settings.followupIncludeProductPhoto;
      const sendRes = await sendFollowupViaPancake(supabase, {
        followupId: body.id,
        draftOverride: typeof body.draft === 'string' ? body.draft : undefined,
        actorId: caller.id,
        actorName: caller.name,
        isAuto: false,
        includePhoto,
      });
      if (!sendRes.ok) {
        return NextResponse.json({ error: sendRes.error || 'Could not send follow-up.' }, { status: 400 });
      }
      return NextResponse.json({
        ok: true,
        photoSent: sendRes.photoSent,
        channel: sendRes.channel,
        messageId: sendRes.messageId,
      });
    }

    if (!body.answer || !ANSWERS.includes(body.answer)) {
      return NextResponse.json({ error: 'Pick Sent, Not needed or Customer ordered' }, { status: 400 });
    }
    await answerFollowup(supabase, caller, body.id, body.answer);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
