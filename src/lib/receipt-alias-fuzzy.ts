import { isBareVariantText } from '@/lib/receipt-ocr';

/**
 * Safe fuzzy matching for remembered supplier receipt aliases (`receipt_line_aliases`).
 *
 * Handles small OCR letter-reading errors (e.g. "ch0pping b" -> "chopping b",
 * "ss ladie 3pc" -> "ss ladle 3pc", "cornb" -> "comb") while strictly refusing
 * other letter changes (fan/pan, CYX/CYG), numbers,
 * sizes, variant hint words (colors/sizes), short codes, or ambiguous pairs.
 */

export const VARIANT_HINT_WORDS = new Set([
  // colors
  'red', 'blue', 'green', 'pink', 'black', 'white', 'gray', 'grey', 'yellow', 'orange',
  'purple', 'violet', 'brown', 'beige', 'cream', 'gold', 'silver', 'mocha', 'maroon',
  'navy', 'peach', 'mint', 'rose', 'aqua', 'teal', 'clear', 'transparent', 'ube', 'lavender',
  'blk', 'wht', 'grn', 'blu', 'pnk', 'ylw', 'yel', 'gry', 'brwn', 'brn', 'slv', 'gld', 'rd',
  'org', 'prp', 'clr', 'khaki', 'ivory', 'coral', 'olive', 'lilac', 'cyan', 'lime',
  'bronze', 'copper', 'chrome', 'matte', 'glossy',
  // sizes and kinds
  'xxs', 'xs', 's', 'm', 'l', 'xl', 'xxl', 'xxxl', 'b', 'sm', 'sml', 'small', 'md', 'med', 'medium',
  'big', 'bg', 'lg', 'lrg', 'large', 'jumbo', 'mini', 'single', 'double', 'triple', 'twin',
  'queen', 'king', 'regular', 'reg', 'tall', 'short', 'long', 'wide', 'round', 'square', 'oval',
]);

export const textKey = (s: string | null | undefined): string =>
  String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export const aliasKey = (s: string | null | undefined): string => {
  const k = textKey(s);
  return k && !isBareVariantText(k) ? k : '';
};

export type SupplierAliasEntry = {
  textKey: string;
  productId: string;
};

export type FuzzyAliasMatch = {
  productId: string;
  aliasKey: string;
  distance: number;
  similarity: number;
};

const UNIT_TOKEN_RE = /^\d+(?:cm|mm|m|in|inch|l|ml|oz|kg|g|gm|lb|lt|ft|pc|pcs|w|v)$/;
const LEADING_ZERO_UNIT_RE = /^0(?:cm|mm|in|inch|ml|oz|kg|gm|lb|lt|ft|pc|pcs)$/;
const VALID_CONSONANT_ONSETS = new Set([
  'bl', 'br', 'ch', 'cl', 'cr', 'dr', 'dw', 'fl', 'fr', 'gh', 'gl', 'gn', 'gr',
  'kn', 'ph', 'pl', 'pr', 'sc', 'sh', 'sk', 'sl', 'sm', 'sn', 'sp', 'st', 'sw',
  'th', 'tr', 'tw', 'wh', 'wr',
]);

/**
 * Folds clear in-word OCR digit/letter confusions (`0` -> `o`, `1` -> `i`)
 * without touching model codes (`cy1`, `cy1a`, `d10`), quantities (`1pc`), or units (`5kg`).
 */
export function foldInWordOcrDigits(normalizedKey: string): string {
  if (!normalizedKey) return '';
  return normalizedKey
    .split(' ')
    .filter(Boolean)
    .map((tok) => {
      if (/^\d+$/.test(tok) || UNIT_TOKEN_RE.test(tok)) return tok;
      const digits = tok.match(/\d/g);
      if (!digits || digits.length !== 1) return tok;
      const d = digits[0];
      if (d !== '0' && d !== '1') return tok;

      const alphaCount = tok.replace(/[^a-z]/g, '').length;
      if (alphaCount >= 2 && /[a-z][01][a-z]/.test(tok)) {
        // Keep short model codes ("cy1a", "cy0a", "ha1a") and unit-glued tokens ("jar1l").
        if (/^[a-z]{1,3}[01][aeiou]$/.test(tok)) return tok;
        if (/^[a-z]{3,}1(?:l|ml|g|kg|cm|mm|oz|pc|pcs|w|v)$/.test(tok)) return tok;
        if (
          /^[bcdfghjklmnpqrstvwxyz]{2}[01][a-z]$/.test(tok) &&
          !VALID_CONSONANT_ONSETS.has(tok.slice(0, 2))
        ) {
          return tok;
        }
        return tok.replace(/[01]/g, (ch) => (ch === '0' ? 'o' : 'i'));
      }
      if (/^0[a-z]{2,}$/.test(tok) && !LEADING_ZERO_UNIT_RE.test(tok)) {
        return `o${tok.slice(1)}`;
      }
      return tok;
    })
    .join(' ');
}

/** Iterative Levenshtein edit distance using O(min(m, n)) memory. */
export function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  let short = a;
  let long = b;
  if (short.length > long.length) {
    short = b;
    long = a;
  }

  let prev = new Array<number>(short.length + 1);
  let curr = new Array<number>(short.length + 1);
  for (let i = 0; i <= short.length; i++) prev[i] = i;

  for (let j = 1; j <= long.length; j++) {
    curr[0] = j;
    const chLong = long.charCodeAt(j - 1);
    for (let i = 1; i <= short.length; i++) {
      const cost = short.charCodeAt(i - 1) === chLong ? 0 : 1;
      const del = prev[i] + 1;
      const ins = curr[i - 1] + 1;
      const sub = prev[i - 1] + cost;
      curr[i] = del < ins ? (del < sub ? del : sub) : (ins < sub ? ins : sub);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }

  return prev[short.length];
}

const extractDigitRuns = (folded: string): string[] => folded.match(/\d+/g) || [];

const sameDigits = (a: string[], b: string[]): boolean =>
  a.length === b.length && a.every((v, i) => v === b[i]);

function extractHintWords(folded: string): Set<string> {
  const out = new Set<string>();
  for (const w of folded.split(' ')) {
    if (VARIANT_HINT_WORDS.has(w)) out.add(w);
  }
  return out;
}

function sameHintSet(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const w of a) {
    if (!b.has(w)) return false;
  }
  return true;
}

function hasSharedHintWord(a: Set<string>, b: Set<string>): boolean {
  for (const w of a) {
    if (b.has(w)) return true;
  }
  return false;
}

function maxAutoDistance(maxCompactLen: number): number {
  if (maxCompactLen < 6) return -1;
  if (maxCompactLen <= 10) return 1;
  if (maxCompactLen <= 18) return 2;
  return 3;
}

function alignedTokensOk(a: string[], b: string[]): boolean {
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    const len = Math.max(a[i].length, b[i].length);
    const d = levenshteinDistance(a[i], b[i]);
    if (len <= 2) {
      if (d !== 0) return false;
    } else if (len <= 4) {
      if (d > 1) return false;
    } else if (d > 2 || 1 - d / len < 0.65) {
      return false;
    }
  }
  return true;
}

/**
 * Lines the words up (also across a space-split: "non stick" vs "nonstick") and
 * checks each pair. `alignedTokensOk` is the loose check for "close" (suggestions,
 * ambiguity); `misreadTokensOk` is the strict one for auto-recording.
 */
function tokensCompatible(
  foldedA: string,
  foldedB: string,
  pairOk: (a: string[], b: string[]) => boolean,
): boolean {
  const toksA = foldedA.split(' ').filter(Boolean);
  const toksB = foldedB.split(' ').filter(Boolean);
  if (toksA.length === toksB.length) return pairOk(toksA, toksB);
  if (Math.abs(toksA.length - toksB.length) === 1) {
    const longer = toksA.length > toksB.length ? toksA : toksB;
    const shorter = toksA.length > toksB.length ? toksB : toksA;
    for (let k = 0; k < longer.length - 1; k++) {
      const merged = [
        ...longer.slice(0, k),
        longer[k] + longer[k + 1],
        ...longer.slice(k + 2),
      ];
      if (pairOk(merged, shorter)) return true;
    }
  }
  return false;
}

function tokensCompatibleForAuto(foldedA: string, foldedB: string): boolean {
  return tokensCompatible(foldedA, foldedB, alignedTokensOk);
}

/**
 * Letters a receipt photo is really misread as (thermal print, handwriting):
 * "rn" -> "m", "cl" -> "d", "vv" -> "w", then i/l/1, o/0, s/5, b/8, g/q/9, z/2, c/e, u/v.
 * Any other letter change can be a different product (fan/pan, mug/jug, cup/cap,
 * and model codes like CYX/CYG from the same supplier), so it never auto-records.
 */
function ocrShape(tok: string): string {
  return tok
    .replace(/rn/g, 'm')
    .replace(/cl/g, 'd')
    .replace(/vv/g, 'w')
    .replace(/[il1]/g, 'i')
    .replace(/[o0]/g, 'o')
    .replace(/[s5]/g, 's')
    .replace(/[b8]/g, 'b')
    .replace(/[gq9]/g, 'g')
    .replace(/[z2]/g, 'z')
    .replace(/[ce]/g, 'c')
    .replace(/[uv]/g, 'u');
}

/**
 * Same word, misread: look-alike letters, or a long word cut short by one letter
 * ("boar" for "board"). A missing plural "s" is not a misread: "3in1 pillow" (P9)
 * and "3in1 pillows" (the main product) are different items in the live aliases.
 */
function sameWordMisread(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.max(a.length, b.length) <= 2) return false;
  if (ocrShape(a) === ocrShape(b)) return true;
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  return long.length >= 5 && !long.endsWith('s') && short === long.slice(0, -1);
}

const misreadTokensOk = (a: string[], b: string[]) => a.every((t, i) => sameWordMisread(t, b[i]));

/** Auto-recording: every differing word must be the same word misread (stricter than `tokensOk`). */
function tokensMisreadOnly(foldedA: string, foldedB: string): boolean {
  return tokensCompatible(foldedA, foldedB, misreadTokensOk);
}

interface ScoredPair {
  productId: string;
  textKey: string;
  dist: number;
  similarity: number;
  maxCompactLen: number;
  maxAlphaLen: number;
  alphaSim: number;
  hintsA: Set<string>;
  hintsB: Set<string>;
  sameHints: boolean;
  tokensOk: boolean;
  /** Every differing word is the same word misread (the only kind that may auto-record). */
  misreadOnly: boolean;
}

function scorePair(lineKey: string, entry: SupplierAliasEntry): ScoredPair | null {
  const foldedA = foldInWordOcrDigits(lineKey);
  const foldedB = foldInWordOcrDigits(entry.textKey);
  if (!foldedA || !foldedB) return null;

  if (!sameDigits(extractDigitRuns(foldedA), extractDigitRuns(foldedB))) return null;

  const compactA = foldedA.replace(/ /g, '');
  const compactB = foldedB.replace(/ /g, '');
  const maxCompactLen = Math.max(compactA.length, compactB.length);
  if (maxCompactLen === 0) return null;

  const dist = Math.min(
    levenshteinDistance(foldedA, foldedB),
    levenshteinDistance(compactA, compactB),
  );
  const similarity = 1 - dist / maxCompactLen;

  const alphaA = foldedA.replace(/[^a-z]/g, '');
  const alphaB = foldedB.replace(/[^a-z]/g, '');
  const maxAlphaLen = Math.max(alphaA.length, alphaB.length);
  const alphaDist = levenshteinDistance(alphaA, alphaB);
  const alphaSim = maxAlphaLen > 0 ? 1 - alphaDist / maxAlphaLen : 0;

  const hintsA = extractHintWords(foldedA);
  const hintsB = extractHintWords(foldedB);

  return {
    productId: entry.productId,
    textKey: entry.textKey,
    dist,
    similarity,
    maxCompactLen,
    maxAlphaLen,
    alphaSim,
    hintsA,
    hintsB,
    sameHints: sameHintSet(hintsA, hintsB),
    tokensOk: tokensCompatibleForAuto(foldedA, foldedB),
    misreadOnly: tokensMisreadOnly(foldedA, foldedB),
  };
}

/**
 * Collects product IDs from exact or near-fuzzy alias hits so callers can
 * batch-load `loadMultiVariantInfo` once across all receipt lines.
 */
export function collectFuzzyAliasCandidateIds(
  lineKeys: string[],
  aliases: SupplierAliasEntry[],
): string[] {
  const ids = new Set<string>();
  const byKey = new Map<string, string>();
  for (const a of aliases) {
    if (!byKey.has(a.textKey)) byKey.set(a.textKey, a.productId);
  }

  for (const lineKey of lineKeys) {
    if (!lineKey) continue;
    const exactId = byKey.get(lineKey);
    if (exactId) ids.add(exactId);

    for (const a of aliases) {
      const scored = scorePair(lineKey, a);
      if (!scored || !scored.sameHints || !(scored.tokensOk || scored.misreadOnly)) continue;
      if (scored.maxCompactLen < 6 || scored.maxAlphaLen < 5) continue;
      if (scored.dist <= maxAutoDistance(scored.maxCompactLen) + 1 && scored.similarity >= 0.75) {
        ids.add(scored.productId);
      }
    }
  }

  return Array.from(ids);
}

/**
 * Strict fuzzy alias match for auto-recording. Returns `null` unless there is a
 * single clear winner meeting length, digit, hint-word, and ambiguity guards, and
 * every word that differs is the same word misread (look-alike letters only).
 * A plain one-letter difference (fan/pan, CYX/CYG) never auto-records: it is
 * left to staff, who see it as a suggestion (`rankFuzzyAliasSuggestions`).
 */
export function findFuzzyAliasMatch(
  lineKey: string,
  aliases: SupplierAliasEntry[],
  isAllowed?: (productId: string) => boolean,
): FuzzyAliasMatch | null {
  if (!lineKey || aliases.length === 0) return null;

  // `near`: every close alias (one per product), used to refuse when two products are close.
  // `misread`: only aliases the line could be a misreading of; the winner must come from here.
  const isCloser = (x: ScoredPair, prev: ScoredPair | undefined) =>
    !prev || x.dist < prev.dist || (x.dist === prev.dist && x.similarity > prev.similarity);
  const near = new Map<string, ScoredPair>();
  const misread = new Map<string, ScoredPair>();
  for (const a of aliases) {
    if (isAllowed && !isAllowed(a.productId)) continue;
    const scored = scorePair(lineKey, a);
    if (!scored || !scored.sameHints || !(scored.tokensOk || scored.misreadOnly)) continue;
    if (scored.maxCompactLen < 6 || scored.maxAlphaLen < 5) continue;
    if (scored.similarity < 0.75) continue;
    if (isCloser(scored, near.get(a.productId))) near.set(a.productId, scored);
    if (scored.misreadOnly && isCloser(scored, misread.get(a.productId))) misread.set(a.productId, scored);
  }

  const best = Array.from(misread.values()).sort(
    (a, b) => a.dist - b.dist || b.similarity - a.similarity,
  )[0];
  if (!best) return null;

  if (
    best.dist > maxAutoDistance(best.maxCompactLen) ||
    best.similarity < 0.82 ||
    best.alphaSim < 0.80
  ) {
    return null;
  }

  for (const other of near.values()) {
    if (other.productId === best.productId) continue;
    if (other.dist <= best.dist + 1) return null;
  }

  return {
    productId: best.productId,
    aliasKey: best.textKey,
    distance: best.dist,
    similarity: Number(best.similarity.toFixed(2)),
  };
}

/**
 * Ranks close saved aliases for staff suggestion pills (non-auto-recording).
 * Allows typos inside a color/size word (e.g. "greem" -> "green") when it
 * doesn't conflict with another known variant hint word.
 */
export function rankFuzzyAliasSuggestions(
  lineKey: string,
  aliases: SupplierAliasEntry[],
  opts?: { limit?: number; isAllowed?: (productId: string) => boolean },
): FuzzyAliasMatch[] {
  if (!lineKey || aliases.length === 0) return [];
  const limit = opts?.limit ?? 3;
  const isAllowed = opts?.isAllowed;

  const bestByProduct = new Map<string, ScoredPair>();
  for (const a of aliases) {
    if (isAllowed && !isAllowed(a.productId)) continue;
    const scored = scorePair(lineKey, a);
    if (!scored) continue;
    if (scored.maxCompactLen < 5) continue;
    if (scored.hintsA.size > 0 && scored.hintsB.size > 0 && !hasSharedHintWord(scored.hintsA, scored.hintsB)) {
      continue;
    }
    if (scored.dist > 3 || scored.similarity < 0.65) continue;
    if (scored.maxAlphaLen > 0 && scored.alphaSim < 0.60) continue;

    const prev = bestByProduct.get(a.productId);
    if (
      !prev ||
      scored.similarity > prev.similarity ||
      (scored.similarity === prev.similarity && scored.dist < prev.dist)
    ) {
      bestByProduct.set(a.productId, scored);
    }
  }

  return Array.from(bestByProduct.values())
    .sort((a, b) => b.similarity - a.similarity || a.dist - b.dist)
    .slice(0, limit)
    .map((x) => ({
      productId: x.productId,
      aliasKey: x.textKey,
      distance: x.dist,
      similarity: Number(x.similarity.toFixed(2)),
    }));
}
