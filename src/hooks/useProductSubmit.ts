import { useToast } from '@/hooks/use-toast';
import { useSupabase } from '@/lib/supabase/hooks';
import { useUserProfile } from '@/hooks/useUserProfile';
import { canManagePricesFor } from '@/hooks/useRoleCheck';
import { buildSpecsDbFields, mergeFamilyAndVariantSpecs, normalizeProductSpecs, variantSpecsAfterFamilyChange } from '@/lib/product-specs';
import { findSuspiciousProductStockEntries, productStockWarningSignature, type ProductStockCheckEntry, type ProductStockWarning } from '@/lib/product-stock-guard';
import type { FormattedProduct } from '@/types';
import type { ProductFormValues, CreateProps, EditProps } from './useProductForm';

function triggerImageEmbeddingSync(productIds: string[]) {
  const unique = Array.from(new Set(productIds.filter(Boolean)));
  if (unique.length === 0) return;
  fetch('/api/products/embed-images', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ productIds: unique }),
  }).catch((err) => console.warn('Background image embedding sync failed:', err));
}

async function initNewProductsShelfStock(productIds: string[], actorName: string) {
  const unique = Array.from(new Set(productIds.filter(Boolean)));
  if (unique.length === 0) return;
  try {
    const res = await fetch('/api/products/start-shelf-stock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ productIds: unique, actorName }),
    });
    if (!res.ok) {
      console.warn('Starting shelf stock call failed:', res.status);
    }
  } catch (err) {
    console.warn('Starting shelf stock call failed:', err);
  }
}

export async function uploadImages(supabase: any, files: File[]): Promise<string[]> {
  return Promise.all(files.map(async (file) => {
    const fileExt = file.name.split('.').pop();
    const fileName = `${Date.now()}-${Math.random().toString(36).substring(7)}.${fileExt}`;
    const { error } = await supabase.storage.from('products').upload(fileName, file);
    if (error) throw error;
    const { data: { publicUrl } } = supabase.storage.from('products').getPublicUrl(fileName);
    return publicUrl;
  }));
}

export async function deleteImages(supabase: any, urls: string[]): Promise<void> {
  const imagePaths = urls
    .filter(url => !url.includes('placehold.co'))
    .map(url => url.split('/').pop()!);
  if (imagePaths.length === 0) return;
  await supabase.storage.from('products').remove(imagePaths);
}

export function useProductSubmit({
  isEdit,
  displayProduct,
  initialShelfStock,
  isLoadingShelfStock,
  setOpen,
  existingImages,
  variantExistingImages,
  variantNewImages,
  props,
  form,
  setStockConfirmWarnings,
}: {
  isEdit: boolean;
  displayProduct: FormattedProduct | null;
  initialShelfStock: number | null;
  isLoadingShelfStock: boolean;
  setOpen: (open: boolean) => void;
  existingImages: string[];
  variantExistingImages: Record<string, string[]>;
  variantNewImages: Record<string, File[]>;
  props: CreateProps | EditProps;
  form: any;
  setStockConfirmWarnings: (warnings: ProductStockWarning[]) => void;
}) {
  const supabase = useSupabase();
  const { toast } = useToast();
  const { userProfile } = useUserProfile();
  const actorName = userProfile ? `${userProfile.firstName} ${userProfile.lastName}`.trim() : 'Staff';

  async function submitProduct(values: ProductFormValues, confirmedSignature?: string) {
    if (!supabase) return;
    if (isEdit && isLoadingShelfStock) return;

    const canManageProducts = userProfile?.roles?.some(r => ['Admin', 'Owner', 'Inventory'].includes(r));
    if (!canManageProducts) {
      toast({
        variant: 'destructive',
        title: 'Permission Denied',
        description: 'Sales accounts do not have permission to create or edit products.',
      });
      return;
    }

    const canEditPrices = canManagePricesFor(userProfile);

    // A sale is a price on the existing product, not a second SKU — separate
    // "SALE" products split the stock and orders of one physical item.
    const newNames = [...(isEdit ? [] : [values.name]), ...(values.variations || []).map(v => v.nameSuffix)];
    if (!canEditPrices && newNames.some(n => /\bsale\b/i.test(n))) {
      toast({
        variant: 'destructive',
        title: 'Do not create a separate SALE product',
        description: 'Put the sale price on the existing product instead. Ask an Admin or a price manager to set it.',
      });
      return;
    }

    // Stock may stay negative if it already was, but can't be typed in as negative.
    const resolvedInitialShelfStock = initialShelfStock ?? (
      displayProduct?.shelf_stock != null
        ? Math.max(0, Number(displayProduct.shelf_stock))
        : Math.max(0, Number(displayProduct?.quantityOnHand ?? 0))
    );
    const stockUntouched = isEdit && values.quantityOnHand === resolvedInitialShelfStock;
    if ((values.quantityOnHand ?? 0) < 0 && !stockUntouched) {
      form.setError('quantityOnHand', { type: 'manual', message: 'Stock cannot be set below 0.' });
      return;
    }

    const finalSku = values.sku?.trim() || `PRD-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;
    const shouldCheckSku = !isEdit || finalSku !== displayProduct?.sku;
    if (shouldCheckSku) {
      const { data: existingSku } = await supabase.from('products').select('id').eq('sku', finalSku).limit(1);
      if (existingSku && existingSku.length > 0) {
        toast({ variant: 'destructive', title: 'Duplicate SKU', description: `A product with SKU "${finalSku}" already exists.` });
        return;
      }
    }

    if (!isEdit) {
      const trimmedName = values.name.trim();
      const { data: existingExact } = await supabase
        .from('products')
        .select('id, name')
        .ilike('name', trimmedName)
        .not('name', 'ilike', '[DELETED]%')
        .limit(1);
      if (existingExact && existingExact.length > 0) {
        toast({
          variant: 'destructive',
          title: 'Duplicate Product Name',
          description: `A product with name "${existingExact[0].name}" already exists. Creating exact duplicates is not allowed.`,
        });
        return;
      }
    }

    const hasNoChildren = !displayProduct?.children || displayProduct.children.length === 0;
    const editStockChanged = isEdit && Boolean(displayProduct) && hasNoChildren
      && typeof values.quantityOnHand === 'number' && values.quantityOnHand !== resolvedInitialShelfStock;

    const stockEntriesToCheck: ProductStockCheckEntry[] = [];
    if (isEdit) {
      if (editStockChanged) {
        stockEntriesToCheck.push({ label: values.name, stock: values.quantityOnHand ?? 0, sellingPrice: values.sellingPrice });
      }
      for (const v of values.variations || []) {
        stockEntriesToCheck.push({ label: `${values.name} - ${v.nameSuffix}`, stock: v.quantityOnHand, sellingPrice: v.sellingPrice });
      }
    } else if (values.hasVariations && values.variations && values.variations.length > 0) {
      for (const v of values.variations) {
        stockEntriesToCheck.push({ label: `${values.name} - ${v.nameSuffix}`, stock: v.quantityOnHand, sellingPrice: v.sellingPrice });
      }
    } else {
      stockEntriesToCheck.push({ label: values.name, stock: values.quantityOnHand ?? 0, sellingPrice: values.sellingPrice });
    }

    const stockWarnings = findSuspiciousProductStockEntries(stockEntriesToCheck);
    if (stockWarnings.length > 0 && productStockWarningSignature(stockWarnings) !== confirmedSignature) {
      setStockConfirmWarnings(stockWarnings);
      return;
    }
    setStockConfirmWarnings([]);

    setOpen(false);
    toast({ title: isEdit ? 'Updating Product...' : 'Adding Product...', description: `"${values.name}" is being ${isEdit ? 'updated' : 'added'}.` });

    const { images: imageFiles, quantityOnHand, supplierPricing, hasVariations: _hv, variations, handoverIndex, installmentPrice, isOnSale, salePrice, adsPrice, livePrice, assemblyRecipe, specs: rawSpecs, ...core } = values;
    const parentSpecs = normalizeProductSpecs(rawSpecs);
    const parentSpecsFields = buildSpecsDbFields(parentSpecs, actorName);
    const effectiveSupplierId = supplierPricing?.find((sp: any) => sp.supplierId)?.supplierId || null;

    try {
      if (isEdit && displayProduct) {
        let uploadedImageUrls: string[] = existingImages;
        if (imageFiles && imageFiles.length > 0) {
          const newUrls = await uploadImages(supabase, imageFiles);
          uploadedImageUrls = [...uploadedImageUrls, ...newUrls];
        }
        const removedImageUrls = (displayProduct.images || []).filter(url => !existingImages.includes(url));
        const idsToSyncForEmbeddings: string[] = [];
        if ((imageFiles && imageFiles.length > 0) || removedImageUrls.length > 0) {
          idsToSyncForEmbeddings.push(displayProduct.id);
        }

        let handoverNote = '';
        let handoverFailed = '';
        const stockChanged = editStockChanged;

        // Prices are only written by price managers, and every change is logged.
        const newPrices: Record<string, any> = {
          selling_price: core.sellingPrice, installment_price: installmentPrice ?? null,
          is_on_sale: isOnSale ?? false, sale_price: salePrice ?? null,
          ads_price: adsPrice ?? null, live_price: livePrice ?? null,
        };
        const oldPrices: Record<string, any> = {
          selling_price: displayProduct.sellingPrice ?? null, installment_price: displayProduct.installment_price ?? null,
          is_on_sale: displayProduct.is_on_sale ?? false, sale_price: displayProduct.sale_price ?? null,
          ads_price: (displayProduct as any).ads_price ?? null, live_price: (displayProduct as any).live_price ?? null,
        };
        // Compare as numbers so "250" vs 250 is not logged as a change (booleans compare as 0/1).
        const asComparable = (v: any) => (v == null ? null : Number(v));
        const changedPriceKeys = canEditPrices
          ? Object.keys(newPrices).filter(k => asComparable(newPrices[k]) !== asComparable(oldPrices[k]))
          : [];

        const specsChanged = JSON.stringify(parentSpecs) !== JSON.stringify(normalizeProductSpecs(displayProduct.specs));
        const { error } = await supabase.from('products').update({
          name: core.name, sku: finalSku, shelf_location: core.shelfLocation || null,
          description: core.description, category: core.categoryId,
          ...(specsChanged ? parentSpecsFields : {}),
          ...(canEditPrices ? newPrices : {}),
          images: uploadedImageUrls, supplier_pricing: supplierPricing || [],
          assembly_recipe: assemblyRecipe || [],
          ...(effectiveSupplierId ? { supplier_id: effectiveSupplierId } : {}),
          ...(displayProduct.parent_id && core.name !== displayProduct.name ? { variant_name: core.name } : {}),
        }).eq('id', displayProduct.id);
        if (error) throw error;

        // The chatbot reads each variant's specs: pass shared spec changes on to existing variants.
        if (specsChanged && displayProduct.children?.length) {
          for (const child of displayProduct.children) {
            const { error: childSpecsErr } = await supabase.from('products')
              .update(variantSpecsAfterFamilyChange(child.specs, parentSpecs, displayProduct.specs, actorName))
              .eq('id', child.id);
            if (childSpecsErr) throw childSpecsErr;
          }
        }

        if (changedPriceKeys.length > 0) {
          const { error: auditError } = await supabase.from('audit_logs').insert({
            table_name: 'products',
            record_id: displayProduct.id,
            user_id: userProfile?.id,
            user_email: userProfile?.email || 'Unknown',
            action: 'UPDATE',
            old_values: Object.fromEntries(changedPriceKeys.map(k => [k, oldPrices[k]])),
            new_values: Object.fromEntries(changedPriceKeys.map(k => [k, newPrices[k]])),
          });
          if (auditError) console.error('Failed to log price change:', auditError);
        }

        // If editing a parent product and supplier is known, propagate to child variants missing a supplier
        const resolvedParentSupplierId = effectiveSupplierId || displayProduct.supplier_id;
        if (displayProduct.children && displayProduct.children.length > 0 && resolvedParentSupplierId) {
          await supabase.from('products').update({ supplier_id: resolvedParentSupplierId })
            .eq('parent_id', displayProduct.id)
            .is('supplier_id', null);
        }

        if (stockChanged) {
          const stockRes = await fetch('/api/inventory/procurement/edit-unallocated-stock', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              productId: displayProduct.id,
              newUnallocatedStock: quantityOnHand ?? 0,
              reasonCode: 'Product Edit',
              notes: `Updated via Product Edit screen (${resolvedInitialShelfStock} -> ${quantityOnHand ?? 0})`,
              actorName,
            }),
          });
          if (!stockRes.ok) {
            const errBody = await stockRes.json().catch(() => ({}));
            throw new Error(errBody.error || 'Failed to update shelf stock');
          }
        }

        if (removedImageUrls.length > 0) await deleteImages(supabase, removedImageUrls);

        for (const child of displayProduct.children || []) {
          const remainingExisting = variantExistingImages[child.id] ?? (child.images || []);
          const pendingFiles = variantNewImages[child.id] || [];
          const removedVariantUrls = (child.images || []).filter(url => !remainingExisting.includes(url));
          if (pendingFiles.length === 0 && removedVariantUrls.length === 0) continue;

          let finalVariantImages = remainingExisting;
          if (pendingFiles.length > 0) {
            finalVariantImages = [...finalVariantImages, ...await uploadImages(supabase, pendingFiles)];
          }

          const { error: vImgErr } = await supabase.from('products').update({ images: finalVariantImages }).eq('id', child.id);
          if (vImgErr) throw vImgErr;
          idsToSyncForEmbeddings.push(child.id);

          if (removedVariantUrls.length > 0) await deleteImages(supabase, removedVariantUrls);
        }

        if (variations && variations.length > 0) {
          const newVariantIds: string[] = [];
          const variantSupplierId = effectiveSupplierId || displayProduct.supplier_id || null;
          for (let i = 0; i < variations.length; i++) {
            const v = variations[i];
            let varImages = [...uploadedImageUrls];
            if (v.images && v.images.length > 0) varImages = [...varImages, ...await uploadImages(supabase, v.images)];
            const vSku = v.sku?.trim() || `PRD-${Date.now().toString().slice(-6)}-${i}-${Math.floor(100 + Math.random() * 900)}`;
            const varSpecsFields = buildSpecsDbFields(
              mergeFamilyAndVariantSpecs(parentSpecs, { size: v.specSize, capacity: v.specCapacity }),
              actorName
            );
            const { data: newVar, error: varErr } = await supabase.from('products').insert({
              name: `${core.name} - ${v.nameSuffix}`, variant_name: v.nameSuffix, parent_id: displayProduct.id,
              sku: vSku, shelf_location: core.shelfLocation || null, description: core.description,
              ...varSpecsFields,
              category: core.categoryId, selling_price: v.sellingPrice,
              initial_unit_cost: v.unitCost ?? supplierPricing?.[0]?.unitCost ?? 0,
              supplier_id: variantSupplierId,
              supplier_pricing: supplierPricing || [], stock_level: v.quantityOnHand, images: varImages,
            }).select().single();
            if (varErr) throw varErr;
            newVariantIds.push(newVar.id);
            idsToSyncForEmbeddings.push(newVar.id);
            if (v.quantityOnHand > 0) {
              const cost = v.unitCost ?? supplierPricing?.[0]?.unitCost ?? 0;
              await supabase.from('inventory_movements').insert({ product_id: newVar.id, quantity_change: v.quantityOnHand, movement_type: 'initial_stock', timestamp: new Date().toISOString(), reason: 'Initial stock for new variation', supplier_name: supplierPricing?.[0]?.supplierName || 'Initial Stock', unit_cost: cost });
            }
          }

          // Record starting shelf_stock for new variations before handover moves parent pieces.
          await initNewProductsShelfStock(newVariantIds, actorName);

          // First variations on a plain product: it becomes a parent, so its
          // open orders, purchases and stock move to the chosen variation.
          if (hasNoChildren) {
            const idx = Math.min(handoverIndex ?? 0, newVariantIds.length - 1);
            const target = variations[idx];
            const res = await fetch('/api/products/handover', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ fromId: displayProduct.id, toId: newVariantIds[idx], actorName }),
            });
            const moved = await res.json().catch(() => ({}));
            if (!res.ok) {
              handoverFailed = `Variations were added, but open orders and stock are still on "${core.name}" (${moved.error || 'unknown error'}). Ask an admin to move them.`;
            } else if (moved.orderLines || moved.purchaseLines || moved.stock || moved.shelfStock) {
              handoverNote = ` Moved ${moved.orderLines} open order line(s), ${moved.purchaseLines} purchase line(s) and stock ${moved.stock} to "${target.nameSuffix}".`;
            }
          }
        }

        if (handoverFailed) {
          toast({ variant: 'destructive', title: 'History not moved', description: handoverFailed });
        } else {
          toast({ title: 'Product Updated', description: `${values.name} has been successfully updated.${handoverNote}` });
        }
        triggerImageEmbeddingSync(idsToSyncForEmbeddings);
        (props as EditProps).onSuccess?.();

      } else {
        let uploadedImageUrls: string[] = [];
        if (imageFiles && imageFiles.length > 0) uploadedImageUrls = await uploadImages(supabase, imageFiles);

        let parentProductId: string | null = null;
        const createdIdsForEmbeddings: string[] = [];
        const createdProductIds: string[] = [];
        if (values.hasVariations && variations && variations.length > 0) {
          const { data: parent, error: pErr } = await supabase.from('products').insert({
            name: core.name, sku: finalSku, shelf_location: core.shelfLocation || null,
            description: core.description, ...parentSpecsFields, category: core.categoryId, images: uploadedImageUrls,
            selling_price: 0, installment_price: null, stock_level: 0,
            supplier_id: effectiveSupplierId,
            supplier_pricing: supplierPricing || [],
          }).select().single();
          if (pErr) throw pErr;
          parentProductId = parent.id;
          createdProductIds.push(parent.id);
          if (uploadedImageUrls.length > 0) createdIdsForEmbeddings.push(parent.id);
          (props as CreateProps).onProductAdded?.({ id: parent.id, name: core.name });
        }

        const productsToCreate = values.hasVariations && variations && variations.length > 0
          ? variations.map((v, i) => ({ name: `${core.name} - ${v.nameSuffix}`, variant_name: v.nameSuffix, sku: v.sku?.trim() || `PRD-${Date.now().toString().slice(-6)}-${i}-${Math.floor(100 + Math.random() * 900)}`, sellingPrice: v.sellingPrice, unitCost: v.unitCost, quantityOnHand: v.quantityOnHand, specSize: v.specSize, specCapacity: v.specCapacity, imagesToUpload: v.images }))
          : [{ name: core.name, variant_name: null, sku: finalSku, sellingPrice: core.sellingPrice || 0, unitCost: undefined, quantityOnHand: quantityOnHand || 0, specSize: undefined, specCapacity: undefined, imagesToUpload: [] as File[] }];

        for (let i = 0; i < productsToCreate.length; i++) {
          const p = productsToCreate[i];
          let varImages = uploadedImageUrls;
          if (p.imagesToUpload && p.imagesToUpload.length > 0) varImages = await uploadImages(supabase, p.imagesToUpload as File[]);
          const itemSpecsFields = parentProductId
            ? buildSpecsDbFields(mergeFamilyAndVariantSpecs(parentSpecs, { size: p.specSize, capacity: p.specCapacity }), actorName)
            : parentSpecsFields;

          const { data: newProduct, error: insErr } = await supabase.from('products').insert({
            name: p.name, variant_name: p.variant_name, parent_id: parentProductId, sku: p.sku,
            shelf_location: core.shelfLocation || null, description: core.description, ...itemSpecsFields, category: core.categoryId,
            selling_price: p.sellingPrice, installment_price: installmentPrice ?? null,
            is_on_sale: parentProductId ? false : (isOnSale ?? false),
            sale_price: parentProductId ? null : (salePrice ?? null),
            ads_price: parentProductId ? null : (adsPrice ?? null),
            live_price: parentProductId ? null : (livePrice ?? null),
            initial_unit_cost: p.unitCost ?? supplierPricing?.[0]?.unitCost ?? 0,
            supplier_id: effectiveSupplierId,
            supplier_pricing: supplierPricing || [], stock_level: p.quantityOnHand, images: varImages,
          }).select().single();
          if (insErr) throw insErr;
          createdProductIds.push(newProduct.id);
          if (varImages.length > 0) createdIdsForEmbeddings.push(newProduct.id);

          if (i === 0 && !parentProductId) (props as CreateProps).onProductAdded?.({ id: newProduct.id, name: p.name });

          if (p.quantityOnHand > 0) {
            const cost = p.unitCost ?? supplierPricing?.[0]?.unitCost ?? 0;
            await supabase.from('inventory_movements').insert({ product_id: newProduct.id, quantity_change: p.quantityOnHand, movement_type: 'initial_stock', timestamp: new Date().toISOString(), reason: 'Initial stock for new product', supplier_name: supplierPricing?.[0]?.supplierName || 'Initial Stock', unit_cost: cost });
          }
        }

        await initNewProductsShelfStock(createdProductIds, actorName);
        triggerImageEmbeddingSync(createdIdsForEmbeddings);
        toast({ title: 'Product Added', description: `${productsToCreate.length > 1 ? `${productsToCreate.length} variations` : core.name} successfully added.` });
        form.reset();
        
      }
    } catch (error: any) {
      console.error('Product save error:', error);
      toast({ variant: 'destructive', title: isEdit ? 'Update Failed' : 'Save Failed', description: error.message || `Could not ${isEdit ? 'update' : 'create'} "${values.name}".` });
    }
  }

  const onSubmit = (values: ProductFormValues) => submitProduct(values);

  return { onSubmit, submitWithStockConfirmation: submitProduct };
}
