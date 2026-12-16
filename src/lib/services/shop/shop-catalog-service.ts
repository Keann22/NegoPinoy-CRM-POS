import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { unstable_cache } from 'next/cache';
import { cleanProductImages } from '@/lib/product-images';
import { buildPriceList, defaultPriceType, resolvePrice } from '@/lib/pricing';
import { shelfNumberOf } from '@/lib/services/inventory/shelf-stock-service';
import type { ShopProductItem, ShopProductVariant } from '@/types';

/**
 * Strictly public-safe product columns (mirrors website/src/lib/publicProductColumns.ts).
 * NEVER select initial_unit_cost, supplier columns, or assembly_recipe.
 */
export const PUBLIC_SHOP_PRODUCT_COLUMNS =
  'id, name, category, description, sku, stock_level, images, selling_price, parent_id, variant_name, installment_price, is_on_sale, sale_price, ads_price, live_price, is_induction_ready, is_featured' as const;

/** Server-only query columns adding `shelf_stock` solely to compute boolean `isInStock`. */
const INTERNAL_SHOP_PRODUCT_COLUMNS = `${PUBLIC_SHOP_PRODUCT_COLUMNS}, shelf_stock` as const;

interface RawShopProductRow {
  id: string;
  name: string;
  category: string | null;
  description: string | null;
  sku: string | null;
  stock_level: number | null;
  shelf_stock?: number | null;
  images: string[] | null;
  selling_price: number | string | null;
  parent_id: string | null;
  variant_name: string | null;
  installment_price: number | string | null;
  is_on_sale: boolean | null;
  sale_price: number | string | null;
  ads_price: number | string | null;
  live_price: number | string | null;
  is_induction_ready: boolean | null;
  is_featured: boolean | null;
}

const PAGE_SIZE = 1000;
const PAYMENT_OPTION_RE = /install|cash\s*basis/i;
const HIDDEN_NAME_RE = /\[(DELETED|ARCHIVED)\]/i;

function isHiddenProduct(p: RawShopProductRow): boolean {
  const cat = (p.category ?? '').trim();
  return (
    !p.name ||
    HIDDEN_NAME_RE.test(p.name) ||
    cat === 'Archived' ||
    p.name === 'Kaisa 22cm Multicooker'
  );
}

function cleanCategory(cat: string | null): string {
  const c = (cat ?? '').trim();
  if (!c || /^\d+$/.test(c) || c === 'Uncategorized') return '';
  return c;
}

function toShopVariant(
  p: RawShopProductRow,
  parentName: string | null,
  flagsMap: Map<string, string>
): ShopProductVariant | null {
  const flagStatus = flagsMap.get(String(p.id));
  if (flagStatus === 'stop_selling' || flagStatus === 'discontinued') {
    return null;
  }

  const list = buildPriceList({
    selling_price: Number(p.selling_price) || 0,
    sale_price: p.sale_price != null ? Number(p.sale_price) : null,
    is_on_sale: p.is_on_sale,
    ads_price: p.ads_price != null ? Number(p.ads_price) : null,
    live_price: p.live_price != null ? Number(p.live_price) : null,
    installment_price: p.installment_price != null ? Number(p.installment_price) : null,
  });
  if (list.regular <= 0) return null;

  let label = (p.variant_name ?? '').trim();
  if (!label && parentName && p.name.startsWith(parentName)) {
    label = p.name.slice(parentName.length).replace(/^[\s\-–]+/, '').trim();
  }
  if (!label) label = p.name;
  if (PAYMENT_OPTION_RE.test(label)) return null;

  const pt = defaultPriceType(list);
  const effectivePrice = resolvePrice(list, pt);
  const isPreorderFlagged = Boolean(flagStatus);
  const isInStock =
    shelfNumberOf({ shelf_stock: p.shelf_stock, stock_level: p.stock_level }, 0) > 0;
  const cleanImgs = cleanProductImages(p.images);

  return {
    id: String(p.id),
    name: p.name.trim(),
    label,
    regularPrice: list.regular,
    salePrice: list.sale,
    effectivePrice,
    installmentPrice: list.installment,
    priceType: pt,
    imageUrl: cleanImgs[0] ?? null,
    isPreorderFlagged,
    preorderNote: isPreorderFlagged ? 'Pre-order (2-3 days processing)' : null,
    isInStock,
  };
}

async function fetchActiveFlagStatuses(supabase: SupabaseClient): Promise<Map<string, string>> {
  const { data } = await supabase
    .from('supplier_stock_flags')
    .select('product_id, status')
    .is('cleared_at', null);
  const map = new Map<string, string>();
  for (const row of data ?? []) {
    if (row.product_id && row.status) {
      map.set(String(row.product_id), String(row.status));
    }
  }
  return map;
}

async function fetchAllPublicProductRows(supabase: SupabaseClient): Promise<RawShopProductRow[]> {
  const rows: RawShopProductRow[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from('products')
      .select(INTERNAL_SHOP_PRODUCT_COLUMNS)
      .order('id')
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    rows.push(...((data ?? []) as unknown as RawShopProductRow[]));
    if (!data || data.length < PAGE_SIZE) break;
  }
  return rows;
}

export function buildShopCatalogItems(
  rows: RawShopProductRow[],
  flagsMap: Map<string, string>
): { items: ShopProductItem[]; inStockMap: Map<string, boolean> } {
  const live = rows.filter((p) => !isHiddenProduct(p));
  const childrenByParent = new Map<string, RawShopProductRow[]>();
  const inStockMap = new Map<string, boolean>();

  for (const p of live) {
    if (!p.parent_id) continue;
    const list = childrenByParent.get(p.parent_id) ?? [];
    list.push(p);
    childrenByParent.set(p.parent_id, list);
  }

  const items: ShopProductItem[] = [];
  for (const p of live) {
    if (p.parent_id) continue;
    const parentFlag = flagsMap.get(String(p.id));
    if (parentFlag === 'stop_selling' || parentFlag === 'discontinued') continue;

    const kids = childrenByParent.get(p.id) ?? [];
    const variants = (
      kids.length > 0
        ? kids.map((k) => toShopVariant(k, p.name, flagsMap))
        : [toShopVariant(p, null, flagsMap)]
    )
      .filter((v): v is ShopProductVariant => v !== null)
      .sort((a, b) => a.effectivePrice - b.effectivePrice);

    if (variants.length === 0) continue;

    const images = cleanProductImages([
      ...(Array.isArray(p.images) ? p.images : []),
      ...kids.flatMap((k) => (Array.isArray(k.images) ? k.images : [])),
    ]);
    const prices = variants.map((v) => v.effectivePrice);
    const cat =
      cleanCategory(p.category) ||
      cleanCategory(kids.find((k) => cleanCategory(k.category))?.category ?? null);
    const desc = (p.description ?? kids.find((k) => k.description)?.description ?? '').trim();
    const itemInStock = variants.some((v) => Boolean(v.isInStock));

    inStockMap.set(p.id, itemInStock);

    items.push({
      id: String(p.id),
      name: p.name.trim(),
      category: cat,
      description: desc,
      images,
      variants,
      minPrice: Math.min(...prices),
      maxPrice: Math.max(...prices),
      hasSale: variants.some((v) => v.salePrice !== null),
      isFeatured: Boolean(p.is_featured),
      isInductionReady: Boolean(p.is_induction_ready),
      isInStock: itemInStock,
    });
  }

  items.sort((a, b) => {
    const stockDiff = Number(Boolean(b.isInStock)) - Number(Boolean(a.isInStock));
    if (stockDiff !== 0) return stockDiff;
    const featDiff = Number(b.isFeatured) - Number(a.isFeatured);
    if (featDiff !== 0) return featDiff;
    const imgDiff = Number(b.images.length > 0) - Number(a.images.length > 0);
    if (imgDiff !== 0) return imgDiff;
    return a.name.localeCompare(b.name);
  });

  return { items, inStockMap };
}

async function loadFreshShopCatalogSnapshot(
  supabase: SupabaseClient
): Promise<{ items: ShopProductItem[]; categories: string[] }> {
  const [rows, flagsMap] = await Promise.all([
    fetchAllPublicProductRows(supabase),
    fetchActiveFlagStatuses(supabase),
  ]);
  const { items } = buildShopCatalogItems(rows, flagsMap);
  const categories = Array.from(
    new Set(items.map((i) => i.category).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b));
  return { items, categories };
}

const getCachedCatalogInternal = unstable_cache(
  async () => {
    const client = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    );
    return loadFreshShopCatalogSnapshot(client);
  },
  ['public-shop-catalog-v2'],
  { revalidate: 120 }
);

export async function getCachedShopCatalogSnapshot(
  fallbackSupabase?: SupabaseClient
): Promise<{ items: ShopProductItem[]; categories: string[] }> {
  try {
    return await getCachedCatalogInternal();
  } catch {
    const client =
      fallbackSupabase ??
      createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.SUPABASE_SERVICE_ROLE_KEY!
      );
    return loadFreshShopCatalogSnapshot(client);
  }
}

export async function getPublicShopCatalog(
  supabase: SupabaseClient,
  opts: { search?: string; category?: string; limit?: number } = {}
): Promise<{ items: ShopProductItem[]; categories: string[] }> {
  const { items, categories } = await getCachedShopCatalogSnapshot(supabase);

  const q = (opts.search || '').trim().toLowerCase();
  const cat = (opts.category || '').trim().toLowerCase();
  let filtered = items;
  if (cat && cat !== 'all') {
    filtered = filtered.filter((i) => i.category.toLowerCase() === cat);
  }
  if (q) {
    filtered = filtered.filter(
      (i) =>
        i.name.toLowerCase().includes(q) ||
        i.category.toLowerCase().includes(q) ||
        i.variants.some((v) => v.label.toLowerCase().includes(q))
    );
  }
  const limit = Math.min(200, Math.max(1, Number(opts.limit || 60)));
  return { items: filtered.slice(0, limit), categories };
}

export async function getPublicShopProduct(
  supabase: SupabaseClient,
  productOrVariantId: string
): Promise<ShopProductItem | null> {
  const targetId = String(productOrVariantId || '').trim();
  if (!targetId) return null;

  const { data: targetRow, error } = await supabase
    .from('products')
    .select(INTERNAL_SHOP_PRODUCT_COLUMNS)
    .eq('id', targetId)
    .maybeSingle();
  if (error || !targetRow) return null;

  const rawTarget = targetRow as unknown as RawShopProductRow;
  const parentId = rawTarget.parent_id || rawTarget.id;

  const [{ data: groupRows }, flagsMap] = await Promise.all([
    supabase
      .from('products')
      .select(INTERNAL_SHOP_PRODUCT_COLUMNS)
      .or(`id.eq.${parentId},parent_id.eq.${parentId}`),
    fetchActiveFlagStatuses(supabase),
  ]);

  const { items } = buildShopCatalogItems(
    (groupRows ?? []) as unknown as RawShopProductRow[],
    flagsMap
  );
  const item = items[0] ?? null;
  if (!item) return null;

  if (rawTarget.parent_id && item.variants.some((v) => v.id === rawTarget.id)) {
    return { ...item, initialVariantId: rawTarget.id };
  }
  return item;
}

export function buildMessengerPageUrl(prefillText?: string): string {
  const handle = process.env.NEXT_PUBLIC_MESSENGER_PAGE_HANDLE?.trim() || 'NegosyantengPinoyPH';
  const base = `https://m.me/${encodeURIComponent(handle)}`;
  if (!prefillText?.trim()) return base;
  return `${base}?text=${encodeURIComponent(prefillText.trim())}`;
}
