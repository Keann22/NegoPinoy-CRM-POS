/**
 * Core verified store FAQs + bilingual keyword/intent matcher for `searchVerifiedFaqs`.
 * Keeping keyword/intent scoring strong ensures newly added FAQs work immediately even
 * when `embedding` is NULL (zero Gemini API calls required).
 */

export interface CoreStoreFaq {
  question: string;
  answer: string;
}

export const CORE_STORE_FAQS: CoreStoreFaq[] = [
  {
    question: 'Ano po ang official GCash numbers ninyo?',
    answer:
      'Ito lang po ang official GCash accounts ng Negosyanteng Pinoy: 0917 186 9554 (Keneth Ornos) at 0923 290 2128 (Danna Ornos). Huwag po magsend sa ibang number, at pakisend po ng screenshot ng receipt pagkatapos magbayad para ma-verify agad.',
  },
  {
    question: 'Paano po ang Lay-away o Hulugan?',
    answer:
      'Sa Lay-away po, 20% down payment lang ang kailangan para ma-reserve ang item. Pagkatapos, kayo na po ang bahala kung kailan at magkano ang huhulugan, walang interes — ipapadala po namin ang items kapag fully paid na. Paalala po: no cancellation at non-refundable ang lay-away.',
  },
  {
    question: 'Pwede po ba ang Cash on Delivery (COD) at gaano katagal ang delivery?',
    answer:
      'Opo, pwede ang COD nationwide via SPX Express! Metro Manila delivery ay usually 2-3 days, at Provincial ay 4-7 days. Paalala lang po na may "No Open Parcel" policy ang courier bago magbayad.',
  },
  {
    question: 'Paano po ang Bus Shipping at sino ang nagbabayad ng shipping fee?',
    answer:
      'Para sa malalaking orders o rush provincial delivery, pwede po ang Bus Shipping (Victory Liner, Five Star, Partas, Florida, etc.). Kailangan po ay bayad muna ang items bago ipadala dahil walang COD sa bus, at ang actual terminal shipping fee ay ise-send namin sa inyo pagkabook.',
  },
  {
    question: 'Ano ang requirements kung mag-aapply ng Installment?',
    answer:
      'Para sa Installment plan, kailangan lang po i-fill out ang form (Complete Name, Contact Number, Complete Address, FB Account, Birthday, Gmail, plus 2 Character References) at magsend ng photo ng valid ID.',
  },
  // 2026-12-01, from sales' standard replies in the answer library (shipping fee 256x, warranty).
  {
    question: 'Magkano ang shipping fee?',
    answer:
      'System generated po ang shipping fee ng courier, kaya makikita po ang exact amount pagka-book ng order ninyo (depende sa location at laki ng item). COD nationwide po, at sa rider na po babayaran ang shipping fee pagdating ng order.',
  },
  {
    question: 'May warranty po ba ang mga items?',
    answer:
      'Opo, may 7 days replacement warranty po. Kung may sira o depekto pagdating, kunan lang po ng photo o video at i-message agad sa amin para maayos po namin.',
  },
  // Owner approved 2026-11-30; repeat-installment cash-price rule confirmed 2026-12-19.
  {
    question: 'Paano po ang Installment? Magkano ang down payment at ilang buwan?',
    answer:
      'Sa Installment po, makukuha niyo agad ang item. Sa 1st installment, may sariling installment price po ang bawat item (medyo mas mataas sa cash price). Kapag naka-avail at fully paid na po ang inyong unang installment, sa 2nd o susunod ninyong installment ay cash price na po (0% interest / walang tubo — hindi pa po kabilang ang dating COD o Lay-away order). Lahat po ng installment (1st man o 2nd+) ay may half (50%) down payment via COD pagdating ng items, at ang natitirang balance ay huhulugan monthly sa loob ng 3 buwan via GCash. Halimbawa (1st installment): installment price ₱6,500 → ₱3,250 down payment (COD), tapos mga ₱1,085 kada buwan for 3 months. Kailangan lang po munang ipasa ang installment requirements (complete details, 2 character references, valid ID).',
  },
  {
    question: 'Sa susunod o 2nd installment po ba, walang interest na at same na sa cash price? Lahat po ba ng installment may down payment?',
    answer:
      'Opo! Sa unang installment lang po may maliit na interest (installment price). Kapag naka-avail at fully paid na po ang inyong unang installment, sa susunod (2nd+) ninyong installment ay cash price na po (0% interest / walang tubo). Paalala lang po na hindi pa kabilang ang dating COD o Lay-away order — kailangan pong matapos muna ang unang installment. At opo, lahat po ng installment (1st man o 2nd+) ay may 50% down payment (COD pagdating ng parcel), tapos ang natitirang kalahati ay huhulugan monthly sa loob ng 3 buwan via GCash.',
  },
  {
    question: 'Pwede po bang buksan muna ang parcel bago magbayad?',
    answer:
      'Pasensya na po, hindi po pwede: "Strictly No Payment, No Unboxing" po ang policy ng courier, kaya bayaran muna po ang rider bago buksan. Kung may sira o kulang pagbukas, kunan po ng photo o video at i-message agad sa amin para maayos po namin.',
  },
  {
    question: 'Anong oras po ang office hours ninyo?',
    answer:
      'Monday to Saturday po ang office hours namin, 8am-5pm. Pwede po kayong mag-message anytime; sasagutin po namin pagbalik ng office hours.',
  },
  // 2026-12-20: Mined from 662k conversation_logs, 19.2k chatbot_past_answers, dismissed pending_faqs & BUSINESS_WORKFLOW.md.
  {
    question: 'Where are you located? Saan po ang location o address ninyo?',
    answer:
      'Ang office at warehouse po namin ay nasa Columbian International Tower (Unit 3C), Santol St., Sampaloc, Manila. Nagpapadala po kami ng Cash on Delivery (COD) nationwide via SPX Express!',
  },
  {
    question: 'Pwede po ba walk-in, pick-up, o may physical store / showroom po ba kayo?',
    answer:
      'Wala po kaming walk-in retail showroom, pero pwede po ang walk-in pick-up sa Sampaloc, Manila office namin (Monday to Saturday, 8am-5pm) basta naka-order at naka-ready na po muna ang items bago kayo pumunta. I-message lang po muna dito ang order ninyo para maihanda namin at ma-update kayo kapag ready for pick-up na. Kailangan pong bayad (Cash sa office o GCash/Bank) bago i-release ang order.',
  },
  {
    question: 'Pwede po ba Lalamove, Grab, o same-day delivery? May COD po ba sa Lalamove?',
    answer:
      'Opo, pwede po ang Lalamove o Grab pick-up mula sa Sampaloc, Manila office namin (Monday to Saturday, 8am-5pm) kapag ready na po ang order ninyo. Paalala lang po na walang COD sa Lalamove/Grab — kailangan pong bayad muna ang items (via GCash, Maya, o Bank Transfer) bago i-release sa rider, at sa buyer po ang Lalamove/Grab delivery fee.',
  },
  {
    question: 'May free shipping o free delivery po ba kayo? Sino po ang nagbabayad ng shipping fee?',
    answer:
      'Pasensya na po, wala po kaming free shipping — sagot po ng buyer ang shipping fee. System-generated po ng courier ang exact amount depende sa location at laki/bigat ng order, at makikita po ito pagka-book (babayaran sa rider kapag COD).',
  },
  {
    question: 'Ano po ang mga mode of payment ninyo? May BDO, BPI, Maya, PayMaya, bank transfer, o credit card po ba?',
    answer:
      'Tumatanggap po kami ng Cash on Delivery (COD) nationwide, GCash, Maya (PayMaya), at Bank Transfer (BDO at BPI). Wala po kaming credit card payment. Official accounts lang po namin: GCash — 0917 186 9554 (Keneth Ornos) o 0923 290 2128 (Danna Ornos); Maya/PayMaya — 0923 290 2128 (Danna Ornos) lamang; BDO Savings — 012900000463 (Keneth B. Ornos); BPI — 3905842246 (Keneth B. Ornos). Pakisend po ng screenshot ng receipt pagkatapos magbayad para ma-verify ng team.',
  },
  {
    question: 'Paano po mag-order o mag-reserve? How to order / Can I make a purchase?',
    answer:
      'Madali lang po mag-order! I-message lang po dito sa chat ang item/size na napili ninyo, mode of payment (COD, Full Payment, Lay-away, o Installment), at ang inyong complete details: Complete Name, Active Contact Number, at Complete Delivery Address. Para sa Lay-away, may 20% down payment para ma-reserve; para sa Installment, kailangan lang pong i-fill out ang installment form at mag-send ng valid ID.',
  },
  {
    question: 'Ano po ang pagkakaiba (difference) ng Lay-away at Installment?',
    answer:
      'Sa Lay-away po, 20% down payment lang ng cash price (walang interest / 0%), kayo ang bahala kung kailan at magkano ang hulog, at ipapadala po ang item kapag fully paid na (no cancellation / non-refundable). Sa Installment naman po, makukuha niyo agad ang item pagka-approve: kailangan ng requirements (form, valid ID, 2 character references), 50% down payment (COD pagdating ng parcel), at balance over 3 months via GCash (sa 1st installment ay installment price; sa 2nd+ installment pag fully paid na ang 1st installment ay cash price / 0% interest na!).',
  },
  {
    question: 'May Shopee, Lazada, o TikTok Shop po ba kayo? Pwede po ba Shopee checkout?',
    answer:
      'Wala po kaming Shopee, Lazada, o TikTok Shop checkout — direkta po dito sa Facebook Messenger page ng Negosyanteng Pinoy PH ang pag-order. Huwag po mag-alala, pwede po ang Cash on Delivery (COD) nationwide via SPX Express!',
  },
  {
    question: 'Anong courier po ang gamit ninyo? Pwede po ba J&T, LBC, o Flash? Nagde-deliver po ba kayo sa Visayas, Mindanao, o probinsya?',
    answer:
      'Opo, nagpapadala po kami door-to-door COD nationwide — Luzon, Visayas, at Mindanao! Ang main courier po namin ay SPX Express. Kung walang SPX sa area ninyo o bulky/rush provincial order, pwedeng i-check ng team ang ibang options tulad ng J&T o Bus Shipping (Victory Liner, Five Star, Partas, Florida, etc. — payment first sa bus) o Cargo (freight collect).',
  },
  {
    question: 'Nagshi-ship po ba kayo abroad / international? OFW po ako, paano mag-order para sa pamilya sa Pilipinas?',
    answer:
      'Dito lang po sa Pilipinas (nationwide) ang delivery namin — wala pa pong international shipping. Pero pwedeng-pwede pong umorder ang mga OFW para ipadala sa pamilya ninyo sa Pilipinas! Pwede pong COD sa tatanggap, o pwede niyo pong i-prepay ang items at shipping fee via GCash, Maya, o Bank Transfer (BDO/BPI) para ₱0 na lang ang babayaran ng pamilya ninyo pagdating ng parcel.',
  },
  {
    question: 'May discount, tawad, freebies, wholesale, o reseller price po ba kayo?',
    answer:
      'Fixed price na po ang aming cash at sale prices para siguradong sulit at de-kalidad ang items. Wala po kaming reseller group chat, pero pwedeng-pwede po kayong mag-post ng aming items at kayo na ang bahala sa inyong mark-up. Para sa maramihang / bulk orders, i-message lang po ang exact items at quantity para ma-check ng aming team.',
  },
  {
    question: 'Legit po ba kayo? Paano kung may sira, basag, yupi, o kulang pagdating ng parcel?',
    answer:
      'Opo, legit po ang Negosyanteng Pinoy PH! Nasa Columbian International Tower, Santol St., Sampaloc, Manila ang aming office, at COD nationwide po via SPX Express. May 7 days replacement warranty po ang items — importante lang po na kumuha ng malinaw na unboxing video habang binubuksan ang parcel (pagkatapos magbayad sa rider) para kung may sira, basag, o kulang ay madali po itong ma-check at maayos ng aming team.',
  },
  {
    question: 'Pwede po bang mag-cancel, magpalit ng item, magpasabay (combine order), o mag-return/exchange?',
    answer:
      'Kung hindi pa po na-pack o na-ship ang COD order, pwede pong i-request sa team ang pagdagdag/pagpasabay ng item o pag-adjust ng delivery date. Para sa Lay-away, paalala po na no cancellation at non-refundable ito. Wala po kaming walk-in returns — kung may sira o depekto ang item sa loob ng 7 days replacement warranty, pakisend po ang unboxing video/photo dito sa chat para ma-review at ma-assist kayo ng aming team.',
  },
  {
    question: 'Kailan po ma-ship ang order ko at paano ko po ito ma-track?',
    answer:
      'Karaniwan po ay 2-3 days ang processing bago ma-ship out (para sa installment, may verification call/approval muna; para sa lay-away, ipapadala kapag fully paid na). Kapag na-pack at na-book na po sa courier, magse-send po ang team namin ng actual photo ng items, exact total payables, at SPX tracking number (https://spx.ph/track) dito sa chat. Delivery time pagka-ship ay usually 2-3 days sa Metro Manila at 4-7 days sa Provincial.',
  },
  {
    question: 'Induction compatible po ba ang cookware ninyo? Pwede ba sa gas o electric stove? Makapal po ba at hindi kinakalawang?',
    answer:
      'Depende po sa specific item — marami sa aming stainless cookware (tulad ng Vichelena sets, Kaisa Villa induction sets, at selected pressure cookers/kettles) ay pwede sa gas, electric, at induction stove, at makapal na food-grade stainless steel na pang-matagalan. Sabihin lang po ang exact item na gusto ninyo para ma-check natin kung induction-ready o dishwasher-safe ito base sa specs!',
  },
];

const FAQ_STOPWORDS = new Set([
  'the', 'and', 'for', 'are', 'you', 'can', 'your', 'with', 'this', 'that', 'what', 'how', 'much',
  'have', 'has', 'does', 'did', 'will', 'check', 'price', 'product', 'item', 'items', 'ang', 'mga',
  'may', 'meron', 'mayroon', 'wala', 'po', 'opo', 'mam', 'maam', 'madam', 'sir', 'ate', 'kuya',
  'ninyo', 'nyo', 'niyo', 'ito', 'iyan', 'yan', 'yung', 'ung', 'yong', 'ano', 'anong', 'ba', 'na',
  'sa', 'ng', 'ko', 'mo', 'namin', 'kami', 'kayo', 'para', 'lang', 'lng', 'naman', 'kasi', 'pero',
  'dito', 'doon', 'magkano', 'presyo', 'available', 'avail', 'pwede', 'puwede', 'pede', 'hello',
  'hi', 'please', 'pls', 'salamat', 'thank', 'thanks', 'pila', 'ba?',
]);

const FAQ_INTENT_RULES: Array<{ queryRe: RegExp; faqRe: RegExp; boost: number }> = [
  {
    queryRe: /\b(where\s+are\s+you|located|location|address|lugar|pwesto|branch|taga\s*saan|taga\s*san|saan\s+po|san\s+po)\b/i,
    faqRe: /Columbian International Tower|Where are you located/i,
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
    queryRe: /\b(j&t|jnt|lbc|flash\s+express|ninjavan|visayas|mindanao|probinsya|provincial|anong\s+courier|courier)\b/i,
    faqRe: /Luzon, Visayas, at Mindanao|main courier/i,
    boost: 0.88,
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
    queryRe: /\b(wholesale|reseller|bulk|maramihan|discount|tawad|freebie|freebies)\b/i,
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
    queryRe: /\b(track|tracking|kailan.*ship|kelan.*ship|ship\s+out|ilang\s+araw|gaano\s+katagal|how\s+long)\b/i,
    faqRe: /spx\.ph\/track|2-3 days ang processing/i,
    boost: 0.87,
  },
  {
    queryRe: /\b(induction|gas\s+stove|electric\s+stove|dishwasher|kalawang|rust|304|stainless.*makapal|makapal.*stainless)\b/i,
    faqRe: /induction-ready o dishwasher-safe/i,
    boost: 0.89,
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
    queryRe: /\b(requirements|valid\s+id|character\s+reference)\b/i,
    faqRe: /Para sa Installment plan, kailangan lang po i-fill out/i,
    boost: 0.88,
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
