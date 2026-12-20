/**
 * Bilingual keyword & intent matcher for `searchVerifiedFaqs`.
 * Separated from `chatbot-core-faqs.ts` to keep both modules concise (<400 lines).
 */

const FAQ_STOPWORDS = new Set([
  'the', 'and', 'for', 'are', 'you', 'can', 'your', 'with', 'this', 'that', 'what', 'how', 'much',
  'have', 'has', 'does', 'did', 'will', 'check', 'price', 'product', 'item', 'items', 'ang', 'mga',
  'may', 'meron', 'mayroon', 'wala', 'po', 'opo', 'mam', 'maam', 'madam', 'sir', 'ate', 'kuya',
  'ninyo', 'nyo', 'niyo', 'ito', 'iyan', 'yan', 'yung', 'ung', 'yong', 'ano', 'anong', 'ba', 'na',
  'sa', 'ng', 'ko', 'mo', 'namin', 'kami', 'kayo', 'para', 'lang', 'lng', 'naman', 'kasi', 'pero',
  'dito', 'doon', 'magkano', 'presyo', 'available', 'avail', 'pwede', 'puwede', 'pede', 'hello',
  'hi', 'please', 'pls', 'salamat', 'thank', 'thanks', 'pila',
]);

const FAQ_INTENT_RULES: Array<{ queryRe: RegExp; faqRe: RegExp; boost: number }> = [
  {
    queryRe: /\b(where\s+are\s+you|located|location|address|lugar|pwesto|branch|taga\s*saan|taga\s*san|saan\s+po|san\s+po|floor|opis|office|warehouse)\b/i,
    faqRe: /3rd Floor, Columbian International Tower|Where are you located/i,
    boost: 0.91,
  },
  {
    queryRe: /\b(walk-?in|pick-?up|pickup|physical\s+st|showroom|puntahan|bisita|pumunta|personal\s+pick)\b/i,
    faqRe: /walk-in retail showroom|walk-in pick-up/i,
    boost: 0.90,
  },
  {
    queryRe: /\b(lalamove|grab|same-?day)\b/i,
    faqRe: /Lalamove o Grab/i,
    boost: 0.91,
  },
  {
    queryRe: /\b(free\s+ship|free\s+deliver|libre.*ship|libre.*sf|sino.*shipping|who\s+pays.*ship)\b/i,
    faqRe: /wala po kaming free shipping/i,
    boost: 0.91,
  },
  {
    queryRe: /\b(palawan|western\s+union|remittance|cebuana|mlhuillier|dollar|dollars)\b/i,
    faqRe: /exact receiver name na Keneth B\. Ornos/i,
    boost: 0.92,
  },
  {
    queryRe: /\b(partial|kalahati\s+muna|reference\s+number|ayaw\s+magsend|ayaw\s+mag-?send|error.*gcash|gcash.*error|limit.*gcash)\b/i,
    faqRe: /partial advance payment|Reference Number, Exact Amount/i,
    boost: 0.91,
  },
  {
    queryRe: /\b(bdo|bpi|maya|paymaya|bank\s+transfer|credit\s+card|debit|mode\s+of\s+payment|modes\s+of\s+payment|mop|payment\s+method|paano.*bayad|how\s+to\s+pay)\b/i,
    faqRe: /BDO Savings|Maya \(PayMaya\)/i,
    boost: 0.90,
  },
  {
    queryRe: /\b(gcash)\b/i,
    faqRe: /official GCash accounts/i,
    boost: 0.89,
  },
  {
    queryRe: /\b(difference|pagkakaiba|kaibahan|iba\s+ba)\b.*\b(lay-?away|installment|hulugan)\b|\b(lay-?away|installment)\b.*\b(difference|pagkakaiba|kaibahan)\b/i,
    faqRe: /pagkakaiba \(difference\) ng Lay-away at Installment/i,
    boost: 0.91,
  },
  {
    queryRe: /\b(how\s+to\s+order|can\s+i\s+make\s+a\s+purchase|paano\s+mag-?order|pano\s+umorder|papaano\s+umorder|paano\s+mag-?reserve|how\s+to\s+avail)\b/i,
    faqRe: /Madali lang po mag-order/i,
    boost: 0.88,
  },
  {
    queryRe: /\b(shopee|lazada|tiktok\s+shop|shopee\s+checkout)\b/i,
    faqRe: /Wala po kaming Shopee, Lazada/i,
    boost: 0.92,
  },
  {
    queryRe: /\b(j&t|jnt|lbc|flash\s+express|flash|visayas|mindanao|probinsya|provincial|anong\s+courier|courier)\b/i,
    faqRe: /SPX Express ang main courier|Flash Express, J&T, o LBC/i,
    boost: 0.89,
  },
  {
    queryRe: /\b(bus\s+ship|victory\s+liner|five\s+star|partas|florida)\b/i,
    faqRe: /Bus Shipping \(Victory Liner/i,
    boost: 0.90,
  },
  {
    queryRe: /\b(ofw|abroad|international|dubai|saudi|hong\s*kong|japan|singapore|usa|canada)\b/i,
    faqRe: /OFW|international shipping/i,
    boost: 0.90,
  },
  {
    queryRe: /\b(wholesale|reseller|bulk|maramihan|discount|tawad|per\s+box|pang-?rs|rs)\b/i,
    faqRe: /Fixed price na po|reseller group chat/i,
    boost: 0.89,
  },
  {
    queryRe: /\b(legit|scam|scammer|unboxing\s+video|basag|yupi|sira|kulang)\b/i,
    faqRe: /legit po ang Negosyanteng Pinoy PH|unboxing video/i,
    boost: 0.88,
  },
  {
    queryRe: /\b(cancel|pa-?cancel|palit|combine|magpasabay|isabay|return|exchange)\b/i,
    faqRe: /hindi pa po na-pack o na-ship|walk-in returns/i,
    boost: 0.87,
  },
  {
    queryRe: /\b(exact\s+date|exact\s+time|specific.*date|specific.*time|specific.*oras|guarantee.*deliver|guaranteed|sunday.*deliver|deliver.*sunday|linggo.*deliver)\b/i,
    faqRe: /hindi po namin maga-guarantee ang exact delivery date/i,
    boost: 0.91,
  },
  {
    queryRe: /\b(track|tracking|kailan.*ship|kelan.*ship|ship\s+out|ilang\s+araw|gaano\s+katagal|how\s+long)\b/i,
    faqRe: /spx\.ph\/track|2-3 days ang processing/i,
    boost: 0.87,
  },
  {
    queryRe: /\b(vichelena|whistling\s+kettle|takuri|germany|german|piece\s+count|kasama.*takip|bilang.*takip|8pcs.*kettle|12pcs.*kettle)\b/i,
    faqRe: /Vichelena ay designed in Germany|12pcs lang po ang may whistling kettle/i,
    boost: 0.91,
  },
  {
    queryRe: /\b(magnet|magnetic|304|18\/10|non-?stick|granite|season|naka-?season|dumidikit|kalawang|rust)\b/i,
    faqRe: /normal pong dumikit ang magnet|granite\/coated non-stick/i,
    boost: 0.91,
  },
  {
    queryRe: /\b(induction|gas\s+stove|electric\s+stove|dishwasher|stainless.*makapal|makapal.*stainless)\b/i,
    faqRe: /induction-ready|gas, electric, at induction stove/i,
    boost: 0.89,
  },
  {
    queryRe: /\b(video\s+call|tawag|hotline|telephone|contact\s+number|call\s+sa\s+messenger)\b/i,
    faqRe: /Messenger call o video call/i,
    boost: 0.91,
  },
  {
    queryRe: /\b(office\s+hours|operating\s+hours|open.*sunday|bukas.*linggo|anong\s+oras)\b/i,
    faqRe: /Monday to Saturday po ang office hours/i,
    boost: 0.90,
  },
  {
    queryRe: /\b(warranty|garantiya|replacement)\b/i,
    faqRe: /7 days replacement warranty/i,
    boost: 0.89,
  },
  {
    queryRe: /\b(buksan|open\s+parcel|unbox\s+before|check\s+before\s+pay)\b/i,
    faqRe: /Strictly No Payment, No Unboxing/i,
    boost: 0.90,
  },
  {
    queryRe: /\b(2nd\s+installment|second\s+installment|0%\s*interest|walang\s+tubo|susunod\s+na\s+installment)\b/i,
    faqRe: /2nd\+\) ninyong installment ay cash price/i,
    boost: 0.90,
  },
  {
    queryRe: /\b(requirements|valid\s+id|digital\s+id|government\s+id|asawa|character\s+reference|approval|approve|ilang\s+araw.*approve)\b/i,
    faqRe: /kahit anong government-issued|1-3 days ang approval|Para sa Installment plan, kailangan lang po i-fill out/i,
    boost: 0.90,
  },
  {
    queryRe: /\b(installment|hulugan|downpayment|down\s*payment|\bdp\b|late\s+fee)\b/i,
    faqRe: /1 active installment at a time|2 months to pay/i,
    boost: 0.86,
  },
];

function extractFaqTokens(text: string): string[] {
  const low = text.toLowerCase();
  const joined = low.replace(/([a-z0-9])-([a-z0-9])/g, '$1$2');
  const split = low.replace(/[^a-z0-9\s]/g, ' ');
  const combined = `${split} ${joined.replace(/[^a-z0-9\s]/g, ' ')}`;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of combined.split(/\s+/)) {
    if (w.length < 3 || FAQ_STOPWORDS.has(w) || seen.has(w)) continue;
    seen.add(w);
    out.push(w);
    if (out.length >= 24) break;
  }
  return out;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function scoreFaqKeywordMatch(
  queryText: string,
  faq: { question: string; answer: string }
): number {
  const cleanQuery = (queryText || '').trim();
  if (!cleanQuery) return 0;

  const faqCombined = `${faq.question || ''}\n${faq.answer || ''}`;
  let intentBoost = 0;
  for (const rule of FAQ_INTENT_RULES) {
    if (rule.queryRe.test(cleanQuery) && rule.faqRe.test(faqCombined)) {
      if (rule.boost > intentBoost) intentBoost = rule.boost;
    }
  }

  const tokens = extractFaqTokens(cleanQuery);
  const qLow = (faq.question || '').toLowerCase();
  const aLow = (faq.answer || '').toLowerCase();
  let qHits = 0;
  let aHits = 0;
  for (const tok of tokens) {
    const re = new RegExp(`\\b${escapeRegExp(tok)}`, 'i');
    if (re.test(qLow)) qHits++;
    else if (re.test(aLow)) aHits++;
  }

  if (intentBoost === 0 && qHits === 0 && aHits === 0) return 0;

  const tokenScore = qHits > 0 || aHits > 0 ? Math.min(0.86, 0.50 + qHits * 0.14 + aHits * 0.08) : 0;
  return Math.min(0.94, Math.max(intentBoost, tokenScore));
}
