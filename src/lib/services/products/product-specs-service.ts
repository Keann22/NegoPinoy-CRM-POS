import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  ProductSpecs,
  ProductSpecsFamilyRow,
  ProductSpecsQueueResponse,
  ProductSpecsVariantRow,
  SaveFamilySpecsPayload,
} from '@/types';
import { shelfNumberOf } from '@/lib/services/inventory/shelf-stock-service';
import {
  buildSpecsDbFields,
  hasProductSpecs,
  inferInductionReady,
  mergeFamilyAndVariantSpecs,
  normalizeProductSpecs,
  variantOwnSpecs,
} from '@/lib/product-specs';

// Hard confidentiality wall: NEVER select supplier_id, supplier_pricing, or initial_unit_cost.
const SAFE_SPECS_PRODUCT_COLUMNS =
  'id, parent_id, name, variant_name, category, sku, images, selling_price, shelf_stock, stock_level, specs, specs_updated_at, specs_updated_by, is_induction_ready';

interface RawSafeSpecsProduct {
  id: string;
  parent_id: string | null;
  name: string;
  variant_name: string | null;
  category: string | null;
  sku: string | null;
  images: string[] | null;
  selling_price: number | null;
  shelf_stock: number | null;
  stock_level: number | null;
  specs: ProductSpecs | null;
  specs_updated_at: string | null;
  specs_updated_by: string | null;
  is_induction_ready: boolean | null;
}

async function fetchAllActiveProducts(supabase: SupabaseClient): Promise<RawSafeSpecsProduct[]> {
  const all: RawSafeSpecsProduct[] = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from('products')
      .select(SAFE_SPECS_PRODUCT_COLUMNS)
      .not('name', 'ilike', '[DELETED]%')
      .not('name', 'ilike', '[ARCHIVED]%')
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    const rows = (data || []) as RawSafeSpecsProduct[];
    all.push(...rows);
    if (rows.length < pageSize) break;
  }
  return all;
}

type FamilySalesRow = { root_id: string; order_lines: number; total_qty: number };

/** Pages through the RPC: PostgREST cuts every response at 1,000 rows. */
async function fetchFamilySales90d(supabase: SupabaseClient): Promise<FamilySalesRow[]> {
  const all: FamilySalesRow[] = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .rpc('get_product_family_sales_90d')
      .order('root_id', { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    const rows = (data || []) as FamilySalesRow[];
    all.push(...rows);
    if (rows.length < pageSize) break;
  }
  return all;
}

function toVariantRow(r: RawSafeSpecsProduct): ProductSpecsVariantRow {
  return {
    id: r.id,
    name: r.name,
    variantName: r.variant_name,
    sku: r.sku,
    sellingPrice: Number(r.selling_price || 0),
    shelfStock: shelfNumberOf({ shelf_stock: r.shelf_stock, stock_level: r.stock_level }, 0),
    image: Array.isArray(r.images) && r.images.length > 0 ? r.images[0] : null,
    specs: normalizeProductSpecs(r.specs),
    specsUpdatedAt: r.specs_updated_at,
    specsUpdatedBy: r.specs_updated_by,
    isInductionReady: r.is_induction_ready,
  };
}

function buildFamilyRow(
  parent: RawSafeSpecsProduct,
  leafRows: RawSafeSpecsProduct[],
  sales: { orderLines: number; totalQty: number },
  rank90d: number | null
): ProductSpecsFamilyRow {
  const variants = leafRows
    .map(toVariantRow)
    .sort((a, b) => a.sellingPrice - b.sellingPrice || (a.variantName || a.name).localeCompare(b.variantName || b.name));
  const parentSpecs = normalizeProductSpecs(parent.specs);
  const variantsFilledCount = variants.filter((v) => hasProductSpecs(v.specs)).length;
  const isComplete =
    variants.length <= 1
      ? hasProductSpecs(variants[0]?.specs ?? parentSpecs)
      : variantsFilledCount === variants.length;

  return {
    id: parent.id,
    name: parent.name,
    category: parent.category || null,
    image: (Array.isArray(parent.images) && parent.images[0]) || variants.find((v) => v.image)?.image || null,
    orderLines90d: sales.orderLines,
    totalQty90d: sales.totalQty,
    rank90d,
    specs: parentSpecs,
    specsUpdatedAt: parent.specs_updated_at,
    specsUpdatedBy: parent.specs_updated_by,
    isComplete,
    variantsFilledCount,
    variants,
  };
}

export async function listProductSpecsQueue(
  supabase: SupabaseClient,
  opts: {
    scope?: 'top50' | 'all';
    status?: 'missing' | 'done' | 'all';
    category?: string;
    search?: string;
    page?: number;
    pageSize?: number;
  } = {}
): Promise<ProductSpecsQueueResponse> {
  const scope = opts.scope === 'all' ? 'all' : 'top50';
  const status = opts.status === 'done' || opts.status === 'all' ? opts.status : 'missing';
  const page = Math.max(1, Number(opts.page || 1));
  const pageSize = Math.min(50, Math.max(5, Number(opts.pageSize || 20)));

  const [salesRows, allRows] = await Promise.all([
    fetchFamilySales90d(supabase),
    fetchAllActiveProducts(supabase),
  ]);

  const salesByRoot = new Map<string, { orderLines: number; totalQty: number }>();
  for (const row of salesRows) {
    salesByRoot.set(String(row.root_id), {
      orderLines: Number(row.order_lines || 0),
      totalQty: Number(row.total_qty || 0),
    });
  }

  const byId = new Map(allRows.map((r) => [r.id, r]));
  const childrenByParent = new Map<string, RawSafeSpecsProduct[]>();
  for (const r of allRows) {
    if (!r.parent_id) continue;
    const list = childrenByParent.get(r.parent_id) || [];
    list.push(r);
    childrenByParent.set(r.parent_id, list);
  }

  // Root families (parent_id is null); leaf rows are grandchildren if any, else direct children, else self.
  const roots = allRows.filter((r) => !r.parent_id);
  const familiesUnsorted: ProductSpecsFamilyRow[] = [];
  const categorySet = new Set<string>();

  for (const root of roots) {
    if (root.category && root.category.trim()) categorySet.add(root.category.trim());
    const direct = childrenByParent.get(root.id) || [];
    const leaves: RawSafeSpecsProduct[] = [];
    for (const d of direct) {
      if (d.category && d.category.trim()) categorySet.add(d.category.trim());
      const grand = childrenByParent.get(d.id) || [];
      if (grand.length > 0) leaves.push(...grand);
      else leaves.push(d);
    }
    const sellableLeaves = leaves.length > 0 ? leaves : [root];
    const sales = salesByRoot.get(root.id) || { orderLines: 0, totalQty: 0 };
    familiesUnsorted.push(buildFamilyRow(root, sellableLeaves, sales, null));
  }

  // Also include orphan products whose parent was deleted/archived so nothing is lost.
  for (const r of allRows) {
    if (r.parent_id && !byId.has(r.parent_id) && !(childrenByParent.get(r.id)?.length)) {
      const sales = salesByRoot.get(r.id) || { orderLines: 0, totalQty: 0 };
      familiesUnsorted.push(buildFamilyRow(r, [r], sales, null));
    }
  }

  // Rank Top 50 by 90d order lines desc, then total qty desc, then name asc.
  const rankedBySales = [...familiesUnsorted].sort(
    (a, b) =>
      b.orderLines90d - a.orderLines90d ||
      b.totalQty90d - a.totalQty90d ||
      a.name.localeCompare(b.name)
  );
  rankedBySales.slice(0, 50).forEach((f, idx) => {
    f.rank90d = idx + 1;
  });

  const top50List = rankedBySales.slice(0, 50);
  const summary = {
    top50Done: top50List.filter((f) => f.isComplete).length,
    top50Total: top50List.length,
    catalogDone: rankedBySales.filter((f) => f.isComplete).length,
    catalogTotal: rankedBySales.length,
    variantsFilled: rankedBySales.reduce((s, f) => s + f.variantsFilledCount, 0),
    variantsTotal: rankedBySales.reduce((s, f) => s + f.variants.length, 0),
  };

  let filtered = scope === 'top50' ? top50List : rankedBySales;
  if (status === 'missing') filtered = filtered.filter((f) => !f.isComplete);
  else if (status === 'done') filtered = filtered.filter((f) => f.isComplete);

  if (opts.category && opts.category !== 'all') {
    if (opts.category === 'uncategorized') {
      filtered = filtered.filter((f) => !f.category || f.category === 'Uncategorized');
    } else {
      filtered = filtered.filter((f) => f.category === opts.category);
    }
  }

  const q = (opts.search || '').trim().toLowerCase();
  if (q) {
    filtered = filtered.filter(
      (f) =>
        f.name.toLowerCase().includes(q) ||
        f.variants.some(
          (v) =>
            v.name.toLowerCase().includes(q) ||
            (v.variantName || '').toLowerCase().includes(q) ||
            (v.sku || '').toLowerCase().includes(q)
        )
    );
  }

  const totalCount = filtered.length;
  const from = (page - 1) * pageSize;
  const families = filtered.slice(from, from + pageSize);

  return {
    families,
    totalCount,
    page,
    pageSize,
    summary,
    categories: Array.from(categorySet).sort((a, b) => a.localeCompare(b)),
  };
}

export async function saveFamilySpecs(
  supabase: SupabaseClient,
  payload: SaveFamilySpecsPayload,
  actorName: string
): Promise<ProductSpecsFamilyRow> {
  const familyId = String(payload.familyId || '').trim();
  if (!familyId) throw new Error('familyId is required.');

  const { data: parent, error: pErr } = await supabase
    .from('products')
    .select(SAFE_SPECS_PRODUCT_COLUMNS)
    .eq('id', familyId)
    .not('name', 'ilike', '[DELETED]%')
    .not('name', 'ilike', '[ARCHIVED]%')
    .single();
  if (pErr || !parent) throw new Error('Product not found.');

  const sharedSpecs = normalizeProductSpecs(payload.sharedSpecs);
  const nowIso = new Date().toISOString();

  // Fetch active direct + grandchild leaf variants of this family
  const { data: directRows } = await supabase
    .from('products')
    .select(SAFE_SPECS_PRODUCT_COLUMNS)
    .eq('parent_id', familyId)
    .not('name', 'ilike', '[DELETED]%')
    .not('name', 'ilike', '[ARCHIVED]%');
  const direct = (directRows || []) as RawSafeSpecsProduct[];

  let leaves: RawSafeSpecsProduct[] = [];
  if (direct.length > 0) {
    const { data: grandRows } = await supabase
      .from('products')
      .select(SAFE_SPECS_PRODUCT_COLUMNS)
      .in('parent_id', direct.map((d) => d.id))
      .not('name', 'ilike', '[DELETED]%')
      .not('name', 'ilike', '[ARCHIVED]%');
    const grandByParent = new Map<string, RawSafeSpecsProduct[]>();
    for (const g of (grandRows || []) as RawSafeSpecsProduct[]) {
      const list = grandByParent.get(g.parent_id!) || [];
      list.push(g);
      grandByParent.set(g.parent_id!, list);
    }
    for (const d of direct) {
      const children = grandByParent.get(d.id) || [];
      if (children.length > 0) leaves.push(...children);
      else leaves.push(d);
    }
  }

  // Per-variant fields typed on the page. A field sent blank means "cleared", so keep the raw object.
  const variantOverrideById = new Map<string, ProductSpecs>();
  for (const v of payload.variants || []) {
    if (v?.id && v.specs && typeof v.specs === 'object') variantOverrideById.set(v.id, v.specs);
  }
  const oldParentSpecs = normalizeProductSpecs(parent.specs);

  // Update parent product specs
  const parentFields = buildSpecsDbFields(sharedSpecs, actorName);
  const { error: upParentErr } = await supabase.from('products').update(parentFields).eq('id', familyId);
  if (upParentErr) throw upParentErr;

  // Update each leaf variant if this family has variations
  const updatedLeaves: RawSafeSpecsProduct[] = [];
  if (leaves.length > 0) {
    for (const leaf of leaves) {
      // Saved leaf specs already hold the old shared values: keep only what the variant
      // had of its own, then let the fields typed on the page replace those.
      const typed = variantOverrideById.get(leaf.id);
      const storedOwn = variantOwnSpecs(leaf.specs, oldParentSpecs);
      const override = normalizeProductSpecs(typed ? { ...storedOwn, ...typed } : storedOwn);
      const merged =
        payload.applySharedToVariants !== false
          ? mergeFamilyAndVariantSpecs(sharedSpecs, override)
          : override;
      const induction = inferInductionReady(merged?.stove);
      const leafUpdate = {
        specs: merged,
        specs_updated_at: merged ? nowIso : null,
        specs_updated_by: merged ? actorName : null,
        ...(induction !== null ? { is_induction_ready: induction } : {}),
      };
      const { error: leafErr } = await supabase.from('products').update(leafUpdate).eq('id', leaf.id);
      if (leafErr) throw leafErr;
      updatedLeaves.push({ ...leaf, ...leafUpdate });
    }
  }

  const updatedParent: RawSafeSpecsProduct = { ...parent, ...parentFields };
  return buildFamilyRow(
    updatedParent,
    updatedLeaves.length > 0 ? updatedLeaves : [updatedParent],
    { orderLines: 0, totalQty: 0 },
    null
  );
}
