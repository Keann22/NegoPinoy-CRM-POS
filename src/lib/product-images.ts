/**
 * Pure product image helpers usable from both server services and client components.
 */

/**
 * Normalizes a product's image URL list: trims non-empty strings, excludes
 * placeholder URLs (`placehold.co`), and deduplicates preserving order.
 */
export function cleanProductImages(images?: readonly string[] | null): string[] {
  if (!Array.isArray(images) || images.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of images) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (trimmed.toLowerCase().includes('placehold.co')) continue;
    if (seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

/**
 * Resolves a product's effective image URLs, falling back to its parent
 * product's images when the variant itself has no valid photos.
 */
export function resolveProductImages(
  ownImages?: readonly string[] | null,
  parentImages?: readonly string[] | null
): string[] {
  const own = cleanProductImages(ownImages);
  if (own.length > 0) return own;
  return cleanProductImages(parentImages);
}
