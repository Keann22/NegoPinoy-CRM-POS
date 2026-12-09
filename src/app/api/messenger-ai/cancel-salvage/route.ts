import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { generateCancelSalvageReply } from '@/lib/services/chatbot/cancel-salvage-service';
import { reviewCopilotAction } from '@/lib/services/messenger-ai/messenger-copilot-service';
import { getTaskCaller } from '@/lib/services/staff-tasks/task-caller';

export const dynamic = 'force-dynamic';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export async function POST(req: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller || (!caller.isManagement && !caller.isSales)) {
      return NextResponse.json({ error: 'Sales or owners only' }, { status: 403 });
    }

    const body = (await req.json()) as { actionId?: string; mode?: 'generate' | 'waiting' | 'customer_stays' };
    if (!body.actionId || !body.mode) {
      return NextResponse.json({ error: 'actionId and mode are required.' }, { status: 400 });
    }

    const { data: card, error } = await supabase
      .from('messenger_ai_actions')
      .select('id, psid, customer_id, customer_name, chat_excerpt, draft_reply, proposed_payload')
      .eq('id', body.actionId)
      .maybeSingle();
    if (error) throw error;
    if (!card) return NextResponse.json({ error: 'Card not found' }, { status: 404 });

    if (body.mode === 'generate') {
      const payload = card.proposed_payload as { reason?: string } | null;
      const reply = await generateCancelSalvageReply(supabase, {
        psid: String(card.psid),
        customerId: card.customer_id ? String(card.customer_id) : null,
        customerName: card.customer_name ? String(card.customer_name) : null,
        cancelReason: String(payload?.reason || 'Customer asked to cancel'),
        chatExcerpt: String(card.chat_excerpt || ''),
      });
      await supabase.from('messenger_ai_actions').update({ draft_reply: reply }).eq('id', card.id);
      return NextResponse.json({ ok: true, draftReply: reply });
    }

    if (body.mode === 'waiting') {
      const waitUntil = new Date(Date.now() + 4 * 3_600_000).toISOString();
      await supabase
        .from('messenger_ai_actions')
        .update({ staff_note: `Waiting for customer reply until ${waitUntil}` })
        .eq('id', card.id);
      return NextResponse.json({ ok: true, waitUntil });
    }

    if (body.mode === 'customer_stays') {
      await reviewCopilotAction(supabase, {
        actionId: String(card.id),
        verdict: 'correct',
        checkOnly: true,
        staffNote: 'Customer stays (saved the sale)',
        caller: { id: caller.id, name: caller.name, isManagement: caller.isManagement, canCancel: caller.isManagement || caller.isSales },
      });
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: 'Invalid mode' }, { status: 400 });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
