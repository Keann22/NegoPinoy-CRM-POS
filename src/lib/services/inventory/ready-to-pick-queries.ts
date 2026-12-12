import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchAllPages } from '../procurement-demand-service';
import { parseRecipe } from '@/lib/inventory/pick-eligibility';
import { cleanProductImages } from '@/lib/product-images';

const CHUNK = 200;

export interface ReadyOrderRow {
  id: string;
  status: string;
  is_printed: boolean | null;
  order_date: string | null;
  created_at: string;
  payment_method: string | null;
  total_amount: number | null;
  subtotal: number | null;
  total_discount: number | null;
  amount_paid: number | null;
  balance_due: number | null;
  sales_person_name: string | null;
  notes: string | null;
  customers: { full_name: string | null } | { full_name: string | null }[] | null;
}

export interface OpenIssueRow {
  id: string;
  order_id: string;
  product_id: string | null;
  out_of_stock_qty: number | null;
}

export interface OrderItemRow {
  id: string;
  order_id: string;
  product_id: string | null;
  quantity: number | null;
  is_packed: boolean | null;
}

export interface ProductPickRow {
  id: string;
  name: string | null;
  variant_name: string | null;
  shelf_stock: number | null;
  stock_level: number | null;
  shelf_location: string | null;
  assembly_recipe: unknown;
  images: string[] | null;
  parent_id: string | null;
}

export interface ParentImageRow {
  id: string;
  images: string[] | null;
}

export interface OkToShipRow {
  order_id: string;
  done_by_name: string | null;
  done_at: string;
}

export async function fetchInChunks<T>(ids: string[], run: (chunk: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    out.push(...(await run(ids.slice(i, i + CHUNK))));
  }
  return out;
}

export async function fetchReadyPickOrders(supabase: SupabaseClient): Promise<ReadyOrderRow[]> {
  return fetchAllPages<ReadyOrderRow>((from, to) =>
    supabase
      .from('orders')
      .select('id, status, is_printed, order_date, created_at, payment_method, total_amount, subtotal, total_discount, amount_paid, balance_due, sales_person_name, notes, customers(full_name)')
      .in('status', ['Picked (with issue)', 'Processing'])
      .order('id')
      .range(from, to) as unknown as PromiseLike<{ data: ReadyOrderRow[] | null; error: unknown }>
  );
}

export async function fetchOpenOrderIssues(supabase: SupabaseClient, orderIds: string[]): Promise<OpenIssueRow[]> {
  return fetchInChunks(orderIds, (chunk) =>
    fetchAllPages<OpenIssueRow>((from, to) =>
      supabase
        .from('order_issues')
        .select('id, order_id, product_id, out_of_stock_qty')
        .eq('issue_type', 'order')
        .eq('status', 'open')
        .not('product_id', 'is', null)
        .in('order_id', chunk)
        .order('id')
        .range(from, to) as unknown as PromiseLike<{ data: OpenIssueRow[] | null; error: unknown }>
    )
  );
}

export async function fetchOrderItemsForOrders(supabase: SupabaseClient, orderIds: string[]): Promise<OrderItemRow[]> {
  return fetchInChunks(orderIds, (chunk) =>
    fetchAllPages<OrderItemRow>((from, to) =>
      supabase
        .from('order_items')
        .select('id, order_id, product_id, quantity, is_packed')
        .in('order_id', chunk)
        .order('id')
        .range(from, to) as unknown as PromiseLike<{ data: OrderItemRow[] | null; error: unknown }>
    )
  );
}

export async function fetchOkToShipAnswers(supabase: SupabaseClient, orderIds: string[]): Promise<OkToShipRow[]> {
  return fetchInChunks(orderIds, (chunk) =>
    fetchAllPages<OkToShipRow>((from, to) =>
      supabase
        .from('staff_tasks')
        .select('order_id, done_by_name, done_at')
        .in('order_id', chunk)
        .eq('status', 'done')
        .is('kind', null)
        .like('done_note', 'OK to ship%')
        .order('id')
        .range(from, to) as unknown as PromiseLike<{ data: OkToShipRow[] | null; error: unknown }>
    )
  );
}

const PRODUCT_COLS = 'id, name, variant_name, shelf_stock, stock_level, shelf_location, assembly_recipe, images, parent_id';

export async function fetchProductsWithComponentsAndParents(
  supabase: SupabaseClient,
  initialProductIds: string[]
): Promise<{ productMap: Map<string, ProductPickRow>; parentImagesMap: Map<string, string[]> }> {
  const initialProducts = await fetchInChunks(initialProductIds, (chunk) =>
    fetchAllPages<ProductPickRow>((from, to) =>
      supabase
        .from('products')
        .select(PRODUCT_COLS)
        .in('id', chunk)
        .order('id')
        .range(from, to) as unknown as PromiseLike<{ data: ProductPickRow[] | null; error: unknown }>
    )
  );

  const productMap = new Map<string, ProductPickRow>(initialProducts.map((p) => [String(p.id), p]));
  const missingCompIds = new Set<string>();
  for (const p of initialProducts) {
    for (const c of parseRecipe(p.assembly_recipe)) {
      if (!productMap.has(c.componentId)) missingCompIds.add(c.componentId);
    }
  }
  if (missingCompIds.size > 0) {
    const compProducts = await fetchInChunks(Array.from(missingCompIds), (chunk) =>
      fetchAllPages<ProductPickRow>((from, to) =>
        supabase
          .from('products')
          .select(PRODUCT_COLS)
          .in('id', chunk)
          .order('id')
          .range(from, to) as unknown as PromiseLike<{ data: ProductPickRow[] | null; error: unknown }>
      )
    );
    compProducts.forEach((p) => productMap.set(String(p.id), p));
  }

  const missingParentIds = new Set<string>();
  for (const p of productMap.values()) {
    if (cleanProductImages(p.images).length === 0 && p.parent_id && !productMap.has(String(p.parent_id))) {
      missingParentIds.add(String(p.parent_id));
    }
  }
  const parentImagesMap = new Map<string, string[]>();
  if (missingParentIds.size > 0) {
    const parentProducts = await fetchInChunks(Array.from(missingParentIds), (chunk) =>
      fetchAllPages<ParentImageRow>((from, to) =>
        supabase
          .from('products')
          .select('id, images')
          .in('id', chunk)
          .order('id')
          .range(from, to) as unknown as PromiseLike<{ data: ParentImageRow[] | null; error: unknown }>
      )
    );
    for (const parent of parentProducts) {
      parentImagesMap.set(String(parent.id), cleanProductImages(parent.images));
    }
  }

  return { productMap, parentImagesMap };
}
