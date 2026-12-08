export const PRODUCT_STOCK_TYPO_THRESHOLD = 50;

export interface ProductStockCheckEntry {
  label: string;
  stock: number;
  sellingPrice?: number | null;
}

export interface ProductStockWarning {
  label: string;
  stock: number;
  sellingPrice: number;
  reason: string;
}

/**
 * Flags suspicious stock quantities when adding or editing a product —
 * especially when a selling price was accidentally typed into the Stock field
 * or when a large quantity (>= 50) is entered.
 */
export function findSuspiciousProductStockEntries(
  entries: ProductStockCheckEntry[]
): ProductStockWarning[] {
  const warnings: ProductStockWarning[] = [];

  for (const entry of entries) {
    if (!Number.isFinite(entry.stock) || entry.stock <= 0) continue;

    const qty = Math.round(entry.stock);
    const price = Number(entry.sellingPrice) || 0;
    const label = entry.label.trim() || 'Product';

    if (qty >= 10 && price > 0 && qty === Math.round(price)) {
      warnings.push({
        label,
        stock: qty,
        sellingPrice: price,
        reason: `${label}: stock (${qty} pcs) matches the selling price (₱${price}) — did you type the price into Stock?`,
      });
    } else if (qty >= PRODUCT_STOCK_TYPO_THRESHOLD && price <= 0) {
      warnings.push({
        label,
        stock: qty,
        sellingPrice: price,
        reason: `${label}: stock is ${qty} pcs while selling price is ₱0 — did you type the price into Stock?`,
      });
    } else if (qty >= PRODUCT_STOCK_TYPO_THRESHOLD) {
      warnings.push({
        label,
        stock: qty,
        sellingPrice: price,
        reason: `${label}: stock is ${qty} pcs (high quantity) — double-check before saving.`,
      });
    }
  }

  return warnings;
}

/** Deterministic key so changing any stock or price invalidates prior confirmation. */
export function productStockWarningSignature(warnings: ProductStockWarning[]): string {
  return warnings.map((w) => `${w.label}|${w.stock}|${w.sellingPrice}`).join(';;');
}
