/**
 * Keyword extraction and ranking for the inquiry chatbot's product search.
 *
 * Found 2026-11-28: "Magkano po rice barrel 25kg?" returned a ₱75 spatula and puto
 * molders, and the bot told the customer the item wasn't on its list, while
 * "Stainless rice barrel - 25kg" (₱1,640, 10 on the shelf) was in the catalog.
 * Filler words ("ano", "pang", "kay") matched hundreds of descriptions and results
 * were never ranked. Now every keyword is searched on product names on its own,
 * and each product is scored by how many keywords its name contains.
 */

const STOP_WORDS = new Set([
  'po', 'opo', 'mam', 'maam', 'sir', 'ate', 'kuya', 'ang', 'ng', 'mga', 'may', 'meron',
  'mayroon', 'wala', 'ba', 'pa', 'na', 'sa', 'ko', 'mo', 'nyo', 'niyo', 'ninyo', 'ito',
  'yan', 'iyan', 'yun', 'yung', 'ung', 'yong', 'iyon', 'nung', 'magkano', 'hm', 'hmm',
  'price', 'presyo', 'available', 'avail', 'stock', 'order', 'orderin', 'pabili', 'bili',
  'bibili', 'bumili', 'gusto', 'sana', 'need', 'kailangan', 'ako', 'kami', 'namin',
  'natin', 'tayo', 'kayo', 'siya', 'sya', 'para', 'lang', 'lng', 'naman', 'kasi', 'din',
  'rin', 'pero', 'tapos', 'talaga', 'ano', 'anong', 'magandang', 'maganda', 'pang',
  'pwede', 'puwede', 'pede', 'kay', 'si', 'ni', 'nga', 'ilan', 'ilang', 'bago', 'kung',
  'saan', 'dito', 'doon', 'hello', 'hi', 'good', 'morning', 'afternoon', 'evening',
  'pls', 'plz', 'please', 'thank', 'thanks', 'salamat', 'okay', 'ok', 'sige', 'cge',
  'check', 'pacheck', 'send', 'pic', 'picture', 'photo', 'sent', 'what', 'how', 'much',
  'the', 'for', 'and', 'with', 'this', 'that', 'you', 'your', 'can', 'have', 'has', 'does',
  'is', 'are', 'will', 'mag', 'regalo', 'gift', 'pa-check', 'kelan', 'kailan', 'araw',
  'days', 'dumating', 'darating', 'cod', 'gcash', 'shipping', 'sf', 'lalaki', 'laki',
  // Generic words in "Magkano ang presyo nito?" / "Can you check the price of a product?"
  // (found 2026-12-01: "nito" matched a BP Monitor kit, "product" a dish rack).
  'nito', 'niyan', 'neto', 'product', 'products', 'item', 'items', 'details', 'detail', 'view',
  'each', 'per', 'list', 'size', 'sizes', 'halaga', 'how', 'tanong', 'lahat', 'pinakamalaki',
  'pinakamaliit', 'biggest', 'smallest', 'kuha', 'kukuha', 'reserve',
  // Filler that crowded the product name out of the 6 keywords (2026-12-01).
  'bawat', 'free', 'delivery', 'deliver', 'nak', 'pong', 'alin', 'malaman', 'gusto', 'ninyong', 'niyong',
  'kayong', 'ating', 'aming', 'namin', 'natin', 'available', 'mayroon', 'meron', 'ganito', 'ganyan',
]);

/** Words customers type vs how the catalog names things (kaldero → casserole / cookware). */
const SYNONYMS: Record<string, string[]> = {
  wokpan: ['wok'],
  kaldero: ['kaldero', 'casserole', 'cookware', 'pot'],
  kawali: ['kawali', 'wok', 'frying pan'],
  bigas: ['rice'],
  takure: ['kettle', 'takure'],
  kalan: ['stove', 'kalan'],
};

/** Details about the buyer's kitchen, not the product: they count less than the item word. */
const CONTEXT_WORDS = new Set(['gas', 'stove', 'kalan', 'induction', 'electric', 'bahay', 'negosyo', 'pamilya', 'family']);

const UNIT_RE = /(\d+(?:\.\d+)?)\s*-?\s*(kgs?|kilos?|cm|mm|ml|liters?|litres?|ltrs?|l|pcs|pc|inch(?:es)?|layers?|tiers?)\b/g;

function unitAlternatives(unit: string): string[] {
  if (/^kg|^kilo/.test(unit)) return ['kg', 'kilo'];
  if (/^lit|^ltr|^l$/.test(unit)) return ['l', 'liter'];
  if (/^pc/.test(unit)) return ['pc'];
  if (/^inch/.test(unit)) return ['inch'];
  if (/^layer/.test(unit)) return ['layer'];
  if (/^tier/.test(unit)) return ['tier'];
  return [unit];
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Words that don't say WHICH product: "magkano bawat set", "tong 38cm", "yung malaki", "may takip?",
 * "makapal ba". Found 2026-12-01 (replay): these matched random sets / any 38cm item / table sets
 * while the chat was about the Ms. D wokpan.
 */
const VAGUE_WORDS = new Set([
  'set', 'sets', 'piece', 'pieces', 'malaki', 'maliit', 'pinakamalaki', 'pinakamaliit', 'big', 'small',
  'biggest', 'largest', 'smallest', 'takip', 'cover', 'lid', 'kulay', 'color', 'colour', 'video',
  'box', 'kahon', 'stainless', 'steel', 'makapal', 'thick', 'thickness', 'grade', 'height', 'taas',
  'diameter', 'haba', 'lapad', 'inches', 'compatible', 'sticky', 'nonstick', 'promo', 'sale', 'tong',
  'isa', 'one', 'gold', 'silver', 'black', 'white', 'quality', 'original', 'legit', 'brand',
]);

/** True when the text names an actual product (not just a size, color, "set" or a quality question). */
export function namesAProduct(text: string): boolean {
  return extractSearchKeywords(text, 12).some((k) => !k.isUnit && !VAGUE_WORDS.has(k.label) && !CONTEXT_WORDS.has(k.label));
}

/** Removes sizes ("38cm", "25kg") so a price list in the chat doesn't crowd out the product words. */
export function stripSizes(text: string): string {
  return text.replace(UNIT_RE, ' ');
}

/** Just the sizes the customer typed ("38cm", "25 kilos"). */
export function sizesIn(text: string): string {
  return Array.from(text.toLowerCase().matchAll(UNIT_RE), (m) => m[0]).join(' ');
}

export interface SearchKeyword {
  label: string;
  isUnit: boolean;
  /** Points when the product name contains it. */
  weight: number;
  /** ilike patterns for the products.name search (any one may match). */
  namePatterns: string[];
  test: RegExp;
}

export function extractSearchKeywords(text: string, max = 6): SearchKeyword[] {
  const lower = text.toLowerCase();
  const out: SearchKeyword[] = [];
  const seen = new Set<string>();

  // Sizes first ("25kg", "38 cm", "1.5L", "6 layer"): the most specific words a customer types.
  for (const m of lower.matchAll(UNIT_RE)) {
    const num = m[1];
    const alts = unitAlternatives(m[2]);
    const label = `${num}${alts[0]}`;
    if (seen.has(label)) continue;
    seen.add(label);
    out.push({
      label,
      isUnit: true,
      weight: 4,
      namePatterns: alts.map((u) => `%${num}%${u}%`),
      test: new RegExp(`(^|[^\\d.])${escapeRe(num)}\\s*-?\\s*(${alts.map(escapeRe).join('|')})`, 'i'),
    });
  }

  const words = lower
    .replace(UNIT_RE, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w) && !/^\d+$/.test(w));
  for (const w of words) {
    if (seen.has(w)) continue;
    seen.add(w);
    const alts = SYNONYMS[w] ?? [w];
    out.push({
      label: w,
      isUnit: false,
      weight: CONTEXT_WORDS.has(w) ? 1 : 3,
      namePatterns: alts.map((a) => `%${a}%`),
      // Start of a word: "wok" still matches "Wokpan", but "nito" no longer matches "Monitor".
      test: new RegExp(`(^|[^a-z0-9])(${alts.map(escapeRe).join('|')})`, 'i'),
    });
  }
  return out.slice(0, max);
}

/** Name hits count most; a product whose name has every keyword gets a bonus. */
export function scoreProductText(
  p: { name: string; variant_name: string | null; category: string | null; description: string | null },
  keywords: SearchKeyword[]
): number {
  const name = `${p.name} ${p.variant_name || ''}`;
  let score = 0;
  let nameHits = 0;
  for (const k of keywords) {
    if (k.test.test(name)) {
      score += k.weight;
      nameHits++;
    } else if (p.category && k.test.test(p.category)) {
      score += 1;
    } else if (p.description && k.test.test(p.description)) {
      score += 0.5;
    }
  }
  if (keywords.length > 1 && nameHits === keywords.length) score += 3;
  return score;
}
