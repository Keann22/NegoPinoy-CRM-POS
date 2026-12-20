import { NextResponse } from 'next/server';
import { extractPddErrorMessage } from '@/lib/pdd-error-utils';
import { getPddCaller, serviceSupabase } from '@/lib/services/pdd/pdd-auth';
import {
  addUnlinkedProductToPackage,
  attachPendingOrderAsSampleInBag,
  bindParcelToPackage,
  completePackageUnbox,
  findOpenPoMatchesForProduct,
  getUnboxOverview,
  logExtraUnlinkedParcel,
  lookupOrStartPackageUnbox,
  markSampleParcelChecked,
  receiveProductOntoOpenPo,
  receiveSplitBoxOntoBagItem,
  reconcileParcelItem,
  scanInnerParcelInPackage,
  searchBindablePos,
  searchReceivableProducts,
  transferPackage4aTo3c,
} from '@/lib/services/pdd/pdd-receiving-service';
import { scanOuterBagStickerAndLink } from '@/lib/services/pdd/pdd-bag-sticker-ocr-service';
import { listLikelyOrdersForBox, listPosMissingBoxNumber } from '@/lib/services/pdd/pdd-missing-box-service';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req: Request) {
  try {
    const caller = await getPddCaller();
    if (!caller?.isInventoryOrManagement) {
      return NextResponse.json({ error: 'Inventory or Management access required.' }, { status: 403 });
    }
    const params = new URL(req.url).searchParams;
    const matchPid = params.get('matchProductId');
    if (matchPid) {
      const excludeRaw = params.get('excludePoItemIds') || '';
      const excludeIds = excludeRaw.split(',').map((s) => s.trim()).filter(Boolean);
      const matches = await findOpenPoMatchesForProduct(
        serviceSupabase,
        matchPid,
        excludeIds,
        caller.isManagement
      );
      return NextResponse.json({ matches });
    }
    const likelyForBox = params.get('likelyForBox');
    if (likelyForBox !== null) {
      const likelyOrders = await listLikelyOrdersForBox(
        serviceSupabase,
        caller.isManagement,
        likelyForBox,
        params.get('packageId')
      );
      return NextResponse.json({ likelyOrders });
    }
    if (params.get('missingBoxPos')) {
      const missingBoxPos = await listPosMissingBoxNumber(serviceSupabase, caller.isManagement);
      return NextResponse.json({ missingBoxPos });
    }
    const sp = params.get('searchProduct');
    if (sp !== null) {
      const products = await searchReceivableProducts(serviceSupabase, sp);
      return NextResponse.json({ products });
    }
    const q = params.get('searchPo');
    if (q !== null) {
      const bindablePos = await searchBindablePos(serviceSupabase, q, caller.isManagement);
      return NextResponse.json({ bindablePos });
    }
    const overview = await getUnboxOverview(serviceSupabase, caller.isManagement);
    return NextResponse.json({ ...overview, isManagement: caller.isManagement });
  } catch (error: unknown) {
    const message = extractPddErrorMessage(error, 'Failed to load PDD unbox data');
    console.error('PDD unbox GET failed:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const caller = await getPddCaller();
    if (!caller?.isInventoryOrManagement) {
      return NextResponse.json({ error: 'Inventory or Management access required.' }, { status: 403 });
    }
    const body = await req.json();
    const action = String(body?.action || '');

    if (action === 'lookup_or_start') {
      const trackingNo = String(body?.trackingNo || '').trim();
      if (!trackingNo) return NextResponse.json({ error: 'Tracking number is required.' }, { status: 400 });
      const manifest = await lookupOrStartPackageUnbox(
        serviceSupabase,
        { trackingNo, warehouseId: body?.warehouseId || null },
        caller.editor
      );
      return NextResponse.json({ manifest });
    }

    if (action === 'bind_parcel') {
      if (!body?.packageId) return NextResponse.json({ error: 'Missing packageId.' }, { status: 400 });
      const res = await bindParcelToPackage(
        serviceSupabase,
        {
          packageId: String(body.packageId),
          trackingOrOrder: body?.trackingOrOrder || null,
          poId: body?.poId || null,
          labelPhotoPath: body?.labelPhotoPath || null,
        },
        caller.editor
      );
      return NextResponse.json({ result: res });
    }

    if (action === 'reconcile_item') {
      if (!body?.parcelItemId) return NextResponse.json({ error: 'Missing parcelItemId.' }, { status: 400 });
      const res = await reconcileParcelItem(
        serviceSupabase,
        {
          parcelItemId: String(body.parcelItemId),
          receivedQty: Number(body.receivedQty ?? 0),
          damagedQty: Number(body.damagedQty ?? 0),
          wrongItemQty: Number(body.wrongItemQty ?? 0),
          isSplitWaiting: Boolean(body.isSplitWaiting),
          photoPaths: Array.isArray(body.photoPaths) ? body.photoPaths : null,
          notes: body?.notes ?? null,
          warehouseId: body?.warehouseId || null,
          variantCounts: Array.isArray(body.variantCounts) ? body.variantCounts : undefined,
        },
        caller.editor
      );
      return NextResponse.json({ result: res });
    }

    if (action === 'complete_package') {
      if (!body?.packageId) return NextResponse.json({ error: 'Missing packageId.' }, { status: 400 });
      const res = await completePackageUnbox(
        serviceSupabase,
        { packageId: String(body.packageId), notes: body?.notes ?? null },
        caller.editor
      );
      return NextResponse.json({ result: res });
    }

    if (action === 'transfer_to_3c') {
      if (!body?.packageId) return NextResponse.json({ error: 'Missing packageId.' }, { status: 400 });
      const res = await transferPackage4aTo3c(serviceSupabase, String(body.packageId), caller.editor);
      return NextResponse.json({ result: res });
    }

    if (action === 'update_outer_photo') {
      if (!body?.packageId || !body?.outerPhotoPath) {
        return NextResponse.json({ error: 'Missing packageId or outerPhotoPath.' }, { status: 400 });
      }
      const { error } = await serviceSupabase
        .from('inbound_packages')
        .update({ outer_photo_path: String(body.outerPhotoPath), updated_at: new Date().toISOString() })
        .eq('id', String(body.packageId));
      if (error) throw error;
      return NextResponse.json({ success: true });
    }

    if (action === 'scan_outer_sticker') {
      if (!body?.packageId || !body?.imageBase64) {
        return NextResponse.json({ error: 'Missing packageId or imageBase64.' }, { status: 400 });
      }
      const res = await scanOuterBagStickerAndLink(
        serviceSupabase,
        {
          packageId: String(body.packageId),
          imageBase64: String(body.imageBase64),
        },
        caller.editor
      );
      return NextResponse.json({ result: res });
    }

    if (action === 'scan_inner_parcel') {
      if (!body?.packageId || !body?.chinaTrackingNo) {
        return NextResponse.json({ error: 'Missing packageId or chinaTrackingNo.' }, { status: 400 });
      }
      const res = await scanInnerParcelInPackage(
        serviceSupabase,
        {
          packageId: String(body.packageId),
          chinaTrackingNo: String(body.chinaTrackingNo),
        },
        caller.editor
      );
      return NextResponse.json({ result: res });
    }

    if (action === 'log_extra_parcel') {
      if (!body?.packageId || !body?.chinaTrackingNo) {
        return NextResponse.json({ error: 'Missing packageId or chinaTrackingNo.' }, { status: 400 });
      }
      const res = await logExtraUnlinkedParcel(
        serviceSupabase,
        {
          packageId: String(body.packageId),
          chinaTrackingNo: String(body.chinaTrackingNo),
          labelPhotoPath: body?.labelPhotoPath || null,
          notes: body?.notes || null,
        },
        caller.editor
      );
      return NextResponse.json({ result: res });
    }

    if (action === 'add_unlinked_product') {
      if (!body?.packageId || !body?.productId || !(Number(body?.qty) > 0)) {
        return NextResponse.json({ error: 'Missing packageId, productId, or positive qty.' }, { status: 400 });
      }
      const res = await addUnlinkedProductToPackage(
        serviceSupabase,
        {
          packageId: String(body.packageId),
          chinaTrackingNo: body?.chinaTrackingNo || null,
          productId: String(body.productId),
          qty: Number(body.qty),
          warehouseId: body?.warehouseId || null,
          labelPhotoPath: body?.labelPhotoPath || null,
          notes: body?.notes || null,
        },
        caller.editor
      );
      return NextResponse.json({ result: res });
    }

    if (action === 'receive_split_bag_item') {
      if (!body?.parcelItemId || !(Number(body?.qty) > 0)) {
        return NextResponse.json({ error: 'Missing parcelItemId or positive qty.' }, { status: 400 });
      }
      const res = await receiveSplitBoxOntoBagItem(
        serviceSupabase,
        {
          parcelItemId: String(body.parcelItemId),
          chinaTrackingNo: body?.chinaTrackingNo || null,
          qty: Number(body.qty),
          warehouseId: body?.warehouseId || null,
          labelPhotoPath: body?.labelPhotoPath || null,
          notes: body?.notes || null,
        },
        caller.editor
      );
      return NextResponse.json({ result: res });
    }

    if (action === 'receive_onto_open_po') {
      if (!body?.packageId || !body?.poItemId || !(Number(body?.qty) > 0)) {
        return NextResponse.json({ error: 'Missing packageId, poItemId, or positive qty.' }, { status: 400 });
      }
      const res = await receiveProductOntoOpenPo(
        serviceSupabase,
        {
          packageId: String(body.packageId),
          poItemId: String(body.poItemId),
          chinaTrackingNo: body?.chinaTrackingNo || null,
          qty: Number(body.qty),
          warehouseId: body?.warehouseId || null,
          labelPhotoPath: body?.labelPhotoPath || null,
          notes: body?.notes || null,
        },
        caller.editor
      );
      return NextResponse.json({ result: res });
    }

    if (action === 'attach_sample_in_bag') {
      if (!body?.packageId || !body?.reviewId) {
        return NextResponse.json({ error: 'Missing packageId or reviewId.' }, { status: 400 });
      }
      const res = await attachPendingOrderAsSampleInBag(
        serviceSupabase,
        {
          packageId: String(body.packageId),
          reviewId: String(body.reviewId),
          chinaTrackingNo: body?.chinaTrackingNo || null,
        },
        caller.editor
      );
      return NextResponse.json({ result: res });
    }

    if (action === 'mark_sample_checked') {
      if (!body?.parcelId) {
        return NextResponse.json({ error: 'Missing parcelId.' }, { status: 400 });
      }
      const res = await markSampleParcelChecked(serviceSupabase, { parcelId: String(body.parcelId) });
      return NextResponse.json({ result: res });
    }

    return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
  } catch (error: unknown) {
    const message = extractPddErrorMessage(error, 'Action failed');
    console.error('PDD unbox POST failed:', error);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
