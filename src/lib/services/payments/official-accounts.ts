export type ReceiverCheckStatus =
  | 'matched'
  | 'wrong_account'
  | 'receiver_not_shown'
  | 'cash_mismatch'
  | 'not_applicable';

export type OfficialChannel = 'GCash' | 'Maya' | 'BPI' | 'BDO';

export interface OfficialAccount {
  id: string;
  channel: OfficialChannel;
  number: string;
  normalized: string;
  last4: string;
  label: string;
  ownerName?: string;
}

export const OUR_GCASH_NUMBERS = ['9171869554', '9232902128'] as const;
export const OUR_MAYA_NUMBERS = ['9232902128'] as const;
export const OUR_BPI_ACCOUNTS = ['3905842246'] as const;
export const OUR_BDO_ACCOUNTS = ['012900000463'] as const;

export const OFFICIAL_ACCOUNTS: OfficialAccount[] = [
  { id: 'gcash_9554', channel: 'GCash', number: '09171869554', normalized: '9171869554', last4: '9554', label: 'GCash ·9554', ownerName: 'Keneth Ornos' },
  { id: 'gcash_2128', channel: 'GCash', number: '09232902128', normalized: '9232902128', last4: '2128', label: 'GCash ·2128', ownerName: 'Danna Ornos' },
  { id: 'maya_2128', channel: 'Maya', number: '09232902128', normalized: '9232902128', last4: '2128', label: 'Maya ·2128' },
  { id: 'bpi_2246', channel: 'BPI', number: '3905842246', normalized: '3905842246', last4: '2246', label: 'BPI ·2246' },
  { id: 'bdo_0463', channel: 'BDO', number: '012900000463', normalized: '012900000463', last4: '0463', label: 'BDO ·0463' },
];

export interface ReceiverInspection {
  status: ReceiverCheckStatus;
  matchedAccount: string | null;
  detectedChannel: string | null;
  others: string[];
  looksLikeDigitalReceipt: boolean;
}

/**
 * Characters apps use to hide digits, plus what OCR often turns "*" into
 * (e.g. "917*****54" read as 917"""""54 or 917°°°°°54).
 */
const MASK = String.raw`*•●·xX#"'°∗＊※⁎`;
const MASK_CLASS = `[${MASK}]`;
const MASK_RUN = String.raw`[\s${MASK}-]*`;

function hasMaskedLast4(flat: string, last4: string): boolean {
  const maskedRe = new RegExp(String.raw`(?:${MASK_CLASS}{2,}${MASK_RUN}|ending\s+in\s+)${last4}\b(?![.,]\d)`, 'i');
  return maskedRe.test(flat);
}

/**
 * Phone masked in the middle, e.g. "917*****54" or "0923•••••28" (remittance apps).
 * Matches when the visible start and end are the start and end of `normalized` (9XXXXXXXXX).
 */
function hasMaskedMiddlePhone(flat: string, normalized: string): boolean {
  const re = new RegExp(String.raw`(?:(?:\+?\s*63|\b0)[\s-]*|(?<!\d))(9\d{2})[\s-]*${MASK_CLASS}{3,}${MASK_RUN}(\d{2,4})\b`, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(flat)) !== null) {
    if (normalized.startsWith(m[1]) && normalized.endsWith(m[2])) return true;
  }
  return false;
}

/**
 * The account holder's name on the receipt, for screenshots that hide the number or
 * show only part of it (owner, 2026-12-04: "sometimes they don't show the number, sometimes
 * just a part of the GCash number"; e.g. an HKD remittance with "Recipient Kenneth Ornoz",
 * whose "917*****54" Tesseract read as "7**kkk 54").
 * Full names with common misspellings (Kenneth/Keneth, Ornos/Ornoz), or GCash's masked form
 * ("KE****H O****S", "DA**A O***S"). Keneth = GCash 0917 186 9554, Danna = 0923 290 2128.
 */
const SURNAME = '[O0]RN[O0][SZ5]';
const MIDDLE = String.raw`(?:\s+[A-Z]\.?){0,2}`;
const MASKED_MIDDLE = String.raw`(?:\s+[A-Z]${MASK_CLASS}*\.?)?`;
const OWNER_NAMES: { who: 'Keneth' | 'Danna'; full: RegExp; masked: RegExp }[] = [
  {
    who: 'Keneth',
    full: new RegExp(String.raw`\bKEN{1,2}ETH\b${MIDDLE}\s+${SURNAME}\b|\b${SURNAME},?\s+KEN{1,2}ETH\b`, 'i'),
    masked: new RegExp(String.raw`\bKE${MASK_CLASS}{2,8}H${MASKED_MIDDLE}\s+O${MASK_CLASS}{2,8}[SZ]\b`, 'i'),
  },
  {
    who: 'Danna',
    full: new RegExp(String.raw`\bDAN{1,2}A\b${MIDDLE}\s+${SURNAME}\b|\b${SURNAME},?\s+DAN{1,2}A\b`, 'i'),
    masked: new RegExp(String.raw`\bDA${MASK_CLASS}{1,8}A${MASKED_MIDDLE}\s+O${MASK_CLASS}{2,8}[SZ]\b`, 'i'),
  },
];

export function findOwnerName(text: string): 'Keneth' | 'Danna' | null {
  const flat = (text || '').replace(/\s+/g, ' ');
  for (const n of OWNER_NAMES) {
    if (n.full.test(flat) || n.masked.test(flat)) return n.who;
  }
  return null;
}

/**
 * Inspects OCR/chat text + logged payment method against all accepted official accounts:
 * - GCash: 0917 186 9554, 0923 290 2128
 * - PayMaya / Maya: ONLY 0923 290 2128
 * - BPI: 3905842246
 * - BDO: 012900000463
 */
export function inspectPaymentReceiver(
  text: string,
  paymentMethod?: string | null,
): ReceiverInspection {
  const flat = (text || '').replace(/\s+/g, ' ').trim();
  const compactDigits = flat.replace(/[\s-]/g, '');
  const methodLower = (paymentMethod || '').toLowerCase();

  const hasGcash = /\b(?:gcash|g-?xchange|express\s*send)\b/i.test(flat) || methodLower === 'gcash';
  const hasMaya = /\b(?:paymaya|maya)\b/i.test(flat) || methodLower === 'maya' || methodLower === 'paymaya';
  const hasBpi = /\bbpi\b|bank\s+of\s+the\s+philippine\s+islands/i.test(flat);
  const hasBdo = /\bbdo\b|banco\s+de\s+oro/i.test(flat);
  const hasBank =
    hasBpi ||
    hasBdo ||
    /\b(?:instapay|pesonet|bank\s*transfer|unionbank|metrobank|landbank|chinabank|rcbc|pnb|security\s*bank|eastwest|ubp)\b/i.test(flat) ||
    methodLower === 'bank transfer';

  const looksLikeDigitalReceipt =
    hasGcash ||
    hasMaya ||
    hasBank ||
    /\b(?:ref\.?\s*no\.?|reference|successfully\s+(?:sent|transferred)|amount\s+sent|total\s+amount\s+sent|transfer\s+to)\b/i.test(flat);

  const detectedChannel = hasBpi
    ? 'BPI'
    : hasBdo
      ? 'BDO'
      : hasMaya && !hasGcash
        ? 'Maya'
        : hasGcash
          ? 'GCash'
          : hasBank
            ? 'Bank Transfer'
            : null;

  // 1. Check BPI (3905842246) & BDO (012900000463) first so cross-channel transfers
  //    (e.g. GCash app -> BPI 3905842246) match the bank account instead of failing GCash check.
  if (compactDigits.includes('3905842246') || ((hasBpi || hasBank) && hasMaskedLast4(flat, '2246'))) {
    return { status: 'matched', matchedAccount: 'BPI ·2246', detectedChannel: 'BPI', others: [], looksLikeDigitalReceipt: true };
  }
  if (
    compactDigits.includes('012900000463') ||
    compactDigits.includes('12900000463') ||
    ((hasBdo || hasBank) && hasMaskedLast4(flat, '0463'))
  ) {
    return { status: 'matched', matchedAccount: 'BDO ·0463', detectedChannel: 'BDO', others: [], looksLikeDigitalReceipt: true };
  }

  // 2. Extract PH mobile numbers (normalized to 10-digit 9XXXXXXXXX)
  const rawPhones = flat.match(/(?:\+\s*63|\b63|\b0)[\s-]*9\d{2}[\s-]*\d{3}[\s-]*\d{4}\b/g) || [];
  const phones = Array.from(new Set(rawPhones.map((p) => p.replace(/\D/g, '').slice(-10))));

  const isExclusiveMaya = hasMaya && !hasGcash;
  if (isExclusiveMaya) {
    // Maya: ONLY 0923 290 2128 is accepted (NOT 0917 186 9554)
    if (phones.includes('9232902128') || hasMaskedLast4(flat, '2128') || hasMaskedMiddlePhone(flat, '9232902128')) {
      return { status: 'matched', matchedAccount: 'Maya ·2128', detectedChannel: 'Maya', others: [], looksLikeDigitalReceipt: true };
    }
  } else {
    if (phones.includes('9171869554') || hasMaskedLast4(flat, '9554') || hasMaskedMiddlePhone(flat, '9171869554')) {
      return { status: 'matched', matchedAccount: 'GCash ·9554', detectedChannel: detectedChannel || 'GCash', others: [], looksLikeDigitalReceipt: true };
    }
    if (phones.includes('9232902128') || hasMaskedLast4(flat, '2128') || hasMaskedMiddlePhone(flat, '9232902128')) {
      const label = hasMaya && !hasGcash ? 'Maya ·2128' : 'GCash ·2128';
      return { status: 'matched', matchedAccount: label, detectedChannel: detectedChannel || 'GCash', others: [], looksLikeDigitalReceipt: true };
    }
  }

  // 3. Collect non-matching account numbers (other PH mobile numbers + labeled bank accounts)
  const otherAccounts: string[] = phones.map((p) => `0${p}`);

  const acctRegex = /\b(?:account(?:\s*(?:no\.?|number|#))?|acct\.?(?:\s*(?:no\.?|#))?|to\s+(?:account|bpi|bdo|bank)|recipient(?:'s)?\s+account)\s*[:#\-]?\s*([*•●·xX0-9\s-]{4,20})/gi;
  let match: RegExpExecArray | null;
  while ((match = acctRegex.exec(flat)) !== null) {
    const rawVal = match[1].trim();
    const digits = rawVal.replace(/\D/g, '');
    if (digits === '3905842246' || digits === '012900000463' || digits === '12900000463') continue;
    // Skip 13-digit GCash reference numbers & date-like prefixes
    if (digits.length === 13 || /^202[4-9]/.test(digits)) continue;
    if (digits.length >= 8 && digits.length <= 12) {
      otherAccounts.push(digits);
    } else if (/[*•●·xX]{2,}[\s*•●·xX-]*\d{4}\b/.test(rawVal)) {
      const last4 = rawVal.match(/(\d{4})\b/)?.[1];
      if (last4 && !['9554', '2128', '2246', '0463'].includes(last4)) {
        otherAccounts.push(`****${last4}`);
      }
    }
  }

  const dedupedOthers = Array.from(new Set(otherAccounts));

  // 4. No other account shown, but the receipt names one of us as the recipient.
  if (dedupedOthers.length === 0) {
    const owner = findOwnerName(flat);
    if (owner && !(isExclusiveMaya && owner !== 'Danna')) {
      const channel = isExclusiveMaya ? 'Maya' : hasBank && !hasGcash ? 'Bank' : 'GCash';
      return {
        status: 'matched',
        matchedAccount: `${channel} (name: ${owner})`,
        detectedChannel: detectedChannel || channel,
        others: [],
        looksLikeDigitalReceipt: true,
      };
    }
  }

  if (dedupedOthers.length > 0) {
    return {
      status: 'wrong_account',
      matchedAccount: null,
      detectedChannel,
      others: dedupedOthers,
      looksLikeDigitalReceipt,
    };
  }

  return {
    status: 'receiver_not_shown',
    matchedAccount: null,
    detectedChannel,
    others: [],
    looksLikeDigitalReceipt,
  };
}
