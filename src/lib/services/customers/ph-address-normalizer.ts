import { OUR_GCASH_NUMBERS } from '@/lib/services/payments/payment-ref-utils';

const OWN_SET = new Set<string>(OUR_GCASH_NUMBERS);

/**
 * Normalizes any Philippine mobile format (+63, 0063, 63, 09, 9XX, with spaces/dashes/dots/parens)
 * to its canonical 10-digit `9XXXXXXXXX` form. Returns `''` if invalid or one of NegoPinoy's own GCash numbers.
 */
export function normalizePhMobile(raw: string | null | undefined): string {
  if (!raw) return '';
  const digits = raw.replace(/\D/g, '');
  let norm = '';
  if (/^00639\d{9}$/.test(digits)) {
    norm = digits.slice(4);
  } else if (/^639\d{9}$/.test(digits)) {
    norm = digits.slice(2);
  } else if (/^09\d{9}$/.test(digits)) {
    norm = digits.slice(1);
  } else if (/^9\d{9}$/.test(digits)) {
    norm = digits;
  } else {
    return '';
  }
  return OWN_SET.has(norm) ? '' : norm;
}

/**
 * Extracts all standalone PH mobile numbers from free text, ignoring 13-digit GCash refs,
 * tracking numbers, and NegoPinoy's own GCash numbers.
 */
export function extractPhMobilesFromText(text: string | null | undefined): string[] {
  if (!text) return [];
  const pattern = /(?<!\d)(?:\+?63|0063|0)?[\s\-.\(]*9\d{2}[\s\-.\)]*\d{3}[\s\-.\)]*\d{4}(?!\d)/g;
  const found = new Set<string>();
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const norm = normalizePhMobile(match[0]);
    if (norm) found.add(norm);
  }
  return Array.from(found);
}

/** Lowercases, folds diacritics (ñ -> n), strips punctuation, and collapses whitespace. */
export function normalizePhText(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const NAME_HONORIFICS = new Set([
  'maam', 'mam', 'sir', 'ms', 'mrs', 'mr', 'miss', 'ate', 'kuya', 'dr', 'engr', 'atty',
]);

export interface ParsedNameTokens {
  firstTokens: string[];
  surname: string;
  allTokens: string[];
}

export function extractNameTokens(fullName: string | null | undefined): ParsedNameTokens {
  const norm = normalizePhText(fullName);
  if (!norm || norm.startsWith('customer ')) {
    return { firstTokens: [], surname: '', allTokens: [] };
  }
  const expanded = norm.replace(/\bma\b/g, 'maria');
  const rawTokens = expanded
    .split(' ')
    .filter((t) => t.length > 0 && !NAME_HONORIFICS.has(t));

  // Drop single-letter middle initials (except if that's the only token)
  const filtered = rawTokens.filter((t, idx) => t.length >= 2 || idx === 0 || idx === rawTokens.length - 1);
  if (filtered.length === 0) return { firstTokens: [], surname: '', allTokens: [] };
  if (filtered.length === 1) {
    return { firstTokens: filtered, surname: '', allTokens: filtered };
  }
  const surname = filtered[filtered.length - 1];
  const firstTokens = filtered.slice(0, -1).filter((t) => t.length >= 2);
  return {
    firstTokens,
    surname,
    allTokens: Array.from(new Set([...firstTokens, surname])),
  };
}

const ADDRESS_SHORTHAND: Array<[RegExp, string]> = [
  [/\bbrgy\.?\b/g, 'barangay'],
  [/\bbgy\.?\b/g, 'barangay'],
  [/\bprk\.?\b/g, 'purok'],
  [/\bsubd\.?\b/g, 'subdivision'],
  [/\bvill\.?\b/g, 'village'],
  [/\bvil\.?\b/g, 'village'],
  [/\bblk\.?\b/g, 'block'],
  [/\bph\.?\b/g, 'phase'],
  [/\bpob\.?\b/g, 'poblacion'],
  [/\bsta\.?\b/g, 'santa'],
  [/\bsto\.?\b/g, 'santo'],
  [/\bave\.?\b/g, 'avenue'],
  [/\bst\.?\b/g, 'street'],
  [/\bqc\b/g, 'quezon city'],
  [/\bmla\b/g, 'manila'],
  [/\bncr\b/g, 'metro manila'],
];

const ADDRESS_STOPWORDS = new Set([
  'street', 'road', 'rd', 'avenue', 'drive', 'dr', 'lane', 'ln', 'ext', 'extension',
  'purok', 'sitio', 'barangay', 'poblacion', 'zone', 'district', 'phase', 'block', 'lot',
  'subdivision', 'village', 'compound', 'building', 'bldg', 'floor', 'unit', 'house',
  'room', 'corner', 'cor', 'near', 'beside', 'front', 'back', 'across', 'city',
  'municipality', 'province', 'region', 'philippines', 'metro', 'manila',
  'the', 'and', 'of', 'in', 'at', 'sa', 'po', 'ng', 'na',
]);

export function normalizePhAddressText(raw: string | null | undefined): string {
  let text = normalizePhText(raw);
  if (!text) return '';
  for (const [re, rep] of ADDRESS_SHORTHAND) {
    text = text.replace(re, rep);
  }
  return text.replace(/\s+/g, ' ').trim();
}

export interface DecomposedPhAddress {
  province: string;
  cityAliases: string[];
  barangay: string;
  streetTokens: string[];
  streetPhrases: string[];
  postalCode: string;
}

export function decomposePhAddress(input: {
  province?: string | null;
  city?: string | null;
  barangay?: string | null;
  street_address?: string | null;
  postal_code?: string | null;
  address_line?: string | null;
}): DecomposedPhAddress {
  const province = normalizePhAddressText(input.province).replace(/\bprovince\b/g, '').trim();

  const rawCity = normalizePhAddressText(input.city);
  const cityCore = rawCity.replace(/\bcity of\b/g, '').replace(/\bcity\b/g, '').trim();
  const cityAliases = Array.from(
    new Set([rawCity, cityCore].filter((c) => c.length >= 3))
  );

  const rawBrgy = normalizePhAddressText(input.barangay)
    .replace(/\bbarangay\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  const streetSource = normalizePhAddressText(input.street_address || input.address_line || '');
  const streetPhrases: string[] = [];
  const phraseMatches = streetSource.match(/\b(?:purok|block|lot|phase|zone)\s+\d+[a-z]?\b/g);
  if (phraseMatches) {
    for (const p of phraseMatches) streetPhrases.push(p);
  }

  const cityAndBrgyWords = new Set(
    [province, ...cityAliases, rawBrgy].join(' ').split(' ').filter(Boolean)
  );
  const streetTokens = Array.from(
    new Set(
      streetSource
        .split(' ')
        .filter(
          (t) =>
            t.length >= 3 &&
            !/^\d+$/.test(t) &&
            !ADDRESS_STOPWORDS.has(t) &&
            !cityAndBrgyWords.has(t)
        )
    )
  );

  const postalMatch = (input.postal_code || input.address_line || '').match(/\b(\d{4})\b/);
  const postalCode = postalMatch ? postalMatch[1] : '';

  return {
    province,
    cityAliases,
    barangay: rawBrgy.length >= 3 ? rawBrgy : '',
    streetTokens,
    streetPhrases: Array.from(new Set(streetPhrases)),
    postalCode,
  };
}
