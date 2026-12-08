import { useState, useEffect, useMemo, useCallback } from 'react';
import stringSimilarity from 'string-similarity';
import { useSupabase, useUser } from '@/lib/supabase/hooks';
import { useUserProfile } from '@/hooks/useUserProfile';
import { canManagePricesFor } from '@/hooks/useRoleCheck';
import { productStockWarningSignature, type ProductStockWarning } from '@/lib/product-stock-guard';
import type { FormattedProduct } from '@/types';
import { useProductFormSetup, type Supplier, type ProductDialogProps, type EditProps, type CreateProps, type SimilarProductWarning, type DuplicateMatch } from './useProductForm';
export * from './useProductForm';
import { useProductSubmit } from './useProductSubmit';

export function useProductDialog(props: ProductDialogProps) {
  const isEdit = props.mode === 'edit';

  const [internalOpen, setInternalOpen] = useState(false);
  const isControlled = props.open !== undefined && props.onOpenChange !== undefined;
  const open = isControlled ? props.open! : internalOpen;
  const setOpen = isControlled ? props.onOpenChange! : setInternalOpen;

  const supabase = useSupabase();
  const { user } = useUser();
  const { userProfile } = useUserProfile();
  const isManagement = useMemo(() => userProfile?.roles?.some((r: string) => ['Admin', 'Owner'].includes(r)), [userProfile]);
  const canManageProducts = useMemo(() => userProfile?.roles?.some((r: string) => ['Admin', 'Owner', 'Inventory'].includes(r)), [userProfile]);
  const canManagePrices = useMemo(() => canManagePricesFor(userProfile), [userProfile]);

  const [supplierSearch, setSupplierSearch] = useState('');
  const [componentSearch, setComponentSearch] = useState('');
  const [localProduct, setLocalProduct] = useState<FormattedProduct | null>(null);
  const [existingImages, setExistingImages] = useState<string[]>([]);
  const removeExistingImage = (url: string) => setExistingImages(prev => prev.filter(u => u !== url));

  // Per-existing-variant photo edits (keyed by variant product id), separate from the
  // `variations` field array which only holds brand-new variations being created.
  const [variantExistingImages, setVariantExistingImages] = useState<Record<string, string[]>>({});
  const [variantNewImages, setVariantNewImages] = useState<Record<string, File[]>>({});
  const removeVariantExistingImage = (variantId: string, url: string) =>
    setVariantExistingImages(prev => ({ ...prev, [variantId]: (prev[variantId] || []).filter(u => u !== url) }));
  const updateVariantNewImages = (variantId: string, files: File[]) =>
    setVariantNewImages(prev => ({ ...prev, [variantId]: files }));

  useEffect(() => {
    if (isEdit && props.mode === 'edit' && props.product) setLocalProduct(props.product);
  }, [isEdit, props]);
  const displayProduct = isEdit ? ((props as EditProps).product || localProduct) : null;

  const [supplierResults, setSupplierResults] = useState<Supplier[]>([]);
  const [isLoadingSuppliers, setIsLoadingSuppliers] = useState(false);
  useEffect(() => {
    if (!supabase || !user || !isManagement || supplierSearch.length < 1) { setSupplierResults([]); return; }
    const handler = setTimeout(async () => {
      setIsLoadingSuppliers(true);
      let query = supabase.from('suppliers').select('id, name');
      const searchWords = supplierSearch.split(' ').filter(w => w.trim() !== '');
      searchWords.forEach(w => {
          query = query.ilike('name', `%${w}%`);
      });
      const { data } = await query.order('name').limit(10);
      setSupplierResults(data || []);
      setIsLoadingSuppliers(false);
    }, 250);
    return () => clearTimeout(handler);
  }, [supabase, user, isManagement, supplierSearch]);

  const [categoryResults, setCategoryResults] = useState<{ id: string; name: string }[]>([]);
  const [isLoadingCategories, setIsLoadingCategories] = useState(false);
  useEffect(() => {
    if (!supabase || !user) return;
    setIsLoadingCategories(true);
    supabase.from('categories').select('id, name').order('name').then(({ data }: { data: any }) => {
      setCategoryResults(data || []);
      setIsLoadingCategories(false);
    });
  }, [supabase, user]);

  const [componentResults, setComponentResults] = useState<{ id: string; name: string }[]>([]);
  const [isLoadingComponents, setIsLoadingComponents] = useState(false);
  useEffect(() => {
    if (!supabase || !user || componentSearch.length < 1) { setComponentResults([]); return; }
    const handler = setTimeout(async () => {
      setIsLoadingComponents(true);
      let query = supabase.from('products').select('id, name, variant_name');
      const searchWords = componentSearch.split(' ').filter(w => w.trim() !== '');
      searchWords.forEach(w => {
          query = query.or(`name.ilike.%${w}%,variant_name.ilike.%${w}%`);
      });
      const { data } = await query.order('name').limit(10);
      setComponentResults(data || []);
      setIsLoadingComponents(false);
    }, 250);
    return () => clearTimeout(handler);
  }, [supabase, user, componentSearch]);

  const { form, supplierFields, appendSupplier, removeSupplier, variationFields, appendVariation, removeVariation, recipeFields, appendRecipe, removeRecipe, hasVariations, nameValue } = useProductFormSetup();
  const [duplicateMatch, setDuplicateMatch] = useState<DuplicateMatch | null>(null);
  const [overrideSimilarDuplicate, setOverrideSimilarDuplicate] = useState(false);
  const [stockConfirmWarnings, setStockConfirmWarnings] = useState<ProductStockWarning[]>([]);
  const [loadedShelfStock, setLoadedShelfStock] = useState<number | null>(null);
  const [isLoadingShelfStock, setIsLoadingShelfStock] = useState(false);

  const watchedQty = form.watch('quantityOnHand');
  const watchedPrice = form.watch('sellingPrice');
  const watchedVariations = form.watch('variations');
  useEffect(() => {
    setStockConfirmWarnings([]);
  }, [open, nameValue, watchedQty, watchedPrice, hasVariations, watchedVariations]);

  useEffect(() => {
    setOverrideSimilarDuplicate(false);
  }, [nameValue]);

  const isDuplicateBlocked = Boolean(
    duplicateMatch && (duplicateMatch.matchType === 'exact' || !overrideSimilarDuplicate)
  );

  useEffect(() => {
    if (!supabase || !open) { setDuplicateMatch(null); return; }
    const trimmed = (nameValue || '').trim();
    if (trimmed.length < 3) { setDuplicateMatch(null); return; }

    const handler = setTimeout(async () => {
      const excludeId = isEdit ? displayProduct?.id : undefined;

      const { data: exactMatches } = await supabase
        .from('products')
        .select('id, name, sku, stock_level, selling_price, images')
        .ilike('name', trimmed)
        .not('name', 'ilike', '[DELETED]%')
        .limit(5);
      const exactMatch = exactMatches?.find((p: any) => p.id !== excludeId);
      if (exactMatch) {
        setDuplicateMatch({
          id: exactMatch.id,
          name: exactMatch.name,
          sku: exactMatch.sku,
          stockLevel: exactMatch.stock_level,
          sellingPrice: exactMatch.selling_price,
          imageUrl: exactMatch.images?.[0] || null,
          matchType: 'exact',
        });
        return;
      }

      const keyword = trimmed.split(/\s+/).filter(w => w.length >= 3).sort((a, b) => b.length - a.length)[0];
      if (!keyword) { setDuplicateMatch(null); return; }

      const { data: candidates } = await supabase
        .from('products')
        .select('id, name, sku, stock_level, selling_price, images')
        .ilike('name', `%${keyword}%`)
        .not('name', 'ilike', '[DELETED]%')
        .limit(30);

      let best: { id: string; name: string; sku?: string; stock_level?: number; selling_price?: number; images?: string[]; score: number } | null = null;
      for (const c of candidates || []) {
        if (c.id === excludeId) continue;
        const score = stringSimilarity.compareTwoStrings(trimmed.toLowerCase(), c.name.trim().toLowerCase());
        if (score >= 0.80 && (!best || score > best.score)) {
          best = { ...c, score };
        }
      }

      if (best) {
        setDuplicateMatch({
          id: best.id,
          name: best.name,
          sku: best.sku,
          stockLevel: best.stock_level,
          sellingPrice: best.selling_price,
          imageUrl: best.images?.[0] || null,
          matchType: 'similar',
          similarityScore: best.score,
        });
      } else {
        setDuplicateMatch(null);
      }
    }, 400);

    return () => clearTimeout(handler);
  }, [supabase, open, nameValue, isEdit, displayProduct?.id]);

  useEffect(() => {
    if (open) {
      if (isEdit && displayProduct) {
        form.reset({
          name: displayProduct.name ?? '',
          sku: displayProduct.sku ?? '',
          shelfLocation: displayProduct.shelfLocation || '',
          description: displayProduct.description ?? '',
          specs: displayProduct.specs || {},
          categoryId: displayProduct.categoryId ?? undefined,
          sellingPrice: displayProduct.sellingPrice ?? 0,
          isOnSale: (displayProduct as any).is_on_sale ?? false,
          salePrice: (displayProduct as any).sale_price ?? undefined,
          installmentPrice: displayProduct.installment_price ?? undefined,
          adsPrice: (displayProduct as any).ads_price ?? undefined,
          livePrice: (displayProduct as any).live_price ?? undefined,
          quantityOnHand: displayProduct.shelf_stock != null
            ? Math.max(0, Number(displayProduct.shelf_stock))
            : Math.max(0, Number(displayProduct.quantityOnHand ?? 0)),
          supplierPricing: displayProduct.supplierPricing || [],
          variations: [],
          assemblyRecipe: displayProduct.assembly_recipe || [],
        });
        setExistingImages(displayProduct.images || []);
        const initialVariantImages: Record<string, string[]> = {};
        (displayProduct.children || []).forEach(child => { initialVariantImages[child.id] = child.images || []; });
        setVariantExistingImages(initialVariantImages);
        setVariantNewImages({});
      } else if (!isEdit) {
        const iv = (props as CreateProps).initialValues;
        form.reset(iv || { name: '', sku: '', description: '', specs: {}, categoryId: '', images: [], sellingPrice: 0, quantityOnHand: 0, supplierPricing: [], hasVariations: false, variations: [] });
        setExistingImages([]);
        setVariantExistingImages({});
        setVariantNewImages({});
      }
      setSupplierSearch('');
      setComponentSearch('');
    } else {
      form.reset();
      setExistingImages([]);
      setVariantExistingImages({});
      setVariantNewImages({});
      setSupplierSearch('');
      setComponentSearch('');
    }
  }, [open]);

  useEffect(() => {
    if (!open || !isEdit || !displayProduct || displayProduct.children?.length) {
      setLoadedShelfStock(null);
      setIsLoadingShelfStock(false);
      return;
    }

    if (displayProduct.shelf_stock != null) {
      setLoadedShelfStock(Math.max(0, Number(displayProduct.shelf_stock)));
      setIsLoadingShelfStock(false);
      return;
    }

    // Product has no stored shelf_stock yet: fetch the exact same fallback number
    // shown on other screens (max(0, stock_level + unpicked)), not raw free-to-sell.
    let cancelled = false;
    setLoadedShelfStock(null);
    setIsLoadingShelfStock(true);

    (async () => {
      try {
        const res = await fetch(`/api/inventory/unallocated-stock?productId=${displayProduct.id}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error || 'Failed to load shelf stock');
        if (cancelled) return;
        const shelf = Number(data?.item?.unallocatedStock);
        if (Number.isFinite(shelf)) {
          setLoadedShelfStock(shelf);
          form.setValue('quantityOnHand', shelf, { shouldDirty: false });
          return;
        }
        throw new Error('Invalid shelf stock response');
      } catch {
        if (cancelled) return;
        const fallback = Math.max(0, Number(displayProduct.quantityOnHand ?? 0) + Number(displayProduct.reservedStock ?? 0));
        setLoadedShelfStock(fallback);
        form.setValue('quantityOnHand', fallback, { shouldDirty: false });
      } finally {
        if (!cancelled) setIsLoadingShelfStock(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, isEdit, displayProduct?.id, displayProduct?.shelf_stock, displayProduct?.children?.length, displayProduct?.quantityOnHand, displayProduct?.reservedStock, form]);

  const { onSubmit, submitWithStockConfirmation } = useProductSubmit({
    isEdit,
    displayProduct,
    initialShelfStock: loadedShelfStock,
    isLoadingShelfStock,
    setOpen,
    existingImages,
    variantExistingImages,
    variantNewImages,
    props,
    form,
    setStockConfirmWarnings,
  });

  const dismissStockWarnings = useCallback(() => setStockConfirmWarnings([]), []);
  const confirmAndSubmitStock = useCallback(() => {
    if ((!isEdit && isDuplicateBlocked) || isLoadingShelfStock) return;
    const confirmedSignature = productStockWarningSignature(stockConfirmWarnings);
    setStockConfirmWarnings([]);
    return form.handleSubmit((values) => submitWithStockConfirmation(values, confirmedSignature))();
  }, [form, submitWithStockConfirmation, stockConfirmWarnings, isEdit, isDuplicateBlocked, isLoadingShelfStock]);

  return {
    isEdit,
    isControlled,
    open,
    setOpen,
    displayProduct,
    isManagement,
    canManageProducts,
    canManagePrices,
    form,
    existingImages,
    removeExistingImage,
    variantExistingImages,
    variantNewImages,
    removeVariantExistingImage,
    updateVariantNewImages,
    similarProductWarning: duplicateMatch,
    duplicateMatch,
    overrideSimilarDuplicate,
    setOverrideSimilarDuplicate,
    isDuplicateBlocked,
    supplierSearch,
    setSupplierSearch,
    supplierResults,
    isLoadingSuppliers,
    categoryResults,
    isLoadingCategories,
    componentSearch,
    setComponentSearch,
    componentResults,
    isLoadingComponents,
    supplierFields,
    appendSupplier,
    removeSupplier,
    variationFields,
    appendVariation,
    removeVariation,
    recipeFields,
    appendRecipe,
    removeRecipe,
    hasVariations,
    onSubmit,
    stockConfirmWarnings,
    dismissStockWarnings,
    confirmAndSubmitStock,
    isLoadingShelfStock,
  };
}
