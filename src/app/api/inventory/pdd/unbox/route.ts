import { NextResponse } from 'next/server';
import { getPddCaller, serviceSupabase } from '@/lib/services/pdd/pdd-auth';
import {
  bindParcelToPackage,
  completePackageUnbox,
  getUnboxOverview,
  logExtraUnlinkedParcel,
  lookupOrStartPackageUnbox,
  reconcileParcelItem,
  scanInnerParcelInPackage,
  searchBindablePos,
  transferPackage4aTo3c,
} from '@/lib/services/pdd/pdd-receiving-service';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const caller = await getPddCaller();
    if (!caller?.isInventoryOrManagement) {
      return NextResponse.json({ error: 'Inventory or Management access required.' }, { status: 403 });
    }
    const q = new URL(req.url).searchParams.get('searchPo');
    if (q !== null) {
      const bindablePos = await searchBindablePos(serviceSupabase, q, caller.isManagement);
      return NextResponse.json({ bindablePos });
    }
    const overview = await getUnboxOverview(serviceSupabase, caller.isManagement);
    return NextResponse.json({ ...overview, isManagement: caller.isManagement });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to load PDD unbox data';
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

    return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Action failed';
    console.error('PDD unbox POST failed:', error);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
