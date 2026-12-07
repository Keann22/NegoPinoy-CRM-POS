import { NextResponse } from 'next/server';
import { getPddCaller, serviceSupabase } from '@/lib/services/pdd/pdd-auth';
import { syncCapturedPddOrders } from '@/lib/services/pdd/pdd-extension-sync-service';
import { getPddFxRate } from '@/lib/services/pdd/pdd-price-match-service';
import type { CapturedConsolidatedBag, CapturedPddOrder } from '@/types';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET() {
  try {
    const caller = await getPddCaller();
    if (!caller?.isManagement) {
      return NextResponse.json({ error: 'Owners/Admin access only.' }, { status: 403 });
    }
    const fxRate = await getPddFxRate(serviceSupabase);
    return NextResponse.json({
      ok: true,
      user: caller.editor.name,
      isManagement: caller.isManagement,
      fxRate,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Auth check failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const caller = await getPddCaller();
    if (!caller?.isManagement) {
      return NextResponse.json({ error: 'Owners/Admin access only.' }, { status: 403 });
    }

    const body = await req.json();
    const rawOrders = Array.isArray(body?.orders) ? body.orders : [];
    const rawBags = Array.isArray(body?.bags) ? body.bags : [];
    if (rawOrders.length === 0 && rawBags.length === 0) {
      return NextResponse.json({ error: 'No captured orders or bags provided.' }, { status: 400 });
    }
    if (rawOrders.length > 200) {
      return NextResponse.json({ error: 'Max 200 orders per sync batch.' }, { status: 400 });
    }
    if (rawBags.length > 100) {
      return NextResponse.json({ error: 'Max 100 bags per sync batch.' }, { status: 400 });
    }

    const orders: CapturedPddOrder[] = rawOrders.map((o: any) => ({
      platform: o?.platform === 'Shopee' ? 'Shopee' : 'Pinduoduo',
      platformOrderNo: String(o?.platformOrderNo || '').trim(),
      chinaTrackingNos: Array.isArray(o?.chinaTrackingNos) ? o.chinaTrackingNos.map(String) : [],
      phTrackingNos: Array.isArray(o?.phTrackingNos) ? o.phTrackingNos.map(String) : [],
      courier: o?.courier ? String(o.courier) : null,
      statusText: o?.statusText ? String(o.statusText) : null,
      itemTitle: o?.itemTitle ? String(o.itemTitle) : null,
      isDelivered: Boolean(o?.isDelivered),
      deliveredAt: o?.deliveredAt ? String(o.deliveredAt) : null,
      orderPlacedAt: o?.orderPlacedAt ? String(o.orderPlacedAt) : null,
      latestEvent: o?.latestEvent ? String(o.latestEvent) : null,
      goodsId: o?.goodsId ? String(o.goodsId) : null,
      skuId: o?.skuId ? String(o.skuId) : null,
      spec: o?.spec ? String(o.spec) : null,
      thumbUrl: o?.thumbUrl ? String(o.thumbUrl) : null,
      qty: o?.qty !== undefined && o?.qty !== null ? Number(o.qty) : null,
      unitPriceCny: o?.unitPriceCny !== undefined && o?.unitPriceCny !== null ? Number(o.unitPriceCny) : null,
      totalAmountCny: o?.totalAmountCny !== undefined && o?.totalAmountCny !== null ? Number(o.totalAmountCny) : null,
      unitPricePhp: o?.unitPricePhp !== undefined && o?.unitPricePhp !== null ? Number(o.unitPricePhp) : null,
      totalAmountPhp: o?.totalAmountPhp !== undefined && o?.totalAmountPhp !== null ? Number(o.totalAmountPhp) : null,
      traceEvents: Array.isArray(o?.traceEvents) ? o.traceEvents.map(String) : [],
      isCancelledOrRefunded: Boolean(o?.isCancelledOrRefunded),
    }));

    const bags: CapturedConsolidatedBag[] = rawBags.map((b: any) => ({
      phTrackingNos: Array.isArray(b?.phTrackingNos) ? b.phTrackingNos.map(String) : [],
      chinaTrackingNos: Array.isArray(b?.chinaTrackingNos) ? b.chinaTrackingNos.map(String) : [],
      platformOrderNos: Array.isArray(b?.platformOrderNos) ? b.platformOrderNos.map(String) : [],
      courier: b?.courier ? String(b.courier) : null,
      statusText: b?.statusText ? String(b.statusText) : null,
      latestEvent: b?.latestEvent ? String(b.latestEvent) : null,
      traceEvents: Array.isArray(b?.traceEvents) ? b.traceEvents.map(String) : [],
      isDelivered: Boolean(b?.isDelivered),
      deliveredAt: b?.deliveredAt ? String(b.deliveredAt) : null,
    }));

    // Save the extension's rate only when the owner just typed it in the popup.
    // Otherwise every passive sync would put back the extension's old copy over
    // a rate changed on the PDD Prices page (older extension builds always send it).
    const fxRate =
      body?.fxRateEdited === true && body?.fxRate !== undefined && body?.fxRate !== null
        ? Number(body.fxRate)
        : null;
    const result = await syncCapturedPddOrders(serviceSupabase, orders, caller.editor.name, fxRate, bags);
    return NextResponse.json(result);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Extension sync failed';
    console.error('PDD extension-sync POST failed:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
