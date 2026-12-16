import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import type { ChatbotSettings, ChatbotTopic } from '@/types';
import {
  loadChatbotSettingsAndRules,
  updateChatbotSettings,
  updateChatbotTopicRule,
} from '@/lib/services/chatbot/chatbot-settings-service';
import { dispatchEscalationHandoff } from '@/lib/services/chatbot/chatbot-escalation-handoff';
import { getMessengerDeliveryStatus, sendMessengerReply } from '@/lib/services/chatbot/messenger-send-service';
import { getTaskCaller } from '@/lib/services/staff-tasks/task-caller';
import { people } from '@/lib/services/staff-tasks/task-people';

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
    const data = await loadChatbotSettingsAndRules(supabase);
    return NextResponse.json({ ...data, deliveryStatus: getMessengerDeliveryStatus() });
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

    const body = (await req.json()) as {
      action?: 'test_send' | 'test_meta_send' | 'test_escalation_handoff';
      psid?: string;
      text?: string;
    };
    if (body.action === 'test_escalation_handoff') {
      if (!body.psid?.trim()) {
        return NextResponse.json({ error: 'Specify a test PSID.' }, { status: 400 });
      }
      const [{ settings }, staffPeople] = await Promise.all([
        loadChatbotSettingsAndRules(supabase),
        people(supabase).catch(() => []),
      ]);
      // The test card goes only to the owner who ran it, and leaves no handover-watch row behind.
      const me = staffPeople.find((p) => p.ids.includes(caller.id));
      const handoffMeta = await dispatchEscalationHandoff(supabase, {
        settings,
        psid: body.psid.trim(),
        customerId: null,
        customerName: 'Owner Test',
        replyId: null,
        topic: 'product_inquiry',
        confidence: 0.4,
        escalationReason: 'Owner test escalation handoff',
        draftReply: '',
        photoGuarded: false,
        chatExcerpt: '[Test] Escalation handoff check',
        attachmentUrl: null,
        sourceLogIds: [],
        lastCustomerMsgAt: new Date().toISOString(),
        copilotAlreadyStaged: false,
        bypassAutoSendGate: true,
        skipPause: true,
        skipHandoverWatch: true,
        assigneeOverride: { ids: me?.ids?.length ? me.ids : [caller.id], name: me?.name || caller.name },
      });
      if (settings.escalationHandoffSendEnabled && !handoffMeta.holdingReplySent) {
        return NextResponse.json(
          { success: false, error: handoffMeta.error || 'Holding reply failed to send', handoffMeta },
          { status: 400 }
        );
      }
      return NextResponse.json({ success: true, handoffMeta });
    }
    if ((body.action !== 'test_send' && body.action !== 'test_meta_send') || !body.psid?.trim()) {
      return NextResponse.json({ error: 'Specify action=test_send and a test PSID.' }, { status: 400 });
    }

    const testText =
      body.text?.trim() ||
      '[NegoPinoy Test] Messenger delivery check — if you received this, Test Send works.';
    const res = await sendMessengerReply(supabase, {
      psid: body.psid.trim(),
      text: testText,
      isAutomated: false,
    });

    if (!res.ok) {
      return NextResponse.json(
        { success: false, channel: res.channel, error: res.error || 'Messenger send failed' },
        { status: 400 }
      );
    }
    return NextResponse.json({ success: true, channel: res.channel, messageId: res.messageId });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
