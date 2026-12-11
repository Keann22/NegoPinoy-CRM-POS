import { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveOpenOrderIssues } from '@/lib/services/order-issues-service';
import { handleStockStatusTransition } from '@/lib/services/orders/order-update';
import type { ProductPhotoTarget } from '@/components/dashboard/product-photo-dialog';
import { cleanProductImages, resolveProductImages } from '@/lib/product-images';
import type { OrderItem, PickGroup, PickRow, ProductMemoryHint } from './types';
import { fetchProductMemoriesForPicker } from './pickerMemoryHelper';
import { usePickMarks } from './usePickMarks';
import { fetchPickDeferral } from '@/hooks/usePickSkips';
import { shortPhtDate } from '@/lib/shipping/ship-hold-rules';

export function usePickerData(
  supabase: SupabaseClient | null,
  toast: any,
  userProfile: any,
  setScannedOrderId: (id: string | null) => void,
  scannedOrderId: string | null
) {
  const [orderDetails, setOrderDetails] = useState<any>(null);
  const [orderItems, setOrderItems] = useState<OrderItem[]>([]);
  const [pickGroups, setPickGroups] = useState<PickGroup[]>([]);
  const marks = usePickMarks();
  const { outOfStockQty } = marks;
  const [productMemories, setProductMemories] = useState<Map<string, ProductMemoryHint>>(new Map());
  const [loading, setLoading] = useState(false);
  const [viewingPhotoItem, setViewingPhotoItem] = useState<ProductPhotoTarget>(null);

  const resetData = () => {
    setOrderDetails(null);
    setOrderItems([]);
    setPickGroups([]);
    marks.resetMarks();
    setProductMemories(new Map());
    setViewingPhotoItem(null);
  };

  const handleScanSuccess = async (orderId: string) => {
    if (!supabase) return;
    // Ships on a later date (owner, 2026-11-25): don't pick it yet, the shelf
    // pieces can go to other orders. The picker can still go ahead.
    const later = await fetchPickDeferral(orderId);
    if (later && !window.confirm(
      `This order ships on ${shortPhtDate(later.shipOn)}${later.note ? ` (${later.note})` : ''}.
`
      + `Don't pick it until ${shortPhtDate(later.pickFrom)}: other orders can use the stock.

`
      + 'Pick it anyway?'
    )) {
      setScannedOrderId(null);
      return;
    }
    setLoading(true);
    setScannedOrderId(orderId);
    resetData();

    try {
      const { data, error } = await supabase
        .from('orders')
        .select('id, status, customer_id, sales_person_name, customers(full_name), order_items(id, product_id, product_name, quantity, products(images, parent_id, assembly_recipe, stock_level))')
        .eq('id', orderId)
        .single();

      if (error) throw error;

      if (!data) {
        toast({ title: 'Order not found', description: 'Invalid QR code.', variant: 'destructive' });
        setScannedOrderId(null);
        return;
      }

      setOrderDetails(data);
      const rawItems = (data.order_items || []) as any[];

      const allComponentIds = new Set<string>();
      for (const item of rawItems) {
        const recipe = Array.isArray(item.products?.assembly_recipe) ? item.products.assembly_recipe : [];
        for (const comp of recipe) {
          const compId = comp.productId || comp.component_id;
          if (compId) allComponentIds.add(compId);
        }
      }

      const nameMap = new Map<string, string>();
      let compProductsList: any[] = [];
      if (allComponentIds.size > 0) {
        const { data: compProducts } = await supabase
          .from('products')
          .select('id, name, variant_name, stock_level, images, parent_id')
          .in('id', Array.from(allComponentIds));
        compProductsList = compProducts || [];
        for (const p of compProductsList) {
          const display = p.variant_name && !p.name?.includes(p.variant_name)
            ? `${p.name} [${p.variant_name}]`
            : p.name;
          nameMap.set(p.id, display);
        }
      }

      // Fetch parent images for variants that don't have their own photos.
      const missingParentIds = new Set<string>();
      for (const item of rawItems) {
        if (cleanProductImages(item.products?.images).length === 0 && item.products?.parent_id) {
          missingParentIds.add(String(item.products.parent_id));
        }
      }
      for (const p of compProductsList) {
        if (cleanProductImages(p.images).length === 0 && p.parent_id) {
          missingParentIds.add(String(p.parent_id));
        }
      }
      const parentImagesMap = new Map<string, string[]>();
      if (missingParentIds.size > 0) {
        const { data: parentProducts } = await supabase
          .from('products')
          .select('id, images')
          .in('id', Array.from(missingParentIds));
        for (const parent of parentProducts || []) {
          parentImagesMap.set(String(parent.id), cleanProductImages(parent.images));
        }
      }

      const compImagesMap = new Map<string, string[]>();
      for (const p of compProductsList) {
        compImagesMap.set(
          String(p.id),
          resolveProductImages(p.images, p.parent_id ? parentImagesMap.get(String(p.parent_id)) : null)
        );
      }

      const itemImagesOf = (item: any): string[] =>
        resolveProductImages(
          item.products?.images,
          item.products?.parent_id ? parentImagesMap.get(String(item.products.parent_id)) : null
        );

      const items = rawItems.map((item: any) => ({
        id: item.id,
        product_id: item.product_id,
        product_name: item.product_name,
        quantity: item.quantity,
        images: itemImagesOf(item),
      }));
      setOrderItems(items);

      const groups: PickGroup[] = rawItems.map((item: any) => {
        const groupImages = itemImagesOf(item);
        const recipe = Array.isArray(item.products?.assembly_recipe) ? item.products.assembly_recipe : [];
        if (recipe.length > 0) {
          const rows: PickRow[] = recipe.map((comp: any) => {
            const compId = comp.productId || comp.component_id;
            const compQty = (comp.quantity || 1) * item.quantity;
            return {
              key: `${item.id}::${compId}`,
              orderItemId: item.id,
              productId: compId,
              productName: comp.productName || nameMap.get(compId) || 'Component',
              quantity: compQty,
              isComponent: true,
              setName: item.product_name,
              images: compImagesMap.get(String(compId)) ?? null,
            };
          });
          return {
            orderItemId: item.id,
            productName: item.product_name,
            quantity: item.quantity,
            images: groupImages,
            isSet: true,
            rows,
          };
        }
        return {
          orderItemId: item.id,
          productName: item.product_name,
          quantity: item.quantity,
          images: groupImages,
          isSet: false,
          rows: [{
            key: item.id,
            orderItemId: item.id,
            productId: item.product_id,
            productName: item.product_name,
            quantity: item.quantity,
            isComponent: false,
            images: groupImages,
          }],
        };
      });
      setPickGroups(groups);

      // Collect all product IDs to query verified memory and stock
      const allProductIds = Array.from(new Set([
        ...rawItems.map((i: any) => i.product_id).filter(Boolean),
        ...Array.from(allComponentIds)
      ]));

      const stockMap = new Map<string, number>();
      for (const item of rawItems) {
        if (item.product_id && item.products?.stock_level !== undefined) {
          stockMap.set(item.product_id, item.products.stock_level);
        }
      }
      for (const comp of compProductsList) {
        if (comp.id && comp.stock_level !== undefined) {
          stockMap.set(comp.id, comp.stock_level);
        }
      }

      const memoryMap = await fetchProductMemoriesForPicker(supabase, allProductIds, stockMap);
      setProductMemories(memoryMap);

      // Pre-populate any existing out-of-stock issues so the picker doesn't
      // accidentally resolve them by forgetting to re-flag them.
      const { data: existingIssues } = await supabase
        .from('order_issues')
        .select('product_id, out_of_stock_qty')
        .eq('order_id', orderId)
        .eq('status', 'open');

      const nextQty = new Map<string, number>();

      if (existingIssues && existingIssues.length > 0) {
        const flatRows = groups.flatMap((g: PickGroup) => g.rows);
        for (const issue of existingIssues) {
          const matchingRow = flatRows.find((r: PickRow) => r.productId === issue.product_id);
          if (matchingRow) {
            nextQty.set(matchingRow.key, issue.out_of_stock_qty);
          }
        }
      }
      marks.preloadOutOfStock(nextQty);

      if (['Picked', 'Picked (with issue)', 'Photo', 'Packed', 'For Shipping', 'For Pick-up'].includes(data.status)) {
        toast({
          title: 'Already Picked',
          description: `This order is marked as ${data.status}.`,
          variant: 'default'
        });
      }

    } catch (err) {
      console.error(err);
      toast({ title: 'Error', description: 'Failed to fetch order details.', variant: 'destructive' });
      setScannedOrderId(null);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmitPicking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !scannedOrderId) return;

    const unmarked = marks.unmarkedRows(pickGroups.flatMap(g => g.rows));
    if (unmarked.length > 0) {
      toast({
        title: `${unmarked.length} item${unmarked.length === 1 ? '' : 's'} not checked yet`,
        description: 'Mark every item as Found or OS before submitting.',
        variant: 'destructive',
      });
      return;
    }

    setLoading(true);

    try {
      const flatRows = pickGroups.flatMap(g => g.rows);
      const flaggedRows = flatRows.filter(r => outOfStockQty.has(r.key));
      const hasIssues = flaggedRows.length > 0;
      const newStatus = hasIssues ? 'Picked (with issue)' : 'Picked';

      // Only if the order is still as it was when opened: another phone may have finished
      // it (Find by product) or someone else submitted it meanwhile (2026-12-12).
      let statusUpdate = supabase.from('orders').update({ status: newStatus }).eq('id', scannedOrderId);
      if (orderDetails?.status) statusUpdate = statusUpdate.eq('status', orderDetails.status);
      const { data: updatedRows, error: orderError } = await statusUpdate.select('id');

      if (orderError) throw orderError;
      if (!updatedRows || updatedRows.length === 0) {
        toast({
          title: 'This order was just picked on another phone',
          description: 'Nothing was saved. Reload the order and check what is left.',
          variant: 'destructive',
        });
        return;
      }

      await handleStockStatusTransition(supabase, scannedOrderId, orderDetails?.status, newStatus);

      const userName = userProfile ? `${userProfile.firstName} ${userProfile.lastName}`.trim() : 'Unknown Staff';

      await resolveOpenOrderIssues(supabase, scannedOrderId, userName, !hasIssues);

      const itemSnapshot = orderItems.map(item => ({
        id: item.id,
        product_id: item.product_id,
        product_name: item.product_name,
        quantity: item.quantity
      }));
      await supabase.from('order_logs').insert({
        order_id: scannedOrderId,
        status: newStatus,
        user_name: userName,
        snapshot_data: { items: itemSnapshot }
      });

      // Pieces taken from Unit 2 lower its number too (it can't hold more than the whole shelf).
      const foundProductIds = Array.from(new Set(flatRows.filter(r => marks.foundKeys.has(r.key) || outOfStockQty.has(r.key)).map(r => r.productId)));
      fetch('/api/picker/shelf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ syncUnit2: true, productIds: foundProductIds, orderId: scannedOrderId })
      }).catch(err => console.error('Unit 2 sync failed:', err));

      if (hasIssues) {
        const missingQtyFor = (r: PickRow) => outOfStockQty.get(r.key) ?? r.quantity;

        const flaggedOrderItemIds = Array.from(new Set(flaggedRows.map(r => r.orderItemId).filter(Boolean)));
        if (flaggedOrderItemIds.length > 0) {
          await supabase
            .from('order_items')
            .update({ is_packed: false })
            .in('id', flaggedOrderItemIds);
        }

        const issuesToInsert = flaggedRows.map(r => ({
          order_id: scannedOrderId,
          product_id: r.productId,
          status: 'open',
          reported_by_name: userName,
          out_of_stock_qty: missingQtyFor(r)
        }));

        const procurementRequests = flaggedRows.map(r => ({
          productId: r.productId,
          requestedQty: missingQtyFor(r),
          orderId: scannedOrderId
        }));

        const { data: insertedIssues, error: issuesErr } = await supabase
          .from('order_issues')
          .insert(issuesToInsert)
          .select('id');

        if (issuesErr) console.error("Error inserting order issues:", issuesErr);

        if (insertedIssues && insertedIssues.length > 0) {
          const initialMessages = insertedIssues.map((issue, idx) => {
            const r = flaggedRows[idx];
            const missingQty = missingQtyFor(r);
            const qtyNote = missingQty < r.quantity
              ? ` (${missingQty} of ${r.quantity} units)`
              : '';
            const label = r.isComponent
              ? `${r.productName} (part of set ${r.setName})`
              : r.productName;
            return {
              issue_id: issue.id,
              sender_role: 'picker',
              sender_name: userName,
              message: `Picker reported ${label} as out of stock${qtyNote}.`
            };
          });

          const { error: msgErr } = await supabase
            .from('order_issue_messages')
            .insert(initialMessages);

          if (msgErr) console.error("Error inserting issue messages:", msgErr);
        }

        const procRes = await fetch('/api/inventory/procurement-request', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ requests: procurementRequests, requestedByName: userName })
        });
        if (!procRes.ok) {
          const procErr = await procRes.json().catch(() => ({}));
          console.error('Failed to create procurement draft:', procErr.error || procRes.statusText);
          toast({
            title: 'Warning',
            description: 'Issue reported, but the procurement request failed to save. Please notify management.',
            variant: 'destructive'
          });
        }

        const hasWholeItemShortage = flaggedRows.some(r => !r.isComponent);
        if (hasWholeItemShortage && orderDetails?.sales_person_name) {
          await supabase.from('notifications').insert({
            sales_person_name: orderDetails.sales_person_name,
            title: 'Order Issue Reported',
            message: `Order #${scannedOrderId.substring(0, 7).toUpperCase()} has out-of-stock items reported by ${userName}.`,
            link: '/dashboard'
          });
        }
      }

      toast({
        title: 'Success!',
        description: `Order marked as ${newStatus}.`,
        variant: 'default'
      });

      setScannedOrderId(null);
      resetData();

    } catch (err) {
      console.error(err);
      toast({ title: 'Error', description: 'Failed to submit picking result.', variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  return {
    orderDetails,
    orderItems,
    pickGroups,
    outOfStockQty,
    qtyDrafts: marks.qtyDrafts,
    foundKeys: marks.foundKeys,
    productMemories,
    loading,
    viewingPhotoItem,
    setViewingPhotoItem,
    handleScanSuccess,
    markFound: marks.markFound,
    markOutOfStock: marks.markOutOfStock,
    unmarkedRows: marks.unmarkedRows,
    handleQtyDraftChange: marks.handleQtyDraftChange,
    commitOutOfStockQty: marks.commitOutOfStockQty,
    handleSubmitPicking
  };
}
