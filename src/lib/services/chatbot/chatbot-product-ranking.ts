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
  'each', 'per', 'list', 'size', 'sizes', 'halaga', 'tanong', 'lahat', 'pinakamalaki',
  'pinakamaliit', 'biggest', 'smallest', 'kuha', 'kukuha', 'reserve',
  // Filler that crowded the product name out of the 6 keywords (2026-12-01).
  'bawat', 'free', 'delivery', 'deliver', 'nak', 'pong', 'alin', 'malaman', 'ninyong', 'niyong',
  'kayong', 'ating', 'aming', 'ganito', 'ganyan',
  // Inquiry, payment, policy, greeting, and address filler (2026-12-03).
  'installment', 'layaway', 'lay', 'away', 'hulugan', 'plan', 'pagbili', 'warranty', 'down', 'downpayment', 'monthly',
  'cash', 'payment', 'bayad', 'update', 'cancel', 'tracking', 'mabuhay', 'interest', 'safe', 'gamitin',
  'perfect', 'iyong', 'business', 'pamilya', 'detalye', 'complete', 'address', 'number', 'name', 'contact',
  'purok', 'brgy', 'barangay', 'street', 'subd', 'blk', 'lot', 'phase', 'district', 'province',
  'paano', 'aling', 'ngayon', 'noted', 'wait', 'pangalan', 'numero', 'kontak', 'kumpletong', 'gets',
  'usap', 'muna', 'partner', 'wais', 'desisyon', 'nandito', 'andito', 'open', 'approval', 'paalala',
  'handled', 'chat', 'team', 'assist', 'ready', 'message', 'ulit', 'forward', 'computation', 'guide',
  'next', 'steps', 'process', 'mahingi', 'kmi',
  // Noise words in follow-up / brand / shipping-fee questions (2026-12-18)
  'brand', 'brands', 'ibang', 'iba', 'bukod', 'maliban', 'okie', 'fee', 'fees', 'est', 'estimate', 'estimated',
  // English ad quick-reply / question filler words (2026-12-20)
  'many', 'included', 'include', 'includes', 'including', 'whats', 'which', 'about', 'more', 'info', 'information',
  'know', 'want', 'just', 'still', 'any', 'some', 'from', 'without', 'use', 'used', 'using', 'work', 'works',
  'comes', 'come', 'made', 'buy', 'buying', 'get', 'getting', 'tell', 'ask', 'asking', 'question', 'questions',
  'cost', 'costs', 'ship', 'ships', 'also', 'only', 'could', 'would', 'should', 'dont', 'isnt', 'doesnt', 'there',
  'here', 'ads',
  // Contractions (post-apostrophe-strip), quick-reply media/location, & Meta handoff filler (2026-12-20)
  'wont', 'cant', 'wouldnt', 'couldnt', 'shouldnt', 'havent', 'hasnt', 'arent', 'werent', 'wasnt',
  'its', 'thats', 'heres', 'theres',
  'ive', 'youre', 'youve', 'youll', 'theyre', 'theyve', 'weve', 'didnt', 'ill',
  'these', 'those', 'other', 'others', 'see', 'actual', 'offer', 'offers', 'photos', 'pictures', 'pics', 'videos',
  'where', 'located', 'location', 'nationwide',
  'connected', 'someone', 'back', 'shortly', 'help', 'our', 'they', 'them', 'their',
  'transferred', 'naikonekta', 'ikinonekta', 'kita', 'member', 'agent', 'sasagutin', 'ipapasa',
  'make', 'purchase', 'purchasing',
]);

/** Words customers type vs how the catalog names things (kaldero → casserole / cookware). */
const SYNONYMS: Record<string, string[]> = {
  wok: ['wok', 'wokpan'],
  wokpan: ['wok'],
  kawa: ['wok', 'kawa'],
  pangkawa: ['wok', 'pangkawa', 'syanse', 'sandok'],
  kaldero: ['kaldero', 'casserole', 'cookware', 'pot'],
  kaserola: ['kaserola', 'casserole', 'cookware', 'vichelena'],
  kawali: ['kawali', 'wok', 'frying pan'],
  kawale: ['kawali', 'wok', 'frying pan'],
  kawaleng: ['kawali', 'wok', 'frying pan'],
  kawaling: ['kawali', 'wok', 'frying pan'],
  bigas: ['rice'],
  takure: ['kettle', 'takure'],
  kalan: ['stove', 'kalan'],
  casserole: ['casserole', 'cookware', 'vichelena'],
  stockpot: ['stockpot', 'stock pot', 'stock pots'],
  stockpots: ['stockpot', 'stock pot', 'stock pots'],
  pangkayod: ['pangkayod'],
  gulong: ['wheels', 'wheel', 'gulong'],
  gasul: ['lpg', 'gasul'],
  lagayan: ['barrel', 'organizer', 'holder', 'rack', 'canister'],
  sweeper: ['sweeper'],
  lamesa: ['table', 'lamesa'],
  mesa: ['table', 'lamesa'],
  takuri: ['kettle', 'takure', 'takuri'],
  upuan: ['chair', 'stool', 'upuan'],
  plato: ['plate', 'plato'],
  mangkok: ['bowl', 'mangkok'],
  kutsara: ['spoon', 'cutlery'],
};

const PAYMENT_RECEIPT_TEXT_RE =
  /\b(gcash|reference|ref\.?\s*no|sent\s+p?\d|successfully\s+sent|instapay|pesonet|maribank|seabank|maya|bdo|bpi|landbank|unionbank|bayad|nag-?bayad|na-?bayar?an|binayad|paid|payment|hulog|nag-?hulog|resibo|receipt)\b/i;

/** True when the customer message contains explicit payment/receipt keywords (vs product photo inquiry). */
export function isLikelyPaymentReceiptText(text: string): boolean {
  return PAYMENT_RECEIPT_TEXT_RE.test(text || '');
}

const STRONG_RECEIPT_RE =
  /\b(resibo|receipt|proof\s+of\s+payment|successfully\s+sent|sent\s+[p₱]?\s*\d|ref(?:erence)?\.?\s*(?:no\.?|#|number)?\s*[:#]?\s*[a-z0-9]{4,}|nag-?bayad|na-?bayar?an|bayad\s+na|paid\s+na|nag-?send|na-?send|sinend|nag-?transfer|na-?transfer|nag-?hulog|na-?hulog|nag-?gcash|na-?gcash|naipadala)\b|\b(?:bayad|payment|hulog|down\s*payment|dp)\s+(?:po\s+)?(?:ko|namin)\b/i;

const PRODUCT_OR_TERMS_QUESTION_RE =
  /\b(magkano|mag\s+kano|hm|hmp|how\s+much|presyo|price|payment\s+terms?|terms|mode\s+of\s+payment|mop|pwede|puwede|pede|paano|pano|how\s+to\s+pay|tumatanggap|tumanggap|accept|available|avail|pa-?order)\b|\b(?:may|meron(?:\s+po)?)\s+(?:ba(?:ng)?\s+)?(?:installment|hulugan|lay-?away|gcash|cod)\b|\b(?:installment|hulugan|hulog|lay-?away|gcash|cod|payment)\s+(?:po\s+)?ba\b/i;

/**
 * A photo caption that says the photo is a payment, not a product: payment words without
 * a price or payment-terms inquiry (unless explicit receipt/sent proof is present).
 * "Magkano po ito? Pwede hulog?" or "payment terms po?" with a product photo is a
 * product inquiry; the payment words alone used to switch off the photo match and its guard.
 */
export function isPaymentReceiptCaption(text: string): boolean {
  const raw = text || '';
  if (!isLikelyPaymentReceiptText(raw)) return false;
  if (STRONG_RECEIPT_RE.test(raw)) return true;
  return !PRODUCT_OR_TERMS_QUESTION_RE.test(raw);
}

/** Details about the buyer's kitchen, not the product: they count less than the item word. */
const CONTEXT_WORDS = new Set(['gas', 'stove', 'kalan', 'induction', 'electric', 'bahay', 'negosyo', 'pamilya', 'family']);

const UNIT_RE = /(\d+(?:\.\d+)?)\s*-?\s*(kgs?|kilos?|kls?|kl|cm|mm|ml|liters?|litres?|ltrs?|l|pcs|pc|inch(?:es)?|layers?|tiers?)\b/gi;

function unitAlternatives(unit: string): string[] {
  if (/^kg|^kilo|^kl/.test(unit)) return ['kg', 'kilo'];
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
  'isa', 'one', 'gold', 'silver', 'black', 'white', 'quality', 'original', 'legit',
  'dishwasher', 'washable', 'rust', 'rustproof', 'durable', 'heavy', 'duty', 'material', 'materials',
  'authentic', 'genuine', 'dimension', 'dimensions', 'weight', 'capacity', 'feature', 'features', 'spec', 'specs',
  'colors', 'colours', 'models', 'variants', 'options', 'designs', 'styles',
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

const ADDRESS_LINE_RE =
  /\b(purok|brgy|barangay|blk|block|lot|subd|subdivision|phase|district|street|st\.|avenue|ave\.|city|province|complete\s+(?:name|address)|contact\s+number|pangalan|numero\s+ng\s+kontak|kumpletong\s+address|cp#|09\d{2}[\s-]?\d{3}[\s-]?\d{4})\b/i;
const INQUIRY_LINE_RE = /\?|\b(magkano|hm|presyo|price|available|avail|size|sizes|meron|may|set)\b/i;

/** Drops pasted address/contact lines when an inquiry line exists, and puts question lines first. */
function prioritizeInquiryLines(text: string): string {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length <= 1) return text;
  const nonAddress = lines.filter((l) => !ADDRESS_LINE_RE.test(l));
  const kept = nonAddress.length > 0 ? nonAddress : lines;
  const inquiry = kept.filter((l) => INQUIRY_LINE_RE.test(l));
  const rest = kept.filter((l) => !INQUIRY_LINE_RE.test(l));
  return [...inquiry, ...rest].join('\n');
}

export function extractSearchKeywords(text: string, max = 6): SearchKeyword[] {
  const lower = prioritizeInquiryLines(text).toLowerCase();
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
    .replace(/\bnon-stick\b/g, 'nonstick')
    .replace(/\brust-proof\b/g, 'rustproof')
    .replace(/\blay-away\b/g, 'layaway')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w) && !/^\d+$/.test(w));
  for (const w of words) {
    if (seen.has(w)) continue;
    seen.add(w);
    const alts = SYNONYMS[w] ?? [w];
    const isLowSignal = CONTEXT_WORDS.has(w) || VAGUE_WORDS.has(w);
    out.push({
      label: w,
      isUnit: false,
      weight: isLowSignal ? 1 : 3,
      namePatterns: alts.map((a) => `%${a}%`),
      // Start of a word: "wok" still matches "Wokpan", but "nito" no longer matches "Monitor".
      test: new RegExp(`(^|[^a-z0-9])(${alts.map(escapeRe).join('|')})`, 'i'),
    });
  }

  const specific = out.filter((k) => k.isUnit || (!VAGUE_WORDS.has(k.label) && !CONTEXT_WORDS.has(k.label)));
  const lowSignal = out.filter((k) => !k.isUnit && (VAGUE_WORDS.has(k.label) || CONTEXT_WORDS.has(k.label)));
  return [...specific, ...lowSignal].slice(0, max);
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
