import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { sendMessengerReply } from '@/lib/services/chatbot/messenger-send-service';
import { getTaskCaller } from '@/lib/services/staff-tasks/task-caller';

export const dynamic = 'force-dynamic';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

const LOG_SELECT = '*, customers(id, full_name, suki_tier, mobile_number, address_line, city)';

/** Staff Live Chat send endpoint — routes via Pancake when configured, Meta otherwise. */
export async function POST(req: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller) {
      return NextResponse.json({ error: 'Not allowed' }, { status: 403 });
    }

    const body = (await req.json()) as {
      psid?: string;
      text?: string;
      customerName?: string | null;
      chatbotReplyId?: string | null;
    };
    const psid = String(body.psid || '').trim();
    const text = String(body.text || '').trim();
    if (!psid || !text) {
      return NextResponse.json({ error: 'psid and text are required.' }, { status: 400 });
    }

    const sendStartedMs = Date.now();
    const sendRes = await sendMessengerReply(supabase, {
      psid,
      text,
      isAutomated: false,
    });

    const metadata: Record<string, unknown> = {
      sent_by_staff: caller.name,
      delivery: sendRes.ok ? 'sent' : 'failed',
      delivery_channel: sendRes.channel,
      ...(sendRes.messageId ? { fb_mid: sendRes.messageId } : {}),
      ...(sendRes.ok ? {} : { delivery_error: sendRes.error || 'Delivery failed' }),
    };

    let logRow: Record<string, unknown> | null = null;
    let insErr: { code?: string; message: string } | null = null;

    if (sendRes.ok) {
      const recentCut = new Date(sendStartedMs - 10_000).toISOString();
      const { data: recentEchoes } = await supabase
        .from('conversation_logs')
        .select('id, metadata')
        .eq('customer_psid', psid)
        .eq('sender_type', 'agent')
        .eq('message_text', text)
        .gte('created_at', recentCut)
        .order('created_at', { ascending: false })
        .limit(5);

      const echoRow = (recentEchoes || []).find((row) => {
        const meta = (row.metadata as Record<string, unknown> | null) ?? null;
        return !meta?.sent_by_bot && !meta?.sent_by_staff && meta?.delivery !== 'failed';
      });
      if (echoRow) {
        const echoMeta = (echoRow.metadata as Record<string, unknown> | null) ?? null;
        const mergedMid = echoMeta?.fb_mid ?? sendRes.messageId;
        ({ data: logRow, error: insErr } = await supabase
          .from('conversation_logs')
          .update({
            metadata: {
              ...echoMeta,
              ...metadata,
              ...(mergedMid ? { fb_mid: mergedMid } : {}),
            },
          })
          .eq('id', echoRow.id)
          .select(LOG_SELECT)
          .single());
      }
    }

    if (!logRow && !insErr) {
      ({ data: logRow, error: insErr } = await supabase
        .from('conversation_logs')
        .insert({
          customer_psid: psid,
          customer_name: body.customerName || null,
          message_text: text,
          sender_type: 'agent',
          metadata,
        })
        .select(LOG_SELECT)
        .single());

      if (insErr?.code === '23505' && sendRes.messageId) {
        // Webhook echo beat us to inserting the same fb_mid; merge staff delivery metadata onto it.
        const { data: existingRow } = await supabase
          .from('conversation_logs')
          .select('id, metadata')
          .eq('customer_psid', psid)
          .eq('metadata->>fb_mid', sendRes.messageId)
          .maybeSingle();
        const existingMeta = (existingRow?.metadata as Record<string, unknown> | null) ?? null;
        const mergeQuery = supabase
          .from('conversation_logs')
          .update({ metadata: { ...existingMeta, ...metadata } });
        ({ data: logRow, error: insErr } = await (existingRow?.id
          ? mergeQuery.eq('id', existingRow.id)
          : mergeQuery.eq('customer_psid', psid).eq('metadata->>fb_mid', sendRes.messageId))
          .select(LOG_SELECT)
          .single());
      }
    }

    if (sendRes.ok && body.chatbotReplyId) {
      await supabase
        .from('chatbot_replies')
        .update({
          status: 'sent_manual',
          ...(sendRes.messageId ? { fb_mid: sendRes.messageId } : {}),
        })
        .eq('id', body.chatbotReplyId);
    }

    if (insErr) {
      if (sendRes.ok) {
        console.error('[ChatSend] Delivered to Messenger but DB log failed:', insErr.message);
        return NextResponse.json({
          ok: true,
          channel: sendRes.channel,
          messageId: sendRes.messageId,
          error: null,
          logWarning: insErr.message,
          logRow: null,
        });
      }
      throw insErr;
    }

    return NextResponse.json({
      ok: sendRes.ok,
      channel: sendRes.channel,
      messageId: sendRes.messageId,
      error: sendRes.error ?? null,
      logRow: logRow ?? null,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
