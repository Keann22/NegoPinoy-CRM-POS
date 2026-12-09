'use client';

import { useState, useEffect, useCallback } from 'react';
import { useSupabase, useUser } from '@/lib/supabase/hooks';
import type { FormattedProduct } from '@/types';
import { getStockStatus } from '@/types';
import { isOnSale, hasSaleDiscount, getEffectivePrice } from '@/lib/pricing';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getUnpickedQtyForProducts, shelfNumberOf } from '@/lib/services/inventory/shelf-stock-service';
import { fetchAllPages } from '@/lib/services/procurement-demand-service';

interface UseProductsParams {
  searchTerm: string;
  stockFilter: string;
  categoryFilter?: string;
  supplierFilter?: string;
  page: number;
  pageSize: number;
  imageMatchRootIds?: string[] | null;
  imageMatchScores?: Record<string, number>;
}

/** PostgREST filter: the product has pieces on the shelf (stored number, else stock_level). */
const ON_SHELF_FILTER = 'shelf_stock.gt.0,and(shelf_stock.is.null,stock_level.gt.0)';

/** Top-level product ids that have at least one variant (or sub-variant) on the shelf. */
async function rootIdsWithStockedVariants(supabase: SupabaseClient): Promise<string[]> {
  const stocked = await fetchAllPages<{ parent_id: string }>((from, to) =>
    supabase
      .from('products')
      .select('parent_id')
      .not('parent_id', 'is', null)
      .not('name', 'ilike', '[DELETED]%')
      .or(ON_SHELF_FILTER)
      .order('id')
      .range(from, to)
  );
  const parentIds = Array.from(new Set(stocked.map((r) => r.parent_id)));
  if (parentIds.length === 0) return [];
  // A sub-variant's parent is itself a variant: count its top-level product.
  const { data: midLevel, error } = await supabase
    .from('products')
    .select('id, parent_id')
    .in('id', parentIds)
    .not('parent_id', 'is', null);
  if (error) throw error;
  const toRoot = new Map((midLevel || []).map((r: any) => [r.id as string, r.parent_id as string]));
  return Array.from(new Set(parentIds.map((id) => toRoot.get(id) || id)));
}

function formatProduct(
  p: any,
  reservedStockMap: Record<string, number>,
  packedStockMap: Record<string, number>,
  imageMatchScores?: Record<string, number>,
  unpickedFallbackMap: Record<string, number> = {}
): FormattedProduct {
  let sp = p.supplier_pricing || [];
  if (sp.length === 0 && p.initial_unit_cost) {
    sp = [{ supplierName: 'Initial Stock', unitCost: p.initial_unit_cost }];
  }
  const regularPrice = Number(p.selling_price ?? p.sellingPrice) || 0;
  const onSale = isOnSale(p.is_on_sale);
  const discounted = onSale && hasSaleDiscount(regularPrice, p.sale_price);
  const effectivePrice = getEffectivePrice(regularPrice, p.sale_price, p.is_on_sale);
  const isBundle = Array.isArray(p.assembly_recipe) && p.assembly_recipe.length > 0;
  const unallocatedStock = isBundle
    ? null
    : shelfNumberOf(p, unpickedFallbackMap[p.id] || 0);
  return {
    ...p,
    variantName: p.variant_name,
    quantityOnHand: p.quantityOnHand ?? p.stock_level ?? 0,
    // Status follows what is on the shelf (bundles: free to sell, they hold no stock).
    status: getStockStatus(unallocatedStock ?? p.stock_level ?? p.quantityOnHand),
    price: `₱${effectivePrice.toFixed(2)}`,
    onSale,
    regularPriceLabel: discounted ? `₱${regularPrice.toFixed(2)}` : undefined,
    sellingPrice: regularPrice,
    image: p.images?.[0] || 'https://placehold.co/64x64',
    shelfLocation: p.shelf_location || '',
    supplierPricing: sp,
    reservedStock: reservedStockMap[p.id] || 0,
    packedStock: packedStockMap[p.id] || 0,
    unallocatedStock,
    imageSimilarity: imageMatchScores?.[p.id],
  };
}

/**
 * useProducts
 * Server-side search, stock filter, and pagination — only the current page's
 * products (and their variants) are ever fetched. A previous version loaded
 * the entire catalog client-side, which silently dropped everything past
 * Supabase's 1000-row default cap once the catalog grew past it (see
 * ARCHITECTURE.md, "The 1000-row query cap").
 */
export function useProducts({
  searchTerm,
  stockFilter,
  categoryFilter = 'all',
  supplierFilter = 'all',
  page,
  pageSize,
  imageMatchRootIds = null,
  imageMatchScores,
}: UseProductsParams) {
  const supabase = useSupabase();
  const { user } = useUser();

  const [products, setProducts] = useState<FormattedProduct[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [refetchTrigger, setRefetchTrigger] = useState(0);

  const refetch = useCallback(() => setRefetchTrigger(n => n + 1), []);

  useEffect(() => {
    if (!supabase || !user) return;
    let cancelled = false;
    if (Array.isArray(imageMatchRootIds) && imageMatchRootIds.length === 0) {
      setProducts([]);
      setTotalCount(0);
      setIsLoading(false);
      return;
    }
    const fetchProducts = async () => {
      setIsLoading(true);
      try {
        let query = supabase
          .from('products')
          .select('*', { count: 'exact' })
          .is('parent_id', null)
          .not('name', 'ilike', '[DELETED]%');

        if (Array.isArray(imageMatchRootIds) && imageMatchRootIds.length > 0) {
          query = query.in('id', imageMatchRootIds);
        }

        if (searchTerm) {
          query = query.ilike('name', `%${searchTerm}%`);
        }
        if (stockFilter === 'in-stock' || stockFilter === 'no-stock') {
          // "In stock" = on the shelf (stored shelf_stock; stock_level only for
          // products with no stored number), matching the Unallocated number.
          // A main product counts as in stock when any of its variants is.
          const groupIdsInStock = await rootIdsWithStockedVariants(supabase);
          const ids = groupIdsInStock.join(',');
          if (stockFilter === 'in-stock') {
            query = query.or(`${ON_SHELF_FILTER}${ids ? `,id.in.(${ids})` : ''}`);
          } else {
            query = query.or(
              'shelf_stock.lte.0,and(shelf_stock.is.null,stock_level.lte.0),and(shelf_stock.is.null,stock_level.is.null)'
            );
            if (ids) query = query.not('id', 'in', `(${ids})`);
          }
        } else if (stockFilter === 'negative-stock') {
          // Free to sell below 0: more ordered than on the shelf.
          query = query.lt('stock_level', 0);
        }

        if (categoryFilter && categoryFilter !== 'all') {
          if (categoryFilter === 'uncategorized') {
            query = query.or('category.is.null,category.eq."",category.eq.Uncategorized');
          } else {
            const { data: childMatches } = await supabase
              .from('products')
              .select('parent_id')
              .eq('category', categoryFilter)
              .not('parent_id', 'is', null);

            const childParentIds = Array.from(
              new Set((childMatches || []).map((c: any) => c.parent_id).filter(Boolean))
            );

            const safeCat = categoryFilter.replace(/"/g, '\\"');
            if (childParentIds.length > 0) {
              query = query.or(`category.eq."${safeCat}",id.in.(${childParentIds.join(',')})`);
            } else {
              query = query.eq('category', categoryFilter);
            }
          }
        }

        if (supplierFilter && supplierFilter !== 'all') {
          if (supplierFilter === 'no-supplier') {
            query = query.is('supplier_id', null);
          } else {
            const { data: childMatches } = await supabase
              .from('products')
              .select('parent_id')
              .eq('supplier_id', supplierFilter)
              .not('parent_id', 'is', null);

            const childParentIds = Array.from(
              new Set((childMatches || []).map((c: any) => c.parent_id).filter(Boolean))
            );

            if (childParentIds.length > 0) {
              query = query.or(`supplier_id.eq.${supplierFilter},id.in.(${childParentIds.join(',')})`);
            } else {
              query = query.eq('supplier_id', supplierFilter);
            }
          }
        }

        const from = (page - 1) * pageSize;
        let parents: any[] | null = null;
        if (Array.isArray(imageMatchRootIds) && imageMatchRootIds.length > 0) {
          const { data: matchedParents, error } = await query;
          if (error) throw error;
          const rankMap = new Map(imageMatchRootIds.map((id, idx) => [id, idx]));
          const sorted = [...(matchedParents || [])].sort(
            (a: any, b: any) => (rankMap.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (rankMap.get(b.id) ?? Number.MAX_SAFE_INTEGER)
          );
          if (!cancelled) setTotalCount(sorted.length);
          parents = sorted.slice(from, from + pageSize);
        } else {
          const { data, error, count } = await query
            .order('name', { ascending: true })
            .range(from, from + pageSize - 1);
          if (error) throw error;
          if (!cancelled) setTotalCount(count || 0);
          parents = data;
        }

        const parentIds = (parents || []).map((p: any) => p.id);
        let children: any[] = [];
        if (parentIds.length > 0) {
          const { data: childData, error: childError } = await supabase
            .from('products')
            .select('*')
            .in('parent_id', parentIds)
            .not('name', 'ilike', '[DELETED]%');
          if (childError) throw childError;
          children = childData || [];

          const level1Ids = children.map(c => c.id);
          if (level1Ids.length > 0) {
            const { data: grandChildData, error: grandChildError } = await supabase
              .from('products')
              .select('*')
              .in('parent_id', level1Ids)
              .not('name', 'ilike', '[DELETED]%');
            if (!grandChildError && grandChildData && grandChildData.length > 0) {
              children = [...children, ...grandChildData];
            }
          }
        }

        // Reserved/packed stock only needs to cover this page's products +
        // their variants - a small, safe set regardless of catalog size.
        const allIds = [...parentIds, ...children.map(c => c.id)];
        const reserved: Record<string, number> = {};
        const packed: Record<string, number> = {};
        if (allIds.length > 0) {
          const { data: itemsData, error: itemsError } = await supabase
            .from('order_items')
            .select('product_id, quantity, orders!inner(status)')
            .in('product_id', allIds)
            .in('orders.status', ['Processing', 'Packed', 'For Shipping', 'For Pick-up']);
          if (itemsError) throw itemsError;
          (itemsData || []).forEach((item: any) => {
            const status = item.orders?.status;
            if (status === 'Packed' || status === 'For Shipping' || status === 'For Pick-up') {
              packed[item.product_id] = (packed[item.product_id] || 0) + item.quantity;
            } else {
              reserved[item.product_id] = (reserved[item.product_id] || 0) + item.quantity;
            }
          });
        }

        const rootParentMap = new Map<string, string>();
        children.forEach(c => {
          if (parentIds.includes(c.parent_id)) {
            rootParentMap.set(c.id, c.parent_id);
          }
        });
        children.forEach(c => {
          if (rootParentMap.has(c.parent_id)) {
            rootParentMap.set(c.id, rootParentMap.get(c.parent_id)!);
          }
        });

        const parentIdsWithChildren = new Set<string>(
          children.map((c: any) => c.parent_id).filter(Boolean)
        );
        const missingShelfIds = [...(parents || []), ...children]
          .filter((r: any) => {
            const isBundle = Array.isArray(r.assembly_recipe) && r.assembly_recipe.length > 0;
            return r.shelf_stock == null && !isBundle && !parentIdsWithChildren.has(r.id);
          })
          .map((r: any) => r.id as string);

        // Products with no stored shelf number fall back to the formula, which
        // needs their unpicked qty. One batched lookup for the page; if it fails
        // the list still loads (the fallback then uses stock_level alone).
        const unpickedFallbackMap: Record<string, number> = {};
        if (missingShelfIds.length > 0) {
          try {
            const qtyMap = await getUnpickedQtyForProducts(supabase, missingShelfIds);
            qtyMap.forEach((qty, id) => { unpickedFallbackMap[id] = qty; });
          } catch (fallbackError) {
            console.warn('Unpicked qty fallback failed; showing stock_level-based shelf numbers', fallbackError);
          }
        }

        const formattedChildren = children.map(c => formatProduct(c, reserved, packed, imageMatchScores, unpickedFallbackMap));
        const formatted = (parents || []).map((p: any) => {
          const productChildren = formattedChildren
            .filter(c => (rootParentMap.get(c.id) === p.id || c.parent_id === p.id) && !children.some(other => other.parent_id === c.id))
            .map(c => ({ ...c, parentName: p.name }));
          if (imageMatchScores) {
            productChildren.sort((a, b) => (b.imageSimilarity ?? -1) - (a.imageSimilarity ?? -1));
          }
          const childMaxSim = productChildren.reduce((max, c) => Math.max(max, c.imageSimilarity ?? 0), 0);
          const bestSim = Math.max(imageMatchScores?.[p.id] ?? 0, childMaxSim);
          const base = formatProduct(p, reserved, packed, imageMatchScores, unpickedFallbackMap);
          if (productChildren.length === 0) {
            return { ...base, ...(bestSim > 0 ? { imageSimilarity: bestSim } : {}) };
          }
          // A main product with variants holds no stock of its own: its
          // unallocated number is the sum of its variants (bundles excluded).
          // Pieces still recorded on the main product are shown apart so they
          // can be moved to the right variant, not silently added or dropped.
          const stockedChildren = productChildren.filter(c => c.unallocatedStock != null);
          const groupUnallocated = stockedChildren.length > 0
            ? stockedChildren.reduce((acc, c) => acc + (c.unallocatedStock || 0), 0)
            : null;
          const groupFreeToSell = productChildren.reduce((acc, c) => acc + (c.quantityOnHand || 0), 0);
          return {
            ...base,
            ...(bestSim > 0 ? { imageSimilarity: bestSim } : {}),
            unallocatedStock: groupUnallocated,
            status: getStockStatus(groupUnallocated ?? groupFreeToSell),
            mainProductShelfStock: Math.max(0, Number(p.shelf_stock) || 0),
            children: productChildren,
          };
        });

        if (!cancelled) setProducts(formatted);
      } catch (err) {
        console.error('Error fetching products:', err);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };
    fetchProducts();
    return () => {
      cancelled = true;
    };
  }, [supabase, user, searchTerm, stockFilter, categoryFilter, supplierFilter, page, pageSize, imageMatchRootIds, imageMatchScores, refetchTrigger]);

  return { products, totalCount, isLoading, refetch };
}
