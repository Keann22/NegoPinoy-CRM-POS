/**
 * Builds a bounded, anti-hallucination reference vocabulary block for Gemini
 * Vision receipt OCR using a supplier's remembered shorthand aliases and
 * known product codes/names.
 */

export interface ReceiptOcrHints {
  aliases?: string[];
  products?: { code?: string | null; sku?: string | null; name: string }[];
}

export const MAX_ALIAS_HINTS = 80;
export const MAX_PRODUCT_HINTS = 120;
export const MAX_HINT_ENTRY_CHARS = 60;
export const MAX_HINT_BLOCK_CHARS = 4500;
export const MAX_ALIAS_SECTION_CHARS = 1800;

// Auto-generated internal SKUs (e.g. PRD-123456-789) never appear on supplier paper receipts.
const AUTO_SKU_RE = /^PRD-\d{4,}-\d+/i;

/** Strip control characters, collapse whitespace, and cap entry length. */
export function cleanHintEntry(value: string | null | undefined): string {
  return String(value || '')
    .replace(/[\x00-\x1f\x7f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_HINT_ENTRY_CHARS)
    .trim();
}

function appendEntriesWithinBudget(
  prefix: string,
  entries: string[],
  remainingChars: number,
): string {
  if (entries.length === 0 || remainingChars <= prefix.length + 2) return '';
  const kept: string[] = [];
  let used = prefix.length;
  for (const entry of entries) {
    const sepLen = kept.length > 0 ? 2 : 0; // '; '
    if (used + sepLen + entry.length > remainingChars) break;
    kept.push(entry);
    used += sepLen + entry.length;
  }
  return kept.length > 0 ? `${prefix}${kept.join('; ')}` : '';
}

/**
 * Formats supplier-scoped disambiguation hints for Gemini Vision.
 * Returns `''` when no usable aliases or products exist.
 */
export function buildReceiptHintBlock(hints?: ReceiptOcrHints): string {
  if (!hints) return '';

  const aliasSeen = new Set<string>();
  const aliases: string[] = [];
  for (const raw of hints.aliases || []) {
    const cleaned = cleanHintEntry(raw);
    if (cleaned.length < 2) continue;
    const lower = cleaned.toLowerCase();
    if (aliasSeen.has(lower)) continue;
    aliasSeen.add(lower);
    aliases.push(cleaned);
    if (aliases.length >= MAX_ALIAS_HINTS) break;
  }

  const withSupplierCode: { code: string; name: string }[] = [];
  const withCustomSku: { code: string; name: string }[] = [];
  const withoutCode: { code: string; name: string }[] = [];
  for (const raw of hints.products || []) {
    const rawCode = cleanHintEntry(raw?.code);
    const rawSku = cleanHintEntry(raw?.sku);
    const supplierCode = rawCode && !AUTO_SKU_RE.test(rawCode) ? rawCode : '';
    const customSku = !supplierCode && rawSku && !AUTO_SKU_RE.test(rawSku) ? rawSku : '';
    const name = cleanHintEntry(raw?.name);
    if (!supplierCode && !customSku && !name) continue;
    if (supplierCode) withSupplierCode.push({ code: supplierCode, name });
    else if (customSku) withCustomSku.push({ code: customSku, name });
    else withoutCode.push({ code: '', name });
  }

  const prodSeen = new Set<string>();
  const products: string[] = [];
  for (const item of [...withSupplierCode, ...withCustomSku, ...withoutCode]) {
    let entry: string;
    if (item.code && item.name) {
      entry = item.name.toLowerCase().includes(item.code.toLowerCase())
        ? item.name
        : `${item.code} (${item.name})`;
    } else {
      entry = item.code || item.name;
    }
    entry = cleanHintEntry(entry);
    if (!entry) continue;
    const lower = entry.toLowerCase();
    if (prodSeen.has(lower)) continue;
    prodSeen.add(lower);
    products.push(entry);
    if (products.length >= MAX_PRODUCT_HINTS) break;
  }

  if (aliases.length === 0 && products.length === 0) return '';

  const header =
    'REFERENCE VOCABULARY FOR THIS SUPPLIER (disambiguation hints ONLY — use to decipher blurry, ' +
    'handwritten, or ambiguous letters visibly written on the receipt, such as O vs 0, I vs 1 vs l, ' +
    'S vs 5, or the spelling of supplier shorthand words). ' +
    'STRICT RULES: Never add or invent items that are not written on the receipt. ' +
    'Never change a clearly legible word, number, size, quantity, price, or color to match this list. ' +
    'Never change a letter of a product code or model number to make it match this list: one supplier ' +
    'sells different items whose codes differ by one letter (e.g. CYG vs CYX). If a code letter is ' +
    'unclear, write what you see. ' +
    'Preserve the exact numbers, sizes, and colors written on the receipt.';

  const sections: string[] = [header];
  let remaining = MAX_HINT_BLOCK_CHARS - header.length;

  const aliasBudget = products.length > 0 ? Math.min(remaining, MAX_ALIAS_SECTION_CHARS) : remaining;
  const aliasLine = appendEntriesWithinBudget('\nKnown receipt shorthand: ', aliases, aliasBudget);
  if (aliasLine) {
    sections.push(aliasLine);
    remaining -= aliasLine.length;
  }

  const productLine = appendEntriesWithinBudget('\nKnown supplier codes & items: ', products, remaining);
  if (productLine) {
    sections.push(productLine);
  }

  return sections.length > 1 ? sections.join('') : '';
}
