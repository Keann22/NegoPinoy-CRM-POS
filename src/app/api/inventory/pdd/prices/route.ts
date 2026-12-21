import { NextResponse } from 'next/server';
import { extractPddErrorMessage } from '@/lib/pdd-error-utils';
import { getPddCaller, serviceSupabase } from '@/lib/services/pdd/pdd-auth';
import { searchReceivableProducts } from '@/lib/services/pdd/pdd-receiving-service';
import { setPddFxRate } from '@/lib/services/pdd/pdd-price-match-service';
import {
  applyPriceReview,
  dismissPriceReview,
  getPddPriceReviewOverview,
  linkUnmatchedPddProduct,
} from '@/lib/services/pdd/pdd-price-review-service';
import { encodeMissingPddOrder, linkMissingPddOrderToPo } from '@/lib/services/pdd/pdd-missing-order-service';
import { markMissingOrderAsSample, undoSampleOrder } from '@/lib/services/pdd/pdd-sample-service';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const caller = await getPddCaller();
    if (!caller?.isManagement) {
      return NextResponse.json({ error: 'Owners/Admin access only.' }, { status: 403 });
    }
    const sp = new URL(req.url).searchParams.get('searchProduct');
    if (sp !== null) {
      const products = await searchReceivableProducts(serviceSupabase, sp);
      return NextResponse.json({ products });
    }
    const overview = await getPddPriceReviewOverview(serviceSupabase);
    return NextResponse.json(overview);
  } catch (error: unknown) {
    const message = extractPddErrorMessage(error, 'Failed to load PDD price reviews');
    console.error('PDD prices GET failed:', error);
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
    const action = String(body?.action || '');

    if (action === 'set_fx_rate') {
      const fxRate = await setPddFxRate(serviceSupabase, Number(body?.fxRate), caller.editor.name);
      return NextResponse.json({ fxRate });
    }

    if (action === 'apply_price') {
      if (!body?.reviewId) return NextResponse.json({ error: 'Missing reviewId.' }, { status: 400 });
      await applyPriceReview(serviceSupabase, {
        reviewId: String(body.reviewId),
        customPhpPrice: body?.customPhpPrice !== undefined ? Number(body.customPhpPrice) : null,
        actorName: caller.editor.name,
      });
      return NextResponse.json({ success: true });
    }

    if (action === 'link_product') {
      if (!body?.reviewId || !body?.productId) {
        return NextResponse.json({ error: 'Missing reviewId or productId.' }, { status: 400 });
      }
      await linkUnmatchedPddProduct(serviceSupabase, {
        reviewId: String(body.reviewId),
        productId: String(body.productId),
        applyPrice: Boolean(body?.applyPrice),
        customPhpPrice: body?.customPhpPrice !== undefined ? Number(body.customPhpPrice) : null,
        poId: body?.poId ? String(body.poId) : null,
        actorName: caller.editor.name,
      });
      return NextResponse.json({ success: true });
    }

    if (action === 'encode_missing_order') {
      if (!body?.reviewId || !body?.productId) {
        return NextResponse.json({ error: 'Missing reviewId or productId.' }, { status: 400 });
      }
      const res = await encodeMissingPddOrder(serviceSupabase, {
        reviewId: String(body.reviewId),
        productId: String(body.productId),
        qty: Number(body?.qty ?? 1),
        unitCostPhp: Number(body?.unitCostPhp ?? 0),
        updateSupplierPrice: Boolean(body?.updateSupplierPrice),
        actorId: caller.editor.id,
        actorName: caller.editor.name,
      });
      return NextResponse.json(res);
    }

    if (action === 'link_missing_order') {
      if (!body?.reviewId || !body?.poId || !body?.productId) {
        return NextResponse.json({ error: 'Missing reviewId, poId or productId.' }, { status: 400 });
      }
      const res = await linkMissingPddOrderToPo(serviceSupabase, {
        reviewId: String(body.reviewId),
        poId: String(body.poId),
        productId: String(body.productId),
        actorName: caller.editor.name,
      });
      return NextResponse.json(res);
    }

    if (action === 'dismiss_review') {
      if (!body?.reviewId) return NextResponse.json({ error: 'Missing reviewId.' }, { status: 400 });
      await dismissPriceReview(serviceSupabase, {
        reviewId: String(body.reviewId),
        actorName: caller.editor.name,
      });
      return NextResponse.json({ success: true });
    }

    if (action === 'mark_sample') {
      if (!body?.reviewId) return NextResponse.json({ error: 'Missing reviewId.' }, { status: 400 });
      const res = await markMissingOrderAsSample(serviceSupabase, {
        reviewId: String(body.reviewId),
        actorName: caller.editor.name,
      });
      return NextResponse.json(res);
    }

    if (action === 'undo_sample') {
      if (!body?.reviewId) return NextResponse.json({ error: 'Missing reviewId.' }, { status: 400 });
      const res = await undoSampleOrder(serviceSupabase, {
        reviewId: String(body.reviewId),
      });
      return NextResponse.json(res);
    }

    return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
  } catch (error: unknown) {
    const message = extractPddErrorMessage(error, 'Action failed');
    console.error('PDD prices POST failed:', error);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
