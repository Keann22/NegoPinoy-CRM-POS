import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import {
  getPublicShopOrderStatus,
  resolveShopSession,
  ShopOrderError,
  submitMessengerShopOrder,
  type SubmitShopOrderInput,
} from '@/lib/services/shop/shop-order-service';

export const dynamic = 'force-dynamic';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const code = url.searchParams.get('code');
    const token = url.searchParams.get('t');
    const receiptToken = url.searchParams.get('r');
    if (code) {
      const order = await getPublicShopOrderStatus(supabase, code, token, receiptToken);
      if (!order) {
        return NextResponse.json({ error: 'Order not found' }, { status: 404 });
      }
      return NextResponse.json({ order });
    }
    const session = await resolveShopSession(supabase, token);
    return NextResponse.json({ session });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to fetch status' },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as SubmitShopOrderInput;
    const result = await submitMessengerShopOrder(supabase, body);
    return NextResponse.json({
      orderCode: result.order.orderCode,
      receiptToken: result.receiptToken,
      status: result.order.status,
      messengerConfirmStatus: result.order.messengerConfirmStatus,
      messengerFallbackUrl: result.messengerFallbackUrl,
      estimatedTotal: result.order.estimatedTotal,
    });
  } catch (err) {
    const status = err instanceof ShopOrderError ? err.status : 500;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to submit order' },
      { status }
    );
  }
}
