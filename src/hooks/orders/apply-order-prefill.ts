import type { OrderFormValues } from '@/lib/schemas/order';
import type { OrderDialogEditItem } from './order-dialog-submit';
import type { OrderDialogPrefill } from '@/types/order-prefill.types';

/**
 * Merges Copilot item operations (`add`, `remove`, `set_qty`, `swap`) onto an existing
 * order's item list for pre-filling Edit Order.
 */
export function mergeEditOrderItemsWithPrefill(
  existingItems: OrderDialogEditItem[],
  prefill: OrderDialogPrefill
): OrderFormValues['orderItems'] {
  const result: OrderFormValues['orderItems'] = existingItems.map((item) => ({
    productId: item.productId,
    productName: item.productName || 'Unknown',
    quantity: item.quantity,
    costPriceAtSale: item.costPriceAtSale || 0,
    sellingPriceAtSale: item.sellingPriceAtSale || 0,
    discount: item.discount || 0,
    priceType: (item.priceType ?? null) as OrderFormValues['orderItems'][number]['priceType'],
    priceOverrideReason: item.priceOverrideReason ?? null,
    priceOverrideBy: item.priceOverrideBy ?? null,
  }));

  for (const opItem of prefill.items || []) {
    const op = opItem.op || 'add';
    if (op === 'remove') {
      const idx = result.findIndex((r) => r.productId === opItem.productId);
      if (idx >= 0) result.splice(idx, 1);
      continue;
    }
    if (op === 'swap' && opItem.replaceProductId) {
      const idx = result.findIndex((r) => r.productId === opItem.replaceProductId);
      if (idx >= 0) result.splice(idx, 1);
    }
    if (!opItem.productId) continue;
    const existingIdx = result.findIndex((r) => r.productId === opItem.productId);
    if (existingIdx >= 0) {
      result[existingIdx] = {
        ...result[existingIdx],
        quantity: op === 'set_qty' ? opItem.quantity : result[existingIdx].quantity + opItem.quantity,
      };
    } else {
      result.push({
        productId: opItem.productId,
        productName: opItem.productName,
        quantity: Math.max(1, opItem.quantity),
        costPriceAtSale: opItem.costPriceAtSale,
        sellingPriceAtSale: opItem.sellingPriceAtSale,
        discount: 0,
        priceType: opItem.priceType,
        priceOverrideReason: null,
        priceOverrideBy: null,
      });
    }
  }

  return result;
}
