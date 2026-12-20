/**
 * Core verified store FAQs (`CORE_STORE_FAQS`).
 * Matching logic lives in `./chatbot-faq-matcher.ts`.
 */
export { scoreFaqKeywordMatch } from './chatbot-faq-matcher';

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
      'Para sa Installment plan, kailangan lang po i-fill out ang form (Complete Name, Contact Number, Complete Address, FB Account, Birthday, Birthplace, Gmail, plus 2 adult Character References — pwede po ang asawa o kasama sa bahay, huwag lang minor) at magsend ng photo ng kahit anong government-issued valid ID (tanggap po ang physical o digital ID). Karaniwan pong 1-3 days ang approval.',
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
  // Owner approved 2026-11-30; repeat-installment & 2-mo/1-active/late-fee rules confirmed 2026-12-20.
  {
    question: 'Paano po ang Installment? Magkano ang down payment at ilang buwan?',
    answer:
      'Sa Installment po, generally 1 active installment at a time lang (pwede pong multiple items sa isang installment basta ma-approve). Sa 1st installment ay installment price ang gamit; kapag fully paid na ang 1st installment, sa 2nd+ installment ay cash price na po (0% interest / walang tubo — hindi kabilang ang dating COD o Lay-away order). Lahat ng installment ay may 50% down payment + shipping fee (pwedeng COD sa rider o GCash). Ang balance ay 2 months to pay kung nasa ₱1,000 lang ang halaga, at 3 months to pay via GCash kung mas mataas sa ₱1,000 (sa mga 3+ times nang nakapag-installment, pwedeng i-extend o i-negotiate ang terms). May late fee po kapag na-late sa due date, at kung sakaling hindi ma-approve (napakabihira) ay ibabalik po ang naibayad. Kailangan lang munang ipasa ang form, valid ID, at 2 adult references.',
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
  // 2026-12-20: Mined from 662k conversation_logs, 19.2k chatbot_past_answers, & owner-confirmed rules.
  {
    question: 'Where are you located? Saan po ang location o address ninyo?',
    answer:
      'Ang office at warehouse po namin ay nasa 3rd Floor, Columbian International Tower, Santol St., Sampaloc, Manila. Nagpapadala po kami ng Cash on Delivery (COD) nationwide via SPX Express!',
  },
  {
    question: 'Pwede po ba walk-in, pick-up, o may physical store / showroom po ba kayo?',
    answer:
      'Wala po kaming walk-in retail showroom, pero pwede po ang walk-in pick-up sa 3rd Floor, Columbian International Tower, Santol St., Sampaloc, Manila (Monday to Saturday, 8am-5pm) basta naka-order at naka-ready na po muna ang items bago kayo pumunta. I-message lang po muna dito ang order ninyo para maihanda namin at ma-update kayo kapag ready for pick-up na. Kailangan pong bayad (Cash sa office o GCash/Bank) bago i-release ang order.',
  },
  {
    question: 'Pwede po ba Lalamove, Grab, o same-day delivery? May COD po ba sa Lalamove?',
    answer:
      'Opo, pwede po ang Lalamove o Grab pick-up mula sa 3rd Floor, Columbian International Tower, Santol St., Sampaloc, Manila (Monday to Saturday, 8am-5pm) kapag ready na po ang order ninyo. Paalala lang po na walang COD sa Lalamove/Grab — kailangan pong bayad muna ang items (via GCash, Maya, o Bank Transfer) bago i-release sa rider, at sa buyer po ang Lalamove/Grab delivery fee.',
  },
  {
    question: 'May free shipping o free delivery po ba kayo? Sino po ang nagbabayad ng shipping fee?',
    answer:
      'Pasensya na po, wala po kaming free shipping — sagot po ng buyer ang shipping fee. System-generated po ng courier ang exact amount depende sa location at laki/bigat ng order, at makikita po ito pagka-book (babayaran sa rider kapag COD).',
  },
  {
    question: 'Ano po ang mga mode of payment ninyo? May BDO, BPI, Maya, PayMaya, bank transfer, o credit card po ba?',
    answer:
      'Tumatanggap po kami ng Cash on Delivery (COD) nationwide, GCash, Maya (PayMaya), Bank Transfer (BDO at BPI), at remittance (Palawan Express / Western Union in PHP only). Wala po kaming credit card payment. Official accounts: GCash — 0917 186 9554 (Keneth Ornos) o 0923 290 2128 (Danna Ornos); Maya/PayMaya — 0923 290 2128 (Danna Ornos) lamang; BDO Savings — 012900000463 (Keneth B. Ornos); BPI — 3905842246 (Keneth B. Ornos); Palawan/Western Union (PHP) — Keneth B. Ornos (single "N" lang po). Pakisend ng screenshot ng receipt pagkatapos magbayad.',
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
    question: 'Anong courier po ang gamit ninyo? Pwede po ba J&T, Flash, o LBC? Nagde-deliver po ba kayo sa Visayas, Mindanao, o probinsya?',
    answer:
      'Opo, nagpapadala po kami nationwide — Luzon, Visayas, at Mindanao! SPX Express ang main courier namin, pero kung hindi abot ng SPX ang area ninyo, gumagamit po kami ng ibang courier tulad ng Flash Express, J&T, o LBC basta abot kayo (may Bus Shipping din na payment-first at Cargo kung bulky). Paalala lang po na hindi namin ma-guarantee ang exact delivery date dahil courier po ang naghahatid.',
  },
  {
    question: 'Nagshi-ship po ba kayo abroad / international? OFW po ako, paano mag-order para sa pamilya sa Pilipinas?',
    answer:
      'Dito lang po sa Pilipinas (nationwide) ang delivery namin — wala pa pong international shipping. Pero pwedeng-pwede pong umorder ang mga OFW para ipadala sa pamilya ninyo sa Pilipinas! Pwede ang COD, prepaid (GCash, Maya, BDO, BPI, Palawan/Western Union in PHP), Lay-away, at eligible din po ang mga OFW sa regular Installment (same requirements at approval process).',
  },
  {
    question: 'May discount, tawad, wholesale, o reseller price po ba kayo?',
    answer:
      'Fixed price na po ang aming cash at sale prices para siguradong sulit at de-kalidad ang items. Wala po kaming reseller group chat, pero pwedeng-pwede po kayong mag-post ng aming items at kayo na ang bahala sa inyong mark-up. Para sa maramihang / bulk / per-box orders, i-message lang po ang exact items at quantity para ma-check ng aming team.',
  },
  {
    question: 'Legit po ba kayo? Paano kung may sira, basag, yupi, o kulang pagdating ng parcel?',
    answer:
      'Opo, legit po ang Negosyanteng Pinoy PH! Nasa 3rd Floor, Columbian International Tower, Santol St., Sampaloc, Manila ang aming office, at COD nationwide po via SPX Express. May 7 days replacement warranty po ang items — importante lang po na kumuha ng malinaw na unboxing video habang binubuksan ang parcel (pagkatapos magbayad sa rider) para kung may sira, basag, o kulang ay madali po itong ma-check at maayos ng aming team.',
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
      'Depende po sa specific item — marami sa aming stainless cookware (tulad ng Vichelena sets, Kaisa Villa induction sets, at selected pressure cookers/kettles) ay pwede sa gas, electric, at induction stove, at makapal na food-grade stainless steel na pang-matagalan. Sabihin lang po ang exact item na gusto ninyo para ma-check natin kung induction-ready ito base sa specs!',
  },
  // 6 new owner-confirmed FAQs (2026-12-20)
  {
    question: 'Pwede po ba ang Palawan Express o Western Union remittance? Ano po ang exact receiver name?',
    answer:
      'Opo, tumatanggap kami ng Palawan Express at Western Union (in Philippine Pesos / PHP only — hindi po Dollars). Pakigamit po ang exact receiver name na Keneth B. Ornos (single "N" lang po ang Keneth) at i-send po dito sa chat ang receipt/control number pagkatapos magpadala para ma-verify ng team.',
  },
  {
    question: 'Pwede po bang partial payment muna sa GCash tapos COD ang balance? Paano kung ayaw mag-send ng receipt photo o nag-error ang GCash?',
    answer:
      'Opo, pwede pong magbayad ng partial advance payment (via GCash, Maya, o Bank) tapos COD na lang ang natitirang balance pagdating ng parcel. Kung mag-error o limit ang isang GCash number, pwede pong mag-send sa kabilang official GCash, Maya (0923 290 2128 Danna Ornos), BDO (012900000463), o BPI (3905842246). Kung ayaw mag-send ng picture ng receipt, i-type lang po dito ang Reference Number, Exact Amount, Date/Time, at Sender Name para ma-verify ng team.',
  },
  {
    question: 'Pwede po bang i-guarantee ang exact delivery date, specific time, o Sunday delivery?',
    answer:
      'Pasensya na po, hindi po namin maga-guarantee ang exact delivery date, oras, o Sunday delivery dahil courier company (SPX/J&T/Flash) ang naghahatid ng parcel pagka-ship out. Pwede po naming i-note ang preferred ship-out date ninyo bago ma-pack, at tatawag o magte-text po ang rider kapag out for delivery na.',
  },
  {
    question: 'May hotline, contact number, o video call po ba kayo?',
    answer:
      'Dito po sa official Negosyanteng Pinoy PH Facebook Messenger page ang aming customer service (Monday to Saturday, 8am-5pm). Kung gusto po ninyo ng call o video call para sa verification/transparency, pwede po tayong mag-Messenger call o video call dito sa page!',
  },
  {
    question: 'Kasama ba ang takip sa piece count ng Vichelena? May whistling kettle ba ang 8pcs? Made in Germany ba ito?',
    answer:
      'Opo, kasama sa piece count ang bawat takip/lid (hal. 6pcs = 3 kaserola + 3 takip; 8pcs = 4 kaserola + 4 takip). Ang Vichelena 8pcs ay walang kasamang whistling kettle — sa Vichelena 12pcs lang po ang may whistling kettle (5 cookware + 1 whistling kettle + 6 takip). Ang Vichelena ay designed in Germany.',
  },
  {
    question: 'Legit 304 / 18-10 stainless steel ba? Bakit dumidikit ang magnet? May coated non-stick ba at naka-season na ba?',
    answer:
      'May mga items kaming SUS 304 / 18-10 food-grade stainless (hal. Vichelena, piling rice barrels, dish racks), at normal pong dumikit ang magnet sa ilalim (base) ng induction-ready stainless cookware dahil kailangan ito para gumana sa induction stove. Nagbebenta pa rin po kami ng coated/granite non-stick pans bukod sa uncoated stainless. Hindi pa po naka-season ang mga bagong wok/kawa pagdating — hugasan muna ng warm soapy water at painitin bago lagyan ng mantika para hindi dumikit ang luto.',
  },
];
