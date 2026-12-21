import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { encodeMissingPddOrder } from '../../src/lib/services/pdd/pdd-missing-order-service';
import { closeBlankDuplicateMissingOrders } from '../../src/lib/services/pdd/pdd-missing-order-helpers';

type Row = Record<string, any>;

interface MockDbState {
  pdd_sync_price_reviews: Row[];
  products: Row[];
  suppliers: Row[];
  purchase_orders: Row[];
  purchase_order_items: Row[];
  procurement_request_sources: Row[];
  pdd_product_links: Row[];
  order_items: Row[];
  supplier_stock_flags: Row[];
  procurement_issues: Row[];
  failOnPoItemInsert?: boolean;
}

function getNestedValue(row: Row, path: string): unknown {
  const parts = path.split('.');
  let cur: unknown = row;
  for (const part of parts) {
    if (cur && typeof cur === 'object' && part in (cur as Row)) {
      cur = (cur as Row)[part];
    } else {
      return undefined;
    }
  }
  return cur;
}

function createMockSupabase(state: MockDbState): SupabaseClient {
  let idSeq = 1;
  const nextId = (prefix: string) => `${prefix}-${idSeq++}`;

  const hydrateRow = (table: string, row: Row): Row => {
    if (table === 'purchase_order_items') {
      const po = state.purchase_orders.find((p) => p.id === row.po_id) || null;
      return { ...row, purchase_orders: po ? { notes: po.notes, status: po.status } : null };
    }
    if (table === 'purchase_orders') {
      const items = state.purchase_order_items.filter((i) => i.po_id === row.id);
      return { ...row, purchase_order_items: items.map((i) => ({ id: i.id })) };
    }
    return { ...row };
  };

  const makeBuilder = (table: keyof MockDbState) => {
    const filters: ((r: Row) => boolean)[] = [];
    let op: 'select' | 'insert' | 'update' | 'delete' | 'upsert' = 'select';
    let payload: any = null;
    let limitCount: number | null = null;

    const matchRow = (r: Row) => {
      const hydrated = hydrateRow(String(table), r);
      return filters.every((fn) => fn(hydrated));
    };

    const runQuery = async (): Promise<{ data: any; error: any }> => {
      const rows = state[table] as Row[];
      if (op === 'insert') {
        if (table === 'purchase_order_items' && state.failOnPoItemInsert) {
          return { data: null, error: new Error('Simulated purchase_order_items insert failure') };
        }
        const items = (Array.isArray(payload) ? payload : [payload]).map((item) => ({
          id: item.id || nextId(String(table)),
          created_at: item.created_at || new Date().toISOString(),
          ...item,
        }));
        rows.push(...items);
        return { data: Array.isArray(payload) ? items : items[0], error: null };
      }

      if (op === 'upsert') {
        const items = Array.isArray(payload) ? payload : [payload];
        for (const item of items) {
          rows.push({ id: nextId(String(table)), ...item });
        }
        return { data: items, error: null };
      }

      if (op === 'update') {
        const matched: Row[] = [];
        for (let i = 0; i < rows.length; i++) {
          if (matchRow(rows[i])) {
            rows[i] = { ...rows[i], ...payload };
            matched.push({ ...rows[i] });
          }
        }
        return { data: matched, error: null };
      }

      if (op === 'delete') {
        const removed: Row[] = [];
        for (let i = rows.length - 1; i >= 0; i--) {
          if (matchRow(rows[i])) {
            removed.push(rows[i]);
            rows.splice(i, 1);
          }
        }
        return { data: removed, error: null };
      }

      let matched = rows.filter(matchRow).map((r) => hydrateRow(String(table), r));
      if (limitCount !== null) matched = matched.slice(0, limitCount);
      return { data: matched, error: null };
    };

    const builder: any = {
      select() {
        return builder;
      },
      insert(val: any) {
        op = 'insert';
        payload = val;
        return builder;
      },
      update(val: any) {
        op = 'update';
        payload = val;
        return builder;
      },
      delete() {
        op = 'delete';
        return builder;
      },
      upsert(val: any) {
        op = 'upsert';
        payload = val;
        return builder;
      },
      eq(col: string, val: unknown) {
        filters.push((r) => getNestedValue(r, col) === val);
        return builder;
      },
      neq(col: string, val: unknown) {
        filters.push((r) => getNestedValue(r, col) !== val);
        return builder;
      },
      is(col: string, val: unknown) {
        filters.push((r) => (getNestedValue(r, col) ?? null) === val);
        return builder;
      },
      in(col: string, vals: unknown[]) {
        filters.push((r) => vals.includes(getNestedValue(r, col)));
        return builder;
      },
      not(col: string, _operator: string, pattern: string) {
        const needle = pattern.replace(/%/g, '').toLowerCase();
        filters.push((r) => !String(getNestedValue(r, col) || '').toLowerCase().startsWith(needle));
        return builder;
      },
      or() {
        return builder;
      },
      order() {
        return builder;
      },
      limit(n: number) {
        limitCount = n;
        return builder;
      },
      async single() {
        const res = await runQuery();
        if (res.error) return res;
        const row = Array.isArray(res.data) ? res.data[0] : res.data;
        if (!row) return { data: null, error: new Error('Row not found') };
        return { data: row, error: null };
      },
      async maybeSingle() {
        const res = await runQuery();
        if (res.error) return res;
        const row = Array.isArray(res.data) ? res.data[0] || null : res.data || null;
        return { data: row, error: null };
      },
      then(resolve: any, reject: any) {
        return runQuery().then(resolve, reject);
      },
    };

    return builder;
  };

  return {
    from(table: keyof MockDbState) {
      return makeBuilder(table);
    },
  } as unknown as SupabaseClient;
}

function baseState(): MockDbState {
  return {
    pdd_sync_price_reviews: [
      {
        id: 'rev-1',
        platform: 'Pinduoduo',
        platform_order_no: '261220-111222333444',
        pdd_goods_id: 'goods-1',
        pdd_sku_id: 'sku-1',
        pdd_goods_name: 'Non-stick Pan 28cm',
        pdd_spec: 'Black',
        pdd_thumb_url: null,
        qty: 2,
        unit_price_cny: 30,
        unit_price_php: 246,
        fx_rate: 8.2,
        china_tracking_nos: ['YT0740229949946'],
        ph_tracking_nos: [],
        status_text: 'Shipped',
        order_placed_at: null,
        kind: 'missing_order',
        status: 'pending',
      },
    ],
    products: [
      { id: 'prod-leaf', name: 'Non-stick Pan 28cm', assembly_recipe: null, parent_id: null },
      {
        id: 'prod-bundle',
        name: 'Pan + Lid Bundle',
        assembly_recipe: [{ productId: 'prod-leaf', quantity: 1 }],
        parent_id: null,
      },
      { id: 'prod-parent', name: 'Pan Set', assembly_recipe: null, parent_id: null },
      { id: 'prod-child', name: 'Pan Set [Red]', assembly_recipe: null, parent_id: 'prod-parent' },
    ],
    suppliers: [{ id: 'sup-pdd', name: 'Pindoudou' }],
    purchase_orders: [],
    purchase_order_items: [],
    procurement_request_sources: [],
    pdd_product_links: [],
    order_items: [],
    supplier_stock_flags: [],
    procurement_issues: [],
  };
}

async function run() {
  // 1. created_by receives actorId UUID (or null), never actorName
  {
    const state = baseState();
    const db = createMockSupabase(state);
    const uuid = '11111111-2222-3333-4444-555555555555';
    const res = await encodeMissingPddOrder(
      db,
      {
        reviewId: 'rev-1',
        productId: 'prod-leaf',
        qty: 2,
        unitCostPhp: 246,
        actorId: uuid,
        actorName: 'Keneth Ornos',
      },
      { syncOrderFn: async () => {} }
    );
    assert.equal(res.alreadyExists, false);
    assert.equal(state.purchase_orders.length, 1);
    assert.equal(state.purchase_orders[0].created_by, uuid);
  }

  // 2. closeBlankDuplicateMissingOrders closes blank stub but preserves real single-variant 2nd item
  {
    const state = baseState();
    state.pdd_sync_price_reviews.push(
      {
        id: 'rev-blank-stub',
        platform: 'Pinduoduo',
        platform_order_no: '261220-111222333444',
        pdd_goods_id: null,
        pdd_sku_id: '',
        pdd_goods_name: null,
        kind: 'missing_order',
        status: 'pending',
      },
      {
        id: 'rev-real-item-2',
        platform: 'Pinduoduo',
        platform_order_no: '261220-111222333444',
        pdd_goods_id: 'goods-2',
        pdd_sku_id: '',
        pdd_goods_name: 'Silicone Spatula',
        kind: 'missing_order',
        status: 'pending',
      }
    );
    const db = createMockSupabase(state);
    await closeBlankDuplicateMissingOrders(db, {
      platform: 'Pinduoduo',
      platformOrderNo: '261220-111222333444',
      excludeReviewId: 'rev-1',
      status: 'applied',
      actorName: 'Keneth Ornos',
      nowIso: new Date().toISOString(),
      poId: 'po-1',
      poItemId: 'poi-1',
      productId: 'prod-leaf',
    });
    assert.equal(state.pdd_sync_price_reviews.find((r) => r.id === 'rev-blank-stub')?.status, 'applied');
    assert.equal(state.pdd_sync_price_reviews.find((r) => r.id === 'rev-real-item-2')?.status, 'pending');
  }

  // 3. New PO claims/splits open STAFF_DRAFT and removes empty draft PO
  {
    const state = baseState();
    state.purchase_orders.push({ id: 'draft-po-1', notes: 'STAFF_DRAFT', status: 'pending_receipt' });
    state.purchase_order_items.push({
      id: 'draft-item-1',
      po_id: 'draft-po-1',
      product_id: 'prod-leaf',
      expected_qty: 5,
      received_qty: 0,
      manual_qty: 5,
      status: 'pending_receipt',
    });
    const db = createMockSupabase(state);
    await encodeMissingPddOrder(
      db,
      {
        reviewId: 'rev-1',
        productId: 'prod-leaf',
        qty: 2,
        unitCostPhp: 246,
        actorId: '11111111-2222-3333-4444-555555555555',
        actorName: 'Keneth Ornos',
      },
      { syncOrderFn: async () => {} }
    );
    const remainingDraft = state.purchase_order_items.find((i) => i.id === 'draft-item-1');
    assert.equal(remainingDraft?.expected_qty, 3);
    const encodedPo = state.purchase_orders.find((p) => p.notes !== 'STAFF_DRAFT');
    assert.ok(encodedPo);
    const encodedLine = state.purchase_order_items.find((i) => i.po_id === encodedPo.id);
    assert.equal(encodedLine?.expected_qty, 2);
  }

  // 4. existingPo branch claims STAFF_DRAFT, reopens received -> partially_received, and runs syncOrderFn
  {
    const state = baseState();
    state.purchase_orders.push({
      id: 'po-existing',
      platform_order_no: '261220-111222333444',
      notes: 'Encoded earlier',
      status: 'received',
    });
    state.purchase_orders.push({ id: 'draft-po-2', notes: 'STAFF_DRAFT', status: 'pending_receipt' });
    state.purchase_order_items.push({
      id: 'draft-item-2',
      po_id: 'draft-po-2',
      product_id: 'prod-leaf',
      expected_qty: 2,
      received_qty: 0,
      manual_qty: 2,
      status: 'pending_receipt',
    });
    const db = createMockSupabase(state);
    let syncCalled = false;
    const res = await encodeMissingPddOrder(
      db,
      {
        reviewId: 'rev-1',
        productId: 'prod-leaf',
        qty: 2,
        unitCostPhp: 246,
        actorId: '11111111-2222-3333-4444-555555555555',
        actorName: 'Keneth Ornos',
      },
      {
        syncOrderFn: async () => {
          syncCalled = true;
        },
      }
    );
    assert.equal(res.alreadyExists, true);
    assert.equal(res.itemAdded, true);
    assert.equal(syncCalled, true);
    assert.equal(state.purchase_orders.find((p) => p.id === 'po-existing')?.status, 'partially_received');
    assert.equal(state.purchase_orders.some((p) => p.id === 'draft-po-2'), false);
  }

  // 5. Validation rejects bundles and parent products with variants before mutating DB
  {
    const state = baseState();
    const db = createMockSupabase(state);
    await assert.rejects(
      () =>
        encodeMissingPddOrder(db, {
          reviewId: 'rev-1',
          productId: 'prod-bundle',
          qty: 1,
          unitCostPhp: 100,
          actorName: 'Keneth Ornos',
        }),
      /is a bundle/
    );
    await assert.rejects(
      () =>
        encodeMissingPddOrder(db, {
          reviewId: 'rev-1',
          productId: 'prod-parent',
          qty: 1,
          unitCostPhp: 100,
          actorName: 'Keneth Ornos',
        }),
      /has variants/
    );
    assert.equal(state.pdd_sync_price_reviews[0].status, 'pending');
    assert.equal(state.purchase_orders.length, 0);
  }

  // 6. Rejects already-handled review without creating duplicate PO
  {
    const state = baseState();
    state.pdd_sync_price_reviews[0].status = 'applied';
    const db = createMockSupabase(state);
    await assert.rejects(
      () =>
        encodeMissingPddOrder(db, {
          reviewId: 'rev-1',
          productId: 'prod-leaf',
          qty: 2,
          unitCostPhp: 246,
          actorName: 'Keneth Ornos',
        }),
      /already handled/
    );
    assert.equal(state.purchase_orders.length, 0);
  }

  // 7. Partial failure rollback cleans up orphaned PO and reverts review back to pending
  {
    const state = baseState();
    state.failOnPoItemInsert = true;
    const db = createMockSupabase(state);
    await assert.rejects(
      () =>
        encodeMissingPddOrder(db, {
          reviewId: 'rev-1',
          productId: 'prod-leaf',
          qty: 2,
          unitCostPhp: 246,
          actorId: '11111111-2222-3333-4444-555555555555',
          actorName: 'Keneth Ornos',
        }),
      /Simulated purchase_order_items insert failure/
    );
    assert.equal(state.purchase_orders.length, 0);
    assert.equal(state.pdd_sync_price_reviews[0].status, 'pending');
    assert.equal(state.pdd_sync_price_reviews[0].resolved_at, null);
  }

  // 8. Non-fatal syncOrderFn error returns syncWarning while keeping PO and applied review
  {
    const state = baseState();
    const db = createMockSupabase(state);
    const res = await encodeMissingPddOrder(
      db,
      {
        reviewId: 'rev-1',
        productId: 'prod-leaf',
        qty: 2,
        unitCostPhp: 246,
        actorId: '11111111-2222-3333-4444-555555555555',
        actorName: 'Keneth Ornos',
      },
      {
        syncOrderFn: async () => {
          throw new Error('Temporary sync timeout');
        },
      }
    );
    assert.equal(res.alreadyExists, false);
    assert.equal(res.syncWarning, 'Temporary sync timeout');
    assert.equal(state.purchase_orders.length, 1);
    assert.equal(state.pdd_sync_price_reviews[0].status, 'applied');
  }

  console.log('pdd-missing-order-encode.test.ts: all 8 checks passed');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
