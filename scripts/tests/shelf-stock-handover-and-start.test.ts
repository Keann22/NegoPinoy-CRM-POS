import assert from 'node:assert/strict';
import { startShelfStockForNewProducts } from '../../src/lib/services/inventory/shelf-stock-ledger';
import { moveProductHistory } from '../../src/lib/services/product-handover-service';

interface MockProduct {
  id: string;
  parent_id?: string | null;
  stock_level: number;
  shelf_stock: number | null;
  assembly_recipe?: any[];
}

interface MockOrderItem {
  id: string;
  order_id: string;
  product_id: string;
  quantity: number;
  is_packed: boolean;
  orders: { status: string };
}

function createMockSupabase(opts: {
  products: MockProduct[];
  orderItems?: MockOrderItem[];
  onOrderItemMoved?: (fromId: string, toId: string, orderItem: MockOrderItem, products: Map<string, MockProduct>) => void;
}) {
  const products = new Map<string, MockProduct>(opts.products.map((p) => [p.id, { ...p }]));
  const orderItems: MockOrderItem[] = (opts.orderItems || []).map((o) => ({ ...o }));
  const rpcCalls: Array<{ fn: string; args: any }> = [];

  const from = (table: string) => {
    let filters: Array<(row: any) => boolean> = [];
    let isSingle = false;
    let updatePayload: any = null;
    let mode: 'select' | 'update' | 'insert' = 'select';

    const runQuery = (): { data: any; error: null } => {
      if (table === 'products') {
        if (mode === 'update' && updatePayload) {
          for (const row of products.values()) {
            if (filters.every((f) => f(row))) Object.assign(row, updatePayload);
          }
          return { data: null, error: null };
        }
        const matched = Array.from(products.values()).filter((row) => filters.every((f) => f(row)));
        return { data: isSingle ? matched[0] || null : matched, error: null };
      }

      if (table === 'order_items') {
        if (mode === 'update' && updatePayload) {
          for (const row of orderItems) {
            if (filters.every((f) => f(row))) {
              const prevProductId = row.product_id;
              Object.assign(row, updatePayload);
              if (opts.onOrderItemMoved && prevProductId !== row.product_id) {
                opts.onOrderItemMoved(prevProductId, row.product_id, row, products);
              }
            }
          }
          return { data: null, error: null };
        }
        const matched = orderItems.filter((row) => filters.every((f) => f(row)));
        return { data: isSingle ? matched[0] || null : matched, error: null };
      }

      return { data: isSingle ? null : [], error: null };
    };

    const builder: any = {
      select: () => builder,
      update: (payload: any) => {
        mode = 'update';
        updatePayload = payload;
        return builder;
      },
      insert: () => {
        mode = 'insert';
        return Promise.resolve({ data: null, error: null });
      },
      eq: (col: string, val: any) => {
        filters.push((row) => {
          if (col === 'orders.status') return row.orders?.status === val;
          return row[col] === val;
        });
        return builder;
      },
      neq: (col: string, val: any) => {
        filters.push((row) => row[col] !== val);
        return builder;
      },
      in: (col: string, vals: any[]) => {
        filters.push((row) => {
          if (col === 'orders.status') return vals.includes(row.orders?.status);
          return vals.includes(row[col]);
        });
        return builder;
      },
      is: (col: string, val: any) => {
        filters.push((row) => (val === null ? row[col] == null : row[col] === val));
        return builder;
      },
      contains: () => Promise.resolve({ data: [], error: null }),
      single: () => {
        isSingle = true;
        return Promise.resolve(runQuery());
      },
      then: (resolve: any, reject: any) => Promise.resolve(runQuery()).then(resolve, reject),
    };
    return builder;
  };

  const rpc = async (fn: string, args: any) => {
    rpcCalls.push({ fn, args });
    if (fn === 'set_shelf_stock') {
      const p = products.get(args.p_product_id);
      if (p) p.shelf_stock = args.p_count;
      return { data: args.p_count, error: null };
    }
    if (fn === 'change_shelf_stock') {
      const p = products.get(args.p_product_id);
      if (p) p.shelf_stock = (p.shelf_stock ?? 0) + args.p_qty;
      return { data: p?.shelf_stock ?? null, error: null };
    }
    return { data: null, error: null };
  };

  return { supabase: { from, rpc } as any, products, rpcCalls };
}

async function runTests() {
  // 1. startShelfStockForNewProducts skips products with existing shelf_stock and bundles
  {
    const { supabase, products, rpcCalls } = createMockSupabase({
      products: [
        { id: 'new-1', stock_level: 12, shelf_stock: null },
        { id: 'already-set', stock_level: 8, shelf_stock: 5 },
        { id: 'bundle-1', stock_level: 0, shelf_stock: null, assembly_recipe: [{ productId: 'new-1', quantity: 1 }] },
      ],
    });
    const started = await startShelfStockForNewProducts(supabase, ['new-1', 'already-set', 'bundle-1', 'new-1'], {
      actorName: 'Keneth',
    });
    assert.equal(started, 1);
    assert.equal(rpcCalls.length, 1);
    assert.equal(rpcCalls[0].fn, 'set_shelf_stock');
    assert.deepEqual(rpcCalls[0].args, {
      p_product_id: 'new-1',
      p_count: 12,
      p_event: 'start',
      p_source_ref: 'start:new-1',
      p_reason: 'Initial shelf stock for new product',
      p_actor: 'Keneth',
    });
    assert.equal(products.get('new-1')?.shelf_stock, 12);
    assert.equal(products.get('already-set')?.shelf_stock, 5);
    assert.equal(products.get('bundle-1')?.shelf_stock, null);
  }

  // 2. moveProductHistory moves shelf_stock via logged corrections even when stock_level is 0
  {
    const { supabase, products, rpcCalls } = createMockSupabase({
      products: [
        { id: 'parent', stock_level: 0, shelf_stock: 4 },
        { id: 'var-1', parent_id: 'parent', stock_level: 2, shelf_stock: 2 },
      ],
    });
    const res = await moveProductHistory(supabase, 'parent', 'var-1', 'Jas');
    assert.equal(res.stock, 0);
    assert.equal(res.shelfStock, 4);
    assert.equal(products.get('parent')?.shelf_stock, 0);
    assert.equal(products.get('var-1')?.shelf_stock, 6);
    const changes = rpcCalls.filter((c) => c.fn === 'change_shelf_stock');
    assert.equal(changes.length, 2);
    assert.equal(changes[0].args.p_product_id, 'parent');
    assert.equal(changes[0].args.p_qty, -4);
    assert.equal(changes[0].args.p_event, 'correction');
    assert.equal(changes[1].args.p_product_id, 'var-1');
    assert.equal(changes[1].args.p_qty, 4);
    assert.equal(changes[1].args.p_event, 'correction');
  }

  // 3. moveProductHistory uses shelfNumberOf fallback BEFORE moving orders when shelf_stock is null
  {
    const { supabase, products } = createMockSupabase({
      products: [
        // stock_level = 1 + 3 unpicked = 4 on shelf
        { id: 'parent', stock_level: 1, shelf_stock: null },
        { id: 'var-1', parent_id: 'parent', stock_level: 0, shelf_stock: 0 },
      ],
      orderItems: [
        { id: 'oi-1', order_id: 'ord-1', product_id: 'parent', quantity: 3, is_packed: false, orders: { status: 'Processing' } },
      ],
    });
    const res = await moveProductHistory(supabase, 'parent', 'var-1', 'Jas');
    assert.equal(res.orderLines, 1);
    assert.equal(res.shelfStock, 4);
    assert.equal(products.get('parent')?.shelf_stock, -4);
    assert.equal(products.get('var-1')?.shelf_stock, 4);
  }

  // 4. moveProductHistory compensates for DB trigger put-back when a Picked order moves
  {
    const { supabase, products } = createMockSupabase({
      products: [
        { id: 'parent', stock_level: 3, shelf_stock: 3 },
        { id: 'var-1', parent_id: 'parent', stock_level: 5, shelf_stock: 5 },
      ],
      orderItems: [
        { id: 'oi-picked', order_id: 'ord-picked', product_id: 'parent', quantity: 2, is_packed: true, orders: { status: 'Picked' } },
      ],
      // Simulate trg_shelf_sync_order_items: moving a Picked order puts +2 back on parent and picks -2 from var-1
      onOrderItemMoved: (fromId, toId, item, prods) => {
        const fromP = prods.get(fromId)!;
        const toP = prods.get(toId)!;
        fromP.shelf_stock = (fromP.shelf_stock ?? 0) + item.quantity;
        toP.shelf_stock = (toP.shelf_stock ?? 0) - item.quantity;
      },
    });
    const res = await moveProductHistory(supabase, 'parent', 'var-1', 'Jas');
    assert.equal(res.shelfStock, 3);
    assert.equal(products.get('parent')?.shelf_stock, 0);
    assert.equal(products.get('var-1')?.shelf_stock, 8);
  }

  console.log('SHELF_STOCK_HANDOVER_START_TESTS_PASSED');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
