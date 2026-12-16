import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { sendMessengerReply } from '@/lib/services/chatbot/messenger-send-service';
import { assertShopCustomerAccess, ShopOrderError } from '@/lib/services/shop/shop-order-access';
import { getTaskCaller } from '@/lib/services/staff-tasks/task-caller';
import { buildSignedShopUrl } from '@/lib/shop/shop-token';

export const dynamic = 'force-dynamic';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export async function POST(req: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller || (!caller.isManagement && !caller.isSales)) {
      return NextResponse.json({ error: 'Sales or owners only.' }, { status: 403 });
    }

    const body = (await req.json()) as {
      psid?: string | null;
      customerId?: string | null;
      customerName?: string | null;
      productId?: string | null;
      productName?: string | null;
      sendNow?: boolean;
      messagePrefix?: string | null;
    };

    const psid = body.psid?.trim() || null;
    if (psid || body.customerId) {
      await assertShopCustomerAccess(supabase, caller, {
        customerId: body.customerId,
        psid,
      });
    }
    const { data: settingsRow } = await supabase
      .from('chatbot_settings')
      .select('shop_base_url')
      .eq('id', 1)
      .maybeSingle();

    const url = buildSignedShopUrl({
      productId: body.productId || null,
      psid,
      customerId: body.customerId || null,
      agentId: caller.id,
      agentName: caller.name,
      source: 'sales',
      baseUrl: settingsRow?.shop_base_url ? String(settingsRow.shop_base_url) : null,
    });

    if (!body.sendNow || !psid) {
      return NextResponse.json({ url, sent: false });
    }

    const prefix =
      body.messagePrefix?.trim() ||
      (body.productName
        ? `Heto po ang product link para sa ${body.productName} — pwede po kayong pumili ng variant at mag-order direkta dito:`
        : 'Heto po ang aming product catalog link — pwede po kayong pumili at mag-order direkta dito:');
    const text = `${prefix}\n${url}`;

    const sendStartedMs = Date.now();
    const res = await sendMessengerReply(supabase, {
      psid,
      text,
      isAutomated: false,
    });

    if (res.ok) {
      const metadata: Record<string, unknown> = {
        sent_by_staff: caller.name,
        delivery: 'sent',
        delivery_channel: res.channel,
        ...(res.messageId ? { fb_mid: res.messageId } : {}),
      };
      const recentCut = new Date(sendStartedMs - 10_000).toISOString();
      const { data: recentEchoes } = await supabase
        .from('conversation_logs')
        .select('id, metadata')
        .eq('customer_psid', psid)
        .eq('sender_type', 'agent')
        .eq('message_text', text)
        .gte('created_at', recentCut)
        .limit(3);

      const echoRow = (recentEchoes ?? []).find((r) => {
        const m = (r.metadata as Record<string, unknown> | null) ?? null;
        return !m?.sent_by_bot && !m?.sent_by_staff;
      });
      if (echoRow) {
        await supabase
          .from('conversation_logs')
          .update({ metadata: { ...((echoRow.metadata as Record<string, unknown>) || {}), ...metadata } })
          .eq('id', echoRow.id);
      } else {
        await supabase.from('conversation_logs').insert({
          customer_psid: psid,
          customer_name: body.customerName || null,
          message_text: text,
          sender_type: 'agent',
          chatbot_processed_at: new Date().toISOString(),
          metadata,
        });
      }
    }

    return NextResponse.json({
      url,
      sent: res.ok,
      messageId: res.messageId,
      error: res.error,
    });
  } catch (err) {
    const status = err instanceof ShopOrderError ? err.status : 500;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to build shop link' },
      { status }
    );
  }
}
