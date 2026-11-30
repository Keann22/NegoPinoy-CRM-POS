import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import type { ChatbotSettings, ChatbotTopic } from '@/types';
import {
  loadChatbotSettingsAndRules,
  updateChatbotSettings,
  updateChatbotTopicRule,
} from '@/lib/services/chatbot/chatbot-settings-service';
import { getTaskCaller } from '@/lib/services/staff-tasks/task-caller';

export const dynamic = 'force-dynamic';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export async function GET() {
  try {
    const caller = await getTaskCaller();
    if (!caller || !caller.isManagement) {
      return NextResponse.json({ error: 'Owners only' }, { status: 403 });
    }
    return NextResponse.json(await loadChatbotSettingsAndRules(supabase));
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller || !caller.isManagement) {
      return NextResponse.json({ error: 'Owners only' }, { status: 403 });
    }

    const body = (await req.json()) as {
      settingsPatch?: Partial<ChatbotSettings>;
      rulePatch?: {
        topic: ChatbotTopic;
        enabled?: boolean;
        mode?: 'draft_only' | 'auto_send';
        minConfidence?: number;
      };
    };

    let settings: ChatbotSettings | undefined;
    if (body.settingsPatch) {
      settings = await updateChatbotSettings(supabase, body.settingsPatch, caller.name);
    }

    let rule;
    if (body.rulePatch?.topic) {
      rule = await updateChatbotTopicRule(supabase, body.rulePatch.topic, body.rulePatch, caller.name);
    }

    return NextResponse.json({ settings, rule });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller || !caller.isManagement) {
      return NextResponse.json({ error: 'Owners only' }, { status: 403 });
    }

    const body = (await req.json()) as { action?: 'test_meta_send'; psid?: string; text?: string };
    if (body.action !== 'test_meta_send' || !body.psid?.trim()) {
      return NextResponse.json({ error: 'Specify action=test_meta_send and a test PSID.' }, { status: 400 });
    }

    const testText =
      body.text?.trim() ||
      '[NegoPinoy Test] Meta Send permission check — if you received this, 1-switch Auto-Send is ready.';
    const { data, error } = await supabase.functions.invoke('facebook-webhook', {
      body: { action: 'send_reply', psid: body.psid.trim(), text: testText },
    });

    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 400 });
    }
    return NextResponse.json({ success: true, data });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
