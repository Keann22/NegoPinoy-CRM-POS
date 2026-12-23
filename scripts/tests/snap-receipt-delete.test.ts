import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  deleteReceipt,
  deleteReceiptPhoto,
  findReceiptDeleteBlocker,
  isActiveReadingPhoto,
  ReceiptDeleteError,
} from '@/lib/services/purchase-receipt-delete-service';

type Row = Record<string, unknown>;

type DbState = {
  purchase_receipts: Row[];
  purchase_receipt_photos: Row[];
  purchase_receipt_lines: Row[];
  purchase_orders: Row[];
  purchase_order_items: Row[];
  procurement_request_sources: Row[];
  inventory_movements: Row[];
  order_issues: Row[];
  products: Row[];
  removedStoragePaths: string[];
};

type ErrorHook = (ctx: { table: string; op: 'select' | 'insert' | 'update' | 'delete'; countMode: boolean }) => { message: string; code?: string } | null;
type BeforeRunHook = (ctx: { table: string; op: 'select' | 'insert' | 'update' | 'delete'; countMode: boolean }) => void;

function createFakeSupabase(
  db: DbState,
  hooks: { errorOn?: ErrorHook; beforeRun?: BeforeRunHook } = {},
): SupabaseClient {
  const tableMap: Record<string, Row[]> = {
    purchase_receipts: db.purchase_receipts,
    purchase_receipt_photos: db.purchase_receipt_photos,
    purchase_receipt_lines: db.purchase_receipt_lines,
    purchase_orders: db.purchase_orders,
    purchase_order_items: db.purchase_order_items,
    procurement_request_sources: db.procurement_request_sources,
    inventory_movements: db.inventory_movements,
    order_issues: db.order_issues,
    products: db.products,
  };

  function makeQuery(table: string) {
    let op: 'select' | 'insert' | 'update' | 'delete' = 'select';
    let payload: Row | null = null;
    let countMode = false;
    let limitNum: number | null = null;
    const filters: Array<(row: Row) => boolean> = [];

    const run = () => {
      hooks.beforeRun?.({ table, op, countMode });
      const injectedErr = hooks.errorOn?.({ table, op, countMode }) ?? null;
      if (injectedErr) {
        return { data: null, error: injectedErr, count: null };
      }
      const rows = tableMap[table] || [];
      if (op === 'insert') {
        const inserted: Row = {
          id: payload?.id ?? `${table}-${rows.length + 1}`,
          created_at: new Date().toISOString(),
          ...payload,
        };
        rows.push(inserted);
        return { data: [inserted], error: null, count: 1 };
      }
      const matched = rows.filter((r) => filters.every((f) => f(r)));
      if (op === 'update') {
        matched.forEach((r) => Object.assign(r, payload || {}));
        return { data: matched, error: null, count: matched.length };
      }
      if (op === 'delete') {
        const remaining = rows.filter((r) => !filters.every((f) => f(r)));
        tableMap[table] = remaining;
        if (table === 'purchase_receipts') db.purchase_receipts = remaining;
        if (table === 'purchase_receipt_photos') db.purchase_receipt_photos = remaining;
        if (table === 'purchase_receipt_lines') db.purchase_receipt_lines = remaining;
        if (table === 'purchase_orders') db.purchase_orders = remaining;
        if (table === 'purchase_order_items') db.purchase_order_items = remaining;
        return { data: matched, error: null, count: matched.length };
      }
      // select
      let out = matched.map((r) => {
        if (table === 'purchase_order_items') {
          const prod = db.products.find((p) => p.id === r.product_id) || null;
          const po = db.purchase_orders.find((p) => p.id === r.po_id) || null;
          return {
            ...r,
            products: prod ? { parent_id: prod.parent_id ?? null } : null,
            purchase_orders: po ? { notes: po.notes ?? null, status: po.status ?? null } : null,
          };
        }
        return { ...r };
      });
      if (limitNum !== null) out = out.slice(0, limitNum);
      return { data: countMode ? null : out, error: null, count: matched.length };
    };

    const q: Record<string, unknown> = {
      select(_cols?: string, opts?: { count?: string; head?: boolean }) {
        if (opts?.count === 'exact') countMode = true;
        return q;
      },
      insert(row: Row) {
        op = 'insert';
        payload = row;
        return q;
      },
      update(patch: Row) {
        op = 'update';
        payload = patch;
        return q;
      },
      delete() {
        op = 'delete';
        return q;
      },
      eq(col: string, val: unknown) {
        filters.push((r) => {
          if (col === 'purchase_orders.notes') {
            const po = db.purchase_orders.find((p) => p.id === r.po_id);
            return po?.notes === val;
          }
          if (col === 'purchase_orders.status') {
            const po = db.purchase_orders.find((p) => p.id === r.po_id);
            return po?.status === val;
          }
          return r[col] === val;
        });
        return q;
      },
      neq(col: string, val: unknown) {
        filters.push((r) => r[col] !== val);
        return q;
      },
      in(col: string, vals: unknown[]) {
        filters.push((r) => vals.includes(r[col]));
        return q;
      },
      is(col: string, val: unknown) {
        filters.push((r) => (val === null ? r[col] == null : r[col] === val));
        return q;
      },
      gt(col: string, val: number) {
        filters.push((r) => Number(r[col]) > val);
        return q;
      },
      gte(col: string, val: string) {
        filters.push((r) => String(r[col] || '') >= val);
        return q;
      },
      lte(col: string, val: string) {
        filters.push((r) => String(r[col] || '') <= val);
        return q;
      },
      ilike(col: string, pattern: string) {
        const prefix = pattern.replace(/%/g, '').toLowerCase();
        filters.push((r) => String(r[col] || '').toLowerCase().startsWith(prefix));
        return q;
      },
      order() {
        return q;
      },
      limit(n: number) {
        limitNum = n;
        return q;
      },
      single() {
        const res = run();
        const first = Array.isArray(res.data) ? res.data[0] : null;
        return Promise.resolve(first ? { data: first, error: null } : { data: null, error: { message: 'Not found' } });
      },
      maybeSingle() {
        const res = run();
        const first = Array.isArray(res.data) ? res.data[0] : null;
        return Promise.resolve({ data: first ?? null, error: null });
      },
      then(resolve: (value: unknown) => unknown, reject: (reason?: unknown) => unknown) {
        return Promise.resolve(run()).then(resolve, reject);
      },
    };
    return q;
  }

  return {
    from: (table: string) => makeQuery(table),
    storage: {
      from: (_bucket: string) => ({
        remove: async (paths: string[]) => {
          db.removedStoragePaths.push(...paths);
          return { data: paths, error: null };
        },
      }),
    },
  } as unknown as SupabaseClient;
}

function baseDb(): DbState {
  return {
    purchase_receipts: [{ id: 'rec-1', created_at: '2026-12-23T01:14:00.000Z' }],
    purchase_receipt_photos: [
      { id: 'ph-1', receipt_id: 'rec-1', storage_path: 'rec-1/ph-1.jpg' },
      { id: 'ph-2', receipt_id: 'rec-1', storage_path: 'rec-1/ph-2.jpg' },
    ],
    purchase_receipt_lines: [
      { id: 'ln-1', receipt_id: 'rec-1', photo_id: 'ph-1', status: 'recorded', product_id: 'p-1', po_id: 'po-1', qty: 2 },
      { id: 'ln-2', receipt_id: 'rec-1', photo_id: 'ph-2', status: 'recorded', product_id: 'p-2', po_id: 'po-2', qty: 5 },
      { id: 'ln-3', receipt_id: 'rec-1', photo_id: 'ph-2', status: 'recorded', product_id: 'p-2', po_id: 'po-2', qty: 3 },
    ],
    purchase_orders: [
      { id: 'po-1', notes: null, status: 'pending_receipt' },
      { id: 'po-2', notes: null, status: 'pending_receipt' },
    ],
    purchase_order_items: [
      { id: 'poi-1', po_id: 'po-1', product_id: 'p-1', expected_qty: 2, received_qty: 0, manual_qty: 0, status: 'pending_receipt' },
      { id: 'poi-2', po_id: 'po-2', product_id: 'p-2', expected_qty: 8, received_qty: 0, manual_qty: 0, status: 'pending_receipt' },
    ],
    procurement_request_sources: [],
    inventory_movements: [],
    order_issues: [],
    products: [
      { id: 'p-1', parent_id: null },
      { id: 'p-2', parent_id: null },
    ],
    removedStoragePaths: [],
  };
}

async function runTests() {
  // 1. Pure blocker checks
  assert.equal(
    findReceiptDeleteBlocker({
      linkedPoItems: [{ id: 'a', product_id: 'p', received_qty: 0, status: 'pending_receipt' }],
      movementPoItemIds: new Set(),
      hasSiblingLines: false,
      hasVariantSplits: false,
      hasPartialShortRemoval: false,
    }),
    null,
  );
  assert.match(
    findReceiptDeleteBlocker({
      linkedPoItems: [{ id: 'a', product_id: 'p', received_qty: 3, status: 'pending_receipt' }],
      movementPoItemIds: new Set(),
      hasSiblingLines: false,
      hasVariantSplits: false,
      hasPartialShortRemoval: false,
    }) || '',
    /already been received \(3 pcs\)/i,
  );
  assert.match(
    findReceiptDeleteBlocker({
      linkedPoItems: [{ id: 'a', product_id: 'p', received_qty: 0, status: 'received' }],
      movementPoItemIds: new Set(),
      hasSiblingLines: false,
      hasVariantSplits: false,
      hasPartialShortRemoval: false,
    }) || '',
    /closed short/i,
  );
  assert.match(
    findReceiptDeleteBlocker({
      linkedPoItems: [{ id: 'a', product_id: 'p', received_qty: 0, status: 'pending_receipt' }],
      movementPoItemIds: new Set(['a']),
      hasSiblingLines: false,
      hasVariantSplits: false,
      hasPartialShortRemoval: false,
    }) || '',
    /inventory movements/i,
  );
  assert.match(
    findReceiptDeleteBlocker({
      linkedPoItems: [],
      movementPoItemIds: new Set(),
      hasSiblingLines: false,
      hasVariantSplits: false,
      hasPartialShortRemoval: true,
    }) || '',
    /before removal/i,
  );
  assert.match(
    findReceiptDeleteBlocker({
      linkedPoItems: [{ id: 'a', product_id: 'p', received_qty: 0, status: 'pending_receipt' }],
      movementPoItemIds: new Set(),
      hasSiblingLines: true,
      hasVariantSplits: true,
      hasPartialShortRemoval: false,
    }) || '',
    /variant split/i,
  );

  // 2. deleteReceiptPhoto on multi-photo receipt leaves Photo #1 and parent receipt untouched
  {
    const db = baseDb();
    const res = await deleteReceiptPhoto(createFakeSupabase(db), 'ph-2');
    assert.equal(res.deletedReceipt, false);
    assert.equal(res.deletedPhotos, 1);
    assert.equal(res.deletedLines, 2);
    assert.equal(res.deletedPoItems, 1);
    assert.equal(res.restoredStaffRequests, 0);
    assert.deepEqual(db.removedStoragePaths, ['rec-1/ph-2.jpg']);
    assert.equal(db.purchase_receipts.length, 1);
    assert.deepEqual(db.purchase_receipt_photos.map((p) => p.id), ['ph-1']);
    assert.deepEqual(db.purchase_receipt_lines.map((l) => l.id), ['ln-1']);
    assert.deepEqual(db.purchase_orders.map((po) => po.id), ['po-1']);
    assert.deepEqual(db.purchase_order_items.map((poi) => poi.id), ['poi-1']);
  }

  // 3. deleteReceiptPhoto on last remaining photo removes parent receipt too
  {
    const db = baseDb();
    db.purchase_receipt_photos = [{ id: 'ph-2', receipt_id: 'rec-1', storage_path: 'rec-1/ph-2.jpg' }];
    db.purchase_receipt_lines = db.purchase_receipt_lines.filter((l) => l.photo_id === 'ph-2');
    const res = await deleteReceiptPhoto(createFakeSupabase(db), 'ph-2');
    assert.equal(res.deletedReceipt, true);
    assert.equal(db.purchase_receipts.length, 0);
    assert.equal(db.purchase_receipt_photos.length, 0);
    assert.equal(db.purchase_receipt_lines.length, 0);
    assert.deepEqual(db.removedStoragePaths, ['rec-1/ph-2.jpg']);
  }

  // 4. Restores claimed STAFF_DRAFT item instead of deleting it
  {
    const db = baseDb();
    db.procurement_request_sources.push({ id: 'src-1', purchase_order_item_id: 'poi-2', order_id: 'ord-1', quantity: 4 });
    const res = await deleteReceiptPhoto(createFakeSupabase(db), 'ph-2');
    assert.equal(res.restoredStaffRequests, 1);
    assert.equal(res.deletedPoItems, 0);
    const restoredItem = db.purchase_order_items.find((i) => i.id === 'poi-2');
    assert.ok(restoredItem, 'poi-2 should be moved back to STAFF_DRAFT, not deleted');
    const draftPo = db.purchase_orders.find((po) => po.id === restoredItem?.po_id);
    assert.equal(draftPo?.notes, 'STAFF_DRAFT');
    assert.equal(restoredItem?.expected_qty, 4);
    assert.equal(restoredItem?.unit_cost, 0);
  }

  // 5. Blocks deletion with 409 and performs ZERO mutations when stock was received
  {
    const db = baseDb();
    db.purchase_order_items[1].received_qty = 1;
    await assert.rejects(
      () => deleteReceiptPhoto(createFakeSupabase(db), 'ph-2'),
      (err: unknown) => err instanceof ReceiptDeleteError && err.status === 409,
    );
    assert.equal(db.purchase_receipt_photos.length, 2);
    assert.equal(db.purchase_receipt_lines.length, 3);
    assert.equal(db.purchase_order_items.length, 2);
    assert.equal(db.removedStoragePaths.length, 0);
  }

  // 6. Keeps purchase_orders header if an order_issues row references it
  {
    const db = baseDb();
    db.order_issues.push({ id: 'iss-1', po_id: 'po-2' });
    await deleteReceiptPhoto(createFakeSupabase(db), 'ph-2');
    assert.ok(db.purchase_orders.some((po) => po.id === 'po-2'), 'po-2 must be kept when referenced by order_issues');
    assert.ok(!db.purchase_order_items.some((poi) => poi.id === 'poi-2'));
  }

  // 7. deleteReceipt removes all photos, lines, storage paths, and unreceived POs
  {
    const db = baseDb();
    const res = await deleteReceipt(createFakeSupabase(db), 'rec-1');
    assert.equal(res.deletedReceipt, true);
    assert.equal(res.deletedPhotos, 2);
    assert.equal(res.deletedLines, 3);
    assert.equal(res.deletedPoItems, 2);
    assert.deepEqual(db.removedStoragePaths.sort(), ['rec-1/ph-1.jpg', 'rec-1/ph-2.jpg']);
    assert.equal(db.purchase_receipts.length, 0);
    assert.equal(db.purchase_orders.length, 0);
  }

  // 8. deleteReceipt refuses with 409 if any line across any photo was received
  {
    const db = baseDb();
    db.purchase_order_items[0].received_qty = 2;
    await assert.rejects(
      () => deleteReceipt(createFakeSupabase(db), 'rec-1'),
      (err: unknown) => err instanceof ReceiptDeleteError && err.status === 409,
    );
    assert.equal(db.purchase_receipts.length, 1);
    assert.equal(db.purchase_receipt_photos.length, 2);
    assert.equal(db.removedStoragePaths.length, 0);
  }

  // 9. Sibling line on another photo reduces expected_qty; variant split with sibling blocks with 409
  {
    const db = baseDb();
    db.purchase_receipt_lines.push({
      id: 'ln-sib',
      receipt_id: 'rec-1',
      photo_id: 'ph-1',
      status: 'recorded',
      product_id: 'p-2',
      po_id: 'po-2',
      qty: 4,
    });
    db.purchase_order_items[1].expected_qty = 12;
    const res = await deleteReceiptPhoto(createFakeSupabase(db), 'ph-2');
    assert.equal(res.deletedPoItems, 0);
    assert.equal(db.purchase_order_items.find((i) => i.id === 'poi-2')?.expected_qty, 4);
    assert.equal(db.purchase_order_items.find((i) => i.id === 'poi-2')?.status, 'pending_receipt');

    // Add a variant split alongside the sibling line -> must refuse with 409
    const db2 = baseDb();
    db2.purchase_receipt_lines.push({
      id: 'ln-sib',
      receipt_id: 'rec-1',
      photo_id: 'ph-1',
      status: 'recorded',
      product_id: 'p-2',
      po_id: 'po-2',
      qty: 4,
    });
    db2.products.push({ id: 'p-2-v1', parent_id: 'p-2' });
    db2.purchase_order_items.push({
      id: 'poi-2-v1',
      po_id: 'po-2',
      product_id: 'p-2-v1',
      expected_qty: 2,
      received_qty: 0,
      manual_qty: 0,
      status: 'pending_receipt',
    });
    await assert.rejects(
      () => deleteReceiptPhoto(createFakeSupabase(db2), 'ph-2'),
      (err: unknown) => err instanceof ReceiptDeleteError && err.status === 409,
    );
  }

  // 10. 1-level & 2-level variant splits (grandparentMap): delete unreceived, block if 2-level received
  {
    const db = baseDb();
    db.products.push({ id: 'p-2-l1', parent_id: 'p-2' }, { id: 'p-2-l2', parent_id: 'p-2-l1' });
    db.purchase_order_items.push({
      id: 'poi-2-l2',
      po_id: 'po-2',
      product_id: 'p-2-l2',
      expected_qty: 3,
      received_qty: 0,
      manual_qty: 0,
      status: 'pending_receipt',
    });
    const res = await deleteReceiptPhoto(createFakeSupabase(db), 'ph-2');
    assert.equal(res.deletedPoItems, 2);
    assert.ok(!db.purchase_order_items.some((i) => i.id === 'poi-2-l2'));

    const db2 = baseDb();
    db2.products.push({ id: 'p-2-l1', parent_id: 'p-2' }, { id: 'p-2-l2', parent_id: 'p-2-l1' });
    db2.purchase_order_items.push({
      id: 'poi-2-l2',
      po_id: 'po-2',
      product_id: 'p-2-l2',
      expected_qty: 3,
      received_qty: 1,
      manual_qty: 0,
      status: 'pending_receipt',
    });
    await assert.rejects(
      () => deleteReceiptPhoto(createFakeSupabase(db2), 'ph-2'),
      (err: unknown) => err instanceof ReceiptDeleteError && err.status === 409,
    );
  }

  // 11. Partial-short removal DB check blocks when linked PO item is gone
  {
    const db = baseDb();
    db.purchase_order_items = db.purchase_order_items.filter((i) => i.id !== 'poi-2');
    db.inventory_movements.push({
      id: 'mv-short',
      product_id: 'p-2',
      po_item_id: null,
      reason: 'Short delivery (partial)',
      quantity_change: 2,
      timestamp: '2026-12-23T02:00:00.000Z',
    });
    await assert.rejects(
      () => deleteReceiptPhoto(createFakeSupabase(db), 'ph-2'),
      (err: unknown) => err instanceof ReceiptDeleteError && err.status === 409,
    );
  }

  // 12. Active 'reading' photo blocks with 409; stale (>2 min) 'reading' photo is allowed
  {
    const nowMs = Date.parse('2026-12-23T02:00:00.000Z');
    assert.equal(isActiveReadingPhoto({ status: 'reading', created_at: '2026-12-23T01:59:30.000Z' }, nowMs), true);
    assert.equal(isActiveReadingPhoto({ status: 'reading', created_at: '2026-12-23T01:55:00.000Z' }, nowMs), false);

    const dbActive = baseDb();
    dbActive.purchase_receipt_photos[1].status = 'reading';
    dbActive.purchase_receipt_photos[1].created_at = new Date(Date.now() - 30_000).toISOString();
    await assert.rejects(
      () => deleteReceiptPhoto(createFakeSupabase(dbActive), 'ph-2'),
      (err: unknown) => err instanceof ReceiptDeleteError && err.status === 409,
    );

    const dbStale = baseDb();
    dbStale.purchase_receipt_photos[1].status = 'reading';
    dbStale.purchase_receipt_photos[1].created_at = new Date(Date.now() - 300_000).toISOString();
    const res = await deleteReceiptPhoto(createFakeSupabase(dbStale), 'ph-2');
    assert.equal(res.deletedPhotos, 1);
  }

  // 13. Fail-closed count error preserves parent receipt; missing ID throws 404
  {
    const db = baseDb();
    db.purchase_receipt_photos = [{ id: 'ph-2', receipt_id: 'rec-1', storage_path: 'rec-1/ph-2.jpg' }];
    db.purchase_receipt_lines = db.purchase_receipt_lines.filter((l) => l.photo_id === 'ph-2');
    await assert.rejects(
      () =>
        deleteReceiptPhoto(
          createFakeSupabase(db, {
            errorOn: ({ table, countMode }) =>
              table === 'purchase_receipt_photos' && countMode ? { message: 'timeout' } : null,
          }),
          'ph-2',
        ),
      (err: unknown) => Boolean(err && typeof err === 'object' && (err as { message?: string }).message === 'timeout'),
    );
    assert.equal(db.purchase_receipts.length, 1, 'parent receipt must NOT be deleted when count query fails');

    await assert.rejects(
      () => deleteReceipt(createFakeSupabase(baseDb()), 'missing-rec'),
      (err: unknown) => err instanceof ReceiptDeleteError && err.status === 404,
    );
    await assert.rejects(
      () => deleteReceiptPhoto(createFakeSupabase(baseDb()), 'missing-ph'),
      (err: unknown) => err instanceof ReceiptDeleteError && err.status === 404,
    );
  }

  // 14. Concurrent receive between Phase 1 and Phase 2 throws 409 and leaves receipt intact
  {
    const db = baseDb();
    let flipped = false;
    await assert.rejects(
      () =>
        deleteReceiptPhoto(
          createFakeSupabase(db, {
            beforeRun: ({ table, op }) => {
              if (!flipped && table === 'purchase_order_items' && op === 'delete') {
                flipped = true;
                db.purchase_order_items[1].status = 'received';
                db.purchase_order_items[1].received_qty = 8;
              }
            },
          }),
          'ph-2',
        ),
      (err: unknown) => err instanceof ReceiptDeleteError && err.status === 409,
    );
    assert.equal(db.purchase_receipt_photos.length, 2);
    assert.equal(db.purchase_receipt_lines.length, 3);
    assert.equal(db.purchase_orders.length, 2);
    assert.equal(db.removedStoragePaths.length, 0);
  }

  console.log('snap-receipt-delete.test.ts: ALL 14 ASSERTION GROUPS PASSED');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
