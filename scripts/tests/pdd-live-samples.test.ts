import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { collectBindableBoxCandidates, matchScannedCode } from '../../src/lib/services/pdd/pdd-box-code-matcher';
import { enrichInnerScanWithSample, toUnboxSampleInfo } from '../../src/lib/services/pdd/pdd-sample-service';

// 1. collectBindableBoxCandidates includes unbound/unopened sample parcels and excludes locked sample parcels
{
  const targetBagId = 'bag-target';
  const otherOpenedBagId = 'bag-other-opened';
  const candidates = collectBindableBoxCandidates(
    [],
    [
      {
        po_id: null,
        sample_review_id: 'rev-unbound',
        china_tracking_no: 'YT0740229949946',
        package_id: null,
        inbound_packages: null,
      },
      {
        po_id: null,
        sample_review_id: 'rev-same-bag',
        china_tracking_no: 'JT5556509403853',
        package_id: targetBagId,
        inbound_packages: { status: 'unboxing' },
      },
      {
        po_id: null,
        sample_review_id: 'rev-locked',
        china_tracking_no: '9841347932971',
        package_id: otherOpenedBagId,
        inbound_packages: { status: 'completed' },
      },
    ],
    targetBagId
  );

  assert.equal(candidates.includes('YT0740229949946'), true);
  assert.equal(candidates.includes('JT5556509403853'), true);
  assert.equal(candidates.includes('9841347932971'), false);

  // 1-char-off camera scan matches the unbound sample box
  assert.deepEqual(matchScannedCode('YT0740229949947', candidates), {
    code: 'YT0740229949946',
    how: 'one_off',
  });
}

// 2. toUnboxSampleInfo redacts confidential fields for non-management staff
{
  const rawRev = {
    id: 'rev-1',
    platform: 'Pinduoduo',
    pdd_goods_name: 'Sakura Glass Steamer 3400ml',
    pdd_spec: 'Winter Cherry Blossom',
    pdd_thumb_url: 'https://img.pddpic.com/example.jpg',
    qty: 2,
    status_text: 'Shipped',
    platform_order_no: '261212-515763084940138',
    unit_price_cny: '35.90',
    unit_price_php: '294.38',
  };

  const staffView = toUnboxSampleInfo(rawRev, false);
  assert.equal(staffView.title, 'Sakura Glass Steamer 3400ml');
  assert.equal(staffView.qty, 2);
  assert.equal(staffView.platformOrderNo, null);
  assert.equal(staffView.unitPriceCny, null);
  assert.equal(staffView.unitPricePhp, null);

  const ownerView = toUnboxSampleInfo(rawRev, true);
  assert.equal(ownerView.platformOrderNo, '261212-515763084940138');
  assert.equal(ownerView.unitPriceCny, 35.9);
  assert.equal(ownerView.unitPricePhp, 294.38);
}

// 3. enrichInnerScanWithSample identifies matched sample parcels AND surfaces unencodedMatch on not_found
async function runAsyncTests() {
  const sampleRev = {
    id: 'rev-sample-1',
    platform: 'Pinduoduo',
    pdd_goods_name: 'Sakura Double-Layer Glass Steamer',
    pdd_spec: '3400ml',
    pdd_thumb_url: 'https://img.pddpic.com/sakura.jpg',
    qty: 1,
    status_text: 'Shipped',
    platform_order_no: '261212-515763084940138',
    unit_price_cny: 35.9,
    unit_price_php: 294.38,
    china_tracking_nos: ['9841856823912'],
  };

  const mockSupabase = {
    from: (table: string) => {
      if (table === 'inbound_parcels') {
        return {
          select: () => ({
            in: () => ({
              not: async () => ({
                data: [{ id: 'parcel-sample-1', sample_review_id: 'rev-sample-1', pdd_sync_price_reviews: sampleRev }],
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === 'pdd_sync_price_reviews') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                order: () => ({
                  limit: async () => ({ data: [sampleRev], error: null }),
                }),
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    },
  } as unknown as SupabaseClient;

  // 3a. Matched sample parcel (poId = null) -> sets isSample = true and sampleTitle
  const matched = await enrichInnerScanWithSample(
    mockSupabase,
    { outcome: 'auto_bound', parcelId: 'parcel-sample-1', poId: null, chinaTrackingNo: '9841856823912' },
    '9841856823912',
    false
  );
  assert.equal(matched.isSample, true);
  assert.equal(matched.sampleTitle, 'Sakura Double-Layer Glass Steamer');

  // 3b. Unmarked pending order scanned -> not_found + unencodedMatch (redacted for staff)
  const pendingNotFound = await enrichInnerScanWithSample(
    mockSupabase,
    { outcome: 'not_found', parcelId: null, poId: null, chinaTrackingNo: '9841856823912' },
    '9841856823912',
    false
  );
  assert.ok(pendingNotFound.unencodedMatch);
  assert.equal(pendingNotFound.unencodedMatch?.reviewId, 'rev-sample-1');
  assert.equal(pendingNotFound.unencodedMatch?.title, 'Sakura Double-Layer Glass Steamer');
  assert.equal(pendingNotFound.unencodedMatch?.platformOrderNo, null);
  assert.equal(pendingNotFound.unencodedMatch?.unitPricePhp, null);
}

runAsyncTests().then(() => {
  console.log('pdd-live-samples.test.ts: all checks passed');
});
