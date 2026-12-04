import type { ProductSpecs } from '@/types';

export const STOVE_OPTIONS = ['Induction', 'Gas', 'Electric', 'Charcoal', 'N/A'] as const;

const SPEC_KEYS: Array<keyof ProductSpecs> = [
  'size',
  'capacity',
  'material',
  'stove',
  'includes',
  'bestFor',
  'notes',
];

/** Trims each spec field, drops empty strings, and returns null if all fields are blank. */
export function normalizeProductSpecs(raw: unknown): ProductSpecs | null {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Record<string, unknown>;
  const out: ProductSpecs = {};
  let hasAny = false;
  for (const key of SPEC_KEYS) {
    const val = typeof src[key] === 'string' ? src[key].trim() : '';
    if (val) {
      out[key] = val;
      hasAny = true;
    }
  }
  return hasAny ? out : null;
}

export function hasProductSpecs(specs: unknown): boolean {
  return Boolean(normalizeProductSpecs(specs));
}

/**
 * Merges shared family specs (material, stove, bestFor, notes, plus defaults)
 * with variant-specific overrides (size, capacity, includes, etc.).
 */
export function mergeFamilyAndVariantSpecs(
  parentSpecs: ProductSpecs | null | undefined,
  variantSpecs: ProductSpecs | null | undefined
): ProductSpecs | null {
  const parent = normalizeProductSpecs(parentSpecs) || {};
  const variant = normalizeProductSpecs(variantSpecs) || {};
  return normalizeProductSpecs({
    size: variant.size || parent.size,
    capacity: variant.capacity || parent.capacity,
    material: variant.material || parent.material,
    stove: variant.stove || parent.stove,
    includes: variant.includes || parent.includes,
    bestFor: variant.bestFor || parent.bestFor,
    notes: variant.notes || parent.notes,
  });
}

/**
 * The variant's own values: fields that differ from the family's (old) shared specs.
 * Saved variant specs are already merged with the shared ones, so without this a
 * shared value copied onto a variant would win over a later change to the shared field.
 */
export function variantOwnSpecs(
  variantSpecs: ProductSpecs | null | undefined,
  parentSpecs: ProductSpecs | null | undefined
): ProductSpecs {
  const variant = normalizeProductSpecs(variantSpecs) || {};
  const parent = normalizeProductSpecs(parentSpecs) || {};
  const own: ProductSpecs = {};
  for (const key of SPEC_KEYS) {
    if (variant[key] && variant[key] !== parent[key]) own[key] = variant[key];
  }
  return own;
}

const NON_INDUCTION_STOVES = new Set(['gas', 'electric', 'charcoal', 'n/a', 'na', 'none']);

/** Infers `is_induction_ready` from the free-text stove field, or null when unspecified. */
export function inferInductionReady(stove: string | null | undefined): boolean | null {
  if (!stove) return null;
  const s = stove.trim();
  if (!s) return null;
  if (/\b(non[- ]?induction|not\s+induction|no\s+induction|hindi\s+induction)\b/i.test(s)) {
    return false;
  }
  if (/\binduction\b/i.test(s)) return true;
  // Only the stove chips other than Induction (e.g. "Gas, Electric"): not induction-ready.
  const tokens = s.replace(/\bn\/a\b/gi, 'na').split(/[,/|]+/).map((t) => t.trim().toLowerCase()).filter(Boolean);
  if (tokens.length > 0 && tokens.every((t) => NON_INDUCTION_STOVES.has(t))) return false;
  return null;
}

/** Builds DB columns for saving specs on `products` (keeps `useProductSubmit` concise). */
export function buildSpecsDbFields(
  rawSpecs: unknown,
  actorName: string
): {
  specs: ProductSpecs | null;
  specs_updated_at: string | null;
  specs_updated_by: string | null;
  is_induction_ready?: boolean;
} {
  const specs = normalizeProductSpecs(rawSpecs);
  if (!specs) {
    return { specs: null, specs_updated_at: null, specs_updated_by: null };
  }
  const induction = inferInductionReady(specs.stove);
  return {
    specs,
    specs_updated_at: new Date().toISOString(),
    specs_updated_by: actorName,
    ...(induction !== null ? { is_induction_ready: induction } : {}),
  };
}

/**
 * DB fields for an existing variant after its family's shared specs changed:
 * the variant keeps its own values and takes the new shared ones.
 */
export function variantSpecsAfterFamilyChange(
  variantSpecs: ProductSpecs | null | undefined,
  newParentSpecs: ProductSpecs | null | undefined,
  oldParentSpecs: ProductSpecs | null | undefined,
  actorName: string
): ReturnType<typeof buildSpecsDbFields> {
  return buildSpecsDbFields(
    mergeFamilyAndVariantSpecs(newParentSpecs, variantOwnSpecs(variantSpecs, oldParentSpecs)),
    actorName
  );
}

/** Compact 1-line summary read by the Sales Chatbot and previewed in the UI. */
export function formatProductSpecsLine(rawSpecs: unknown): string | null {
  const s = normalizeProductSpecs(rawSpecs);
  if (!s) return null;
  const parts = [
    s.size ? `Size=${s.size}` : null,
    s.capacity ? `Cap=${s.capacity}` : null,
    s.material ? `Mat=${s.material}` : null,
    s.stove ? `Stove=${s.stove}` : null,
    s.includes ? `Includes=${s.includes}` : null,
    s.bestFor ? `BestFor=${s.bestFor}` : null,
    s.notes ? `Notes=${s.notes}` : null,
  ].filter(Boolean);
  if (!parts.length) return null;
  return `SPECS: ${parts.join(' | ')}`.slice(0, 320);
}

export interface CategorySpecGuide {
  hint: string;
  placeholders: Partial<Record<keyof ProductSpecs, string>>;
}

/** Contextual guidance telling staff what measurements buyers ask for most. */
export function getCategorySpecGuide(
  category?: string | null,
  productName?: string | null
): CategorySpecGuide {
  const hay = `${category || ''} ${productName || ''}`.toLowerCase();

  if (/\b(rice\s*barrel|canister|food\s*warmer|chafing|storage|organizer|box)\b/i.test(hay)) {
    return {
      hint: 'Measure diameter x height (or L x W x H), capacity (kg / L), material/seal, and whether it can be used for cooking.',
      placeholders: {
        size: 'e.g., 34cm dia x 36cm H (or 50x28x55cm)',
        capacity: 'e.g., 25kg rice (half cavan)',
        material: 'e.g., Food-grade stainless steel, airtight lock',
        stove: 'e.g., Gas, Induction (or N/A)',
        includes: 'e.g., Airtight locking lid',
        bestFor: 'e.g., Family of 4-6 / sari-sari store',
        notes: 'e.g., Safe from insects & moisture; stackable',
      },
    };
  }

  if (/\b(wok|stock\s*pot|steamer|casserole|cookware|pan|kaldero|kawali|pressure\s*cooker)\b/i.test(hay)) {
    return {
      hint: 'Record diameter x depth/height, liter/kg capacity, steel grade (e.g. SUS304), stove compatibility, and lid/layers.',
      placeholders: {
        size: 'e.g., 34cm dia x 10cm depth (38cm H)',
        capacity: 'e.g., 6L (3.5kg meat) / 5-8 pax',
        material: 'e.g., SUS304 stainless steel, extra thick',
        stove: 'e.g., Induction, Gas, Electric',
        includes: 'e.g., Tempered glass lid, 2 steamer trays',
        bestFor: 'e.g., Daily home cooking / carinderya',
        notes: 'e.g., 3 safety valves; double-ear handles',
      },
    };
  }

  if (/\b(bowl|tray|drainer|cutting\s*board|strainer|colander|basin|utensil|sandok|spoon|fork|knife|peeler)\b/i.test(hay)) {
    return {
      hint: 'Record cm dimensions (strainer vs tray or L x W), thickness/steel grade, and exact piece count included.',
      placeholders: {
        size: 'e.g., 37.5cm strainer / 36cm tray (or 28x40cm)',
        capacity: 'e.g., Fits 1.5kg fried chicken / 6 pcs set',
        material: 'e.g., SUS304 food-grade stainless steel',
        stove: 'N/A',
        includes: 'e.g., Strainer basket + catch tray',
        bestFor: 'e.g., Meal prep, baking, crispy frying',
        notes: 'e.g., Raised feet; anti-slip; dishwasher-safe',
      },
    };
  }

  if (/\b(processor|cooker|solar|light|fan|blender|appliance|watt|electric)\b/i.test(hay)) {
    return {
      hint: 'Include capacity/length, wattage or solar runtime, bowl/body material, waterproof rating, and included attachments.',
      placeholders: {
        size: 'e.g., 12m wire / 25cm x 20cm',
        capacity: 'e.g., 2L bowl / 30 LEDs',
        material: 'e.g., Thick glass bowl / IP65 waterproof',
        stove: 'e.g., Electric 220V (or Solar)',
        includes: 'e.g., 4-blade S-type cutter, lid, manual',
        bestFor: 'e.g., Meat grinding, outdoor garden',
        notes: 'e.g., 300W; 8-10 hrs lighting after full charge',
      },
    };
  }

  return {
    hint: 'Add dimensions, capacity, material, stove compatibility (if cookware), and what is included in the package.',
    placeholders: {
      size: 'e.g., 34cm x 20cm (L x W x H)',
      capacity: 'e.g., 25kg / 6L / 100ml',
      material: 'e.g., SUS304 stainless steel / heavy-duty PP',
      stove: 'e.g., Induction, Gas, or N/A',
      includes: 'e.g., Lid, tray, rack, 6 pcs/set',
      bestFor: 'e.g., Home kitchen / small negosyo',
      notes: 'e.g., Key detail customers often ask',
    },
  };
}
