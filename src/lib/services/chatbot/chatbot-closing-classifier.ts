import type { ChatbotTopicRule } from '@/types';
import type { GeneratedChatbotReply } from './chatbot-reply-engine';
import { isStickerImageUrl } from './meta-thread-state';

const CONFIRMATION_PROMPT_RE =
  /\b(confirm|proceed|ituloy|tuloy\s+na|pa-?send\s+po|paki-?send|paki-?check|pa-?check|tama\s+(?:po|ba)|name\s+and\s+address|delivery\s+address|contact\s+number|mobile\s+number|aling?\s+(?:size|color|kulay|variant)|anong?\s+(?:size|color|kulay|variant|payment)|ilang?\s+(?:pcs|piraso|set|sets)|pwede\s+(?:po\s+)?(?:ba|bang)|ok(?:ay|s)?\s+(?:lang\s+)?(?:po\s+)?ba|go\s+(?:na\s+)?po\s+ba|palitan|substitute|ipaship\s+(?:na\s+)?po\s+ba|ipadala\s+(?:na\s+)?po\s+ba|isabay\s+(?:na\s+)?po\s+ba|pa-?cancel|i-?cancel|cancel\s+(?:po\s+)?(?:ba|na)|i-?hold|ipahold|hold\s+(?:po\s+)?(?:ba|muna))\b/i;

const GENERIC_CLOSING_QUESTION_RE =
  /\b(may\s+iba\s+pa\s+(?:po\s+)?ba|anything\s+else)\b/i;

const NON_CLOSING_CONTENT_RE =
  /\b(magkano|mgk?a?n[ou]|magk?a?n[ou]|hm|how|price|avail|available|order|cancel|bayad|paid|gcash|ship|deliver|track|tract|status|follow\s*up|update\s+po|may\s+update|kelan|kailan|kaylan|saan|ano|alin|ilan|pwede|puwede|pede|palit|dagdag|kulang|sira|basag|refund|issue|problem|upi|dent|scratch|gasgas|kalawang|rust|missing|nawala|hold|wait|hintay|bukas|mamaya|next|sahod|reserve|mine|kuha|bili|bibili|patingin|pic|photo|video|installment|lay-?away|hulog|cod|takip|maliit|liit|doble|singil|insurance)\b/i;

const NEGATED_RECEIVED_RE =
  /\b(?:hindi|hnd|hndi|di|d|wala|wla)\b(?:\s+\w+){0,4}\s+(?:pa|pang|rin|din|po)?\s*(?:natanggap|tanggap|dumating|darating|received?|recieved|rcvd|na-?received?|nadeliver(?:ed)?|na\s*deliver(?:ed)?|nakuha|kuha)\b|\b(?:not|never|haven'?t|hasn'?t|didn'?t|did\s+not|still\s+not|no)\s+(?:yet\s+)?(?:received?|recieved|rcvd|delivered|arrived|got|gotten)\b|\b(?:hindi|hnd|hndi|di|wala)\s+(?:pa|ko\s+pa|po\s+pa|pa\s+po|pa\s+rin|pa\s+din)\b|\b(?:dipa|hndpa)\b/i;

const COMPLAINT_OR_ISSUE_RE =
  /\b(upi|yupi|nayupi|mayupi|dent|dented|sira|basag|kulang|missing|nawala|wala(?:ng)?(?:\s+\w+){0,4}\s+(?:takip|lid|handle|hawakan|turnilyo|screw|cord|wire|kable|plug|manual|box|kutsara|steamer|tray|rack|gulong|wheel|part|parts|item|kasama)|mali|maliit|scratch|scratches|gasgas|sharp|deform|kalawang|rust|rusting|rusted|damage|damaged|defect|defective|broken|bent|loose|butas|punit|bungi|tabingi|baluktot|luwag|maluwag|natanggal|tanggal|putol|naputol|sunog|madumi|amoy|basa|crack|cracked|leak|leaking|issue|reklamo|complain|cancel|refund|return|replace|palit|exchange|wrong|disappoint|matagal|tagal|delay|delayed|wala\s+pa|hindi\s+pa|ayaw\s+(?:gumana|uminit|mag-?on|bumukas|sumara|umikot)|(?:not|hindi|hnd|di)\s+(?:po\s+)?(?:working|gumagana|umiinit|nag-?on|bumubukas|sumasara|kasya|tugma|pareho|pantay|kumpleto)|ibang\s+(?:kulay|color|size|sukat|item|design|model|order|dumating)|maling\s+(?:kulay|color|size|sukat|item|order)|sobra(?:ng)?\s+(?:singil|bayad|liit|nipis|init)|overcharg\w*|bakit|but|pero|kaso|kaya\s+lang|problem|problema|doble|singil)\b/i;

const RECEIVED_ORDER_PHRASE_RE =
  /\b(received|recieved|rcvd|natanggap|tanggap|dumating|nadelivered|nakuha)\b((?:[ \t]+(?:na|n|po|napo|ko|kuna|namin|ng|ang|yung|ung|my|the|our|family|mama|papa|asawa|anak|maam|mam|sir|sis|ms)){0,8})[ \t]+orders?\b/gi;

const MY_ORDER_PHRASE_RE =
  /\b(?:yung|ung|ang|my|our)?[ \t]*order[ \t]+(?:ko|kung|kong|namin|niya|nya)\b/gi;

const QUESTION_OR_ACTION_RE =
  /\?|\b(magkano|mag\s+kano|mgk?a?n[ou]|magk?a?n[ou]|hm|hmp|how\s+much|price|presyo|pila|sukat|size|sizes|avail|available|order|pa-?order|orderin|mag-?order|order\s+(?:pa|ulit|din|rin)|reserve|pa-?reserve|mine|bili|bibili|bumili|pabili|kukuha|kuha\s+(?:pa|ulit|ako|po)|dagdag|padagdag|add|isama|pasama|pasabay|installment|hulugan|lay-?away|layaway|hulog|gcash|paid|bayad|payment|balance|balanse|remaining|sf|shipping|pa-?deliver|ideliver|i-?deliver|mag-?deliver|ipaship|i-?ship|kailan|kelan|kaylan|tracking|track|tract|nasaan|update|follow\s*up|bukas|katapusan|susunod|next|patingin|pic|photo|video|send\s+ko|paano|pano|pwede|puwede|pede|ilan|ilang|saan|ano|anong|alin|aling|isa\s+pa)\b/i;

const HAPPY_RECEIVED_RE =
  /\b(received|recieved|rcvd|natanggap|tanggap\s+ko\s+na|dumating\s+na|na\s*delivered|nadelivered|nakuha\s+(?:ko|kuna|ko\s+na))\b/i;

const POSITIVE_FEEDBACK_RE =
  /\b(?:maganda|sobrang\s+ganda|love\s+it|happy\s+holidays)\b/i;

export const PRICE_QUOTE_RE = /₱\s*\d|(?:\bphp|\bp)\s*\d{3,}/i;

export interface ClosingTranscriptEntry {
  sender: 'customer' | 'agent' | 'bot' | 'sales' | 'our_bot' | 'meta_ai';
  text: string;
  createdAt?: string;
}

export function analyzeEarlierClosingContext(
  earlierTranscript?: ClosingTranscriptEntry[]
): {
  lastNonCustomerText: string | null;
  blockedByPrompt: boolean;
  lastWasNonGenericQuestion: boolean;
  lastWasStatement: boolean;
} {
  let lastNonCustomerText: string | null = null;
  if (earlierTranscript) {
    for (let i = earlierTranscript.length - 1; i >= 0; i--) {
      const entry = earlierTranscript[i];
      if (entry.sender === 'customer') continue;
      lastNonCustomerText = entry.text || '';
      break;
    }
  }
  const blockedByPrompt = Boolean(
    lastNonCustomerText && CONFIRMATION_PROMPT_RE.test(lastNonCustomerText)
  );
  const lastWasNonGenericQuestion = Boolean(
    lastNonCustomerText &&
      lastNonCustomerText.includes('?') &&
      !GENERIC_CLOSING_QUESTION_RE.test(lastNonCustomerText)
  );
  const lastWasStatement = Boolean(
    lastNonCustomerText && !lastNonCustomerText.includes('?')
  );
  return {
    lastNonCustomerText,
    blockedByPrompt,
    lastWasNonGenericQuestion,
    lastWasStatement,
  };
}

const GRATITUDE_WORDS = new Set([
  'ty', 'tysm', 'tnx', 'thx', 'thanks', 'thank',
  'salamat', 'slamat', 'salamt', 'salmat', 'tyvm', 'appreciate',
]);

const AFFIRMATIVE_WORDS = new Set([
  'yes', 'oo', 'opo', 'sige', 'cge', 'sege', 'sge', 'ok', 'okay', 'okey', 'oky',
]);

const COURTESY_CLOSING_WORDS = new Set([
  ...GRATITUDE_WORDS,
  'you', 'u', 'so', 'much', 'very', 'po', 'opo', 'poh', 'napo', 'maraming', 'madami', 'madaming',
  'ok', 'okay', 'oki', 'okie', 'oky', 'okey', 'cge', 'sige', 'sge', 'sege', 'noted', 'copy', 'yes',
  'lang', 'lng', 'na', 'din', 'rin', 'naman', 'ay', 'ng', 'maam', 'mam', 'madam', 'sir', 'sis', 'ate', 'kuya', 'boss', 'ms', 'admin',
  'sa', 'for', 'the', 'info', 'update', 'reply', 'response', 'sagot', 'tulong', 'help', 'time',
  'no', 'problem', 'problemo', 'prob', 'worries',
  'god', 'bless', 'ingat', 'take', 'care', 'have', 'a', 'good', 'day', 'night', 'morning', 'afternoon', 'evening',
  'pooo', 'poo', 'he', 'ah', 'ahh', 'ahhh', 'hehe', 'hehehe', 'hihi', 'haha',
]);

const PASSIVE_ACK_CORE = new Set(['noted', 'copy', 'okie', 'oky', 'okey']);

// Intentionally excludes sige/cge/sege/sge/yes/oo so confirmations never silently skip.
const PASSIVE_ACK_WORDS = new Set([
  'ok', 'okay', 'oki', 'okie', 'oky', 'okey', 'noted', 'copy', 'ah', 'ahh', 'ahhh', 'oh',
  'po', 'opo', 'poh', 'napo', 'lang', 'lng', 'naman', 'nmn', 'na',
  'no', 'prob', 'problem', 'problemo', 'worries',
  'take', 'ur', 'your', 'time',
  'maam', 'mam', 'madam', 'sir', 'sis', 'ate', 'kuya', 'ms', 'miss', 'boss', 'admin',
  'pooo', 'poo',
]);

const PASSIVE_ACK_SIGNAL_RE =
  /\b(?:ah+|oh)\s+ok(?:ay)?\b|\bok(?:ay)?\s+(?:lang|lng)\b|\bno\s+(?:prob(?:lem[oa]?)?|worries)\b|\btake\s+(?:ur|your)\s+time\b/i;

const PASSIVE_WAIT_RE =
  /^(?:(?:ok(?:ay|ie|y|ey)?|sige|cge|sege|sge|opo|po|lang|lng|maam|mam|madam|sis|ms)\s+)*(?:(?:willing\s+to\s+wait)|(?:(?:wait|hintay|hinty|antay)(?:in)?\s+(?:ko|q|aq|ako)(?:\s+(?:na\s*lang|nlang|nalang|po|xa|siya|sya))?(?:\s+(?:na\s*lang|nlang|nalang))?(?:\s+(?:po|yung|ung|ang))?(?:\s+(?:text|txt|call|tawag|message|msg|update|reply)(?:\s*\/\s*(?:call|text|txt))?(?:\s+(?:mo|nyo|ninyo|ng\s+rider))?)?))(?:\s+(?:po|lang|lng|na\s*lang|nlang|nalang|maam|mam|sir|sis|ms))?$/i;

const COURTESY_EMOJI_PUNCT_RE =
  /[👍🙏❤️❤😊☺👌🥰😍😄😁💕💖🫶✨🤗🙂👋😂🤣😘😉👏🙌🎉💐\uFE0F.,!~'"…]+/g;

const STICKER_OR_THUMB_TEXT_RE = /^(\[sent a sticker\]|\[thumbs up\])$/i;
const PLACEHOLDER_MEDIA_TEXT_RE = /\[(sent a photo|sent an attachment[^[\]]*|sent a sticker)\]/gi;

export function normalizeCourtesyText(text: string): string {
  return (text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\bma['’`]am\b/gi, 'maam')
    .replace(COURTESY_EMOJI_PUNCT_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function isStickerOrEmojiOnlyLine(
  text: string,
  imageUrl: string | null
): boolean {
  if (
    isStickerImageUrl(imageUrl) &&
    (!text ||
      text === '[Sent a photo]' ||
      text === '[Sent a sticker]' ||
      text === '[Thumbs up]')
  ) {
    return true;
  }
  if (!text) return false;
  if (STICKER_OR_THUMB_TEXT_RE.test(text)) return true;
  if (text.includes('?') || /[a-z0-9]/i.test(text)) return false;
  const stripped = text.replace(COURTESY_EMOJI_PUNCT_RE, '').trim();
  return stripped.length === 0;
}

export function isGratitudeClosingLine(
  text: string,
  opts: { blockAffirmatives?: boolean } = {}
): boolean {
  if (!text || text.includes('?') || /\d/.test(text)) return false;
  const withoutNoProb = text.replace(/\bno\s+prob(?:lem[oa]?)?\b/gi, '');
  if (NON_CLOSING_CONTENT_RE.test(withoutNoProb)) return false;
  const normalized = normalizeCourtesyText(text);
  if (!normalized) return false;
  const words = normalized.split(' ');
  if (words.length < 1 || words.length > 10) return false;
  const hasGratitude =
    words.some((w) => GRATITUDE_WORDS.has(w)) || normalized.includes('god bless');
  if (!hasGratitude) return false;
  if (!words.every((w) => COURTESY_CLOSING_WORDS.has(w))) return false;
  if (opts.blockAffirmatives && words.some((w) => AFFIRMATIVE_WORDS.has(w))) {
    return false;
  }
  return true;
}

export function isPassiveAckClosingLine(text: string): boolean {
  if (!text || text.includes('?') || /\d/.test(text)) return false;
  const normalized = normalizeCourtesyText(text);
  if (!normalized) return false;
  if (PASSIVE_WAIT_RE.test(normalized)) return true;
  const withoutNoProb = text.replace(/\bno\s+prob(?:lem[oa]?)?\b/gi, '');
  if (NON_CLOSING_CONTENT_RE.test(withoutNoProb)) return false;
  const words = normalized.split(' ');
  if (words.length < 1 || words.length > 8) return false;
  if (!words.every((w) => PASSIVE_ACK_WORDS.has(w))) return false;
  return words.some((w) => PASSIVE_ACK_CORE.has(w)) || PASSIVE_ACK_SIGNAL_RE.test(normalized);
}

/**
 * True when a customer's message is a happy parcel-received confirmation or pure
 * positive feedback closing with no complaint, question, or order action.
 */
export function isHappyOrderReceivedCaption(
  text: string,
  opts: { requireReceivedSignal?: boolean } = {}
): boolean {
  if (!text) return false;
  const strippedPreserveLines = text
    .replace(PLACEHOLDER_MEDIA_TEXT_RE, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
  const stripped = strippedPreserveLines.replace(/\s+/g, ' ').trim();
  if (!stripped) return false;
  if (NEGATED_RECEIVED_RE.test(stripped)) return false;
  if (COMPLAINT_OR_ISSUE_RE.test(stripped)) return false;
  const cleanedForIntent = strippedPreserveLines
    .replace(RECEIVED_ORDER_PHRASE_RE, '$1$2 item')
    .replace(MY_ORDER_PHRASE_RE, 'item');
  if (QUESTION_OR_ACTION_RE.test(cleanedForIntent)) return false;
  if (HAPPY_RECEIVED_RE.test(stripped)) return true;
  if (opts.requireReceivedSignal) return false;
  if (stripped.length <= 140 && POSITIVE_FEEDBACK_RE.test(stripped)) {
    const normalized = normalizeCourtesyText(stripped);
    const hasGratitude =
      normalized.split(' ').some((w) => GRATITUDE_WORDS.has(w)) ||
      /\bhappy\s+holidays\b|\blove\s+it\b/i.test(stripped);
    if (hasGratitude) return true;
  }
  return false;
}

/**
 * #4: True for pure thank-you / sticker / emoji-only closings and (when replying
 * to a non-question statement) passive acks / patient-wait closings, provided no
 * confirmation prompt or active order draft is waiting. Never skips bare
 * confirmations like "Opo", "Yes po", "Ok po", "Sige po", or "Cge po".
 */
export function isPureCourtesyClosingBurst(params: {
  customerLines: Array<{
    message_text?: string | null;
    metadata?: Record<string, unknown> | null;
  }>;
  attachmentUrl: string | null;
  earlierTranscript: ClosingTranscriptEntry[];
  hasActiveOrderDraft: boolean;
}): boolean {
  if (params.attachmentUrl) return false;
  if (params.customerLines.length === 0) return false;
  if (params.hasActiveOrderDraft) return false;

  const ctx = analyzeEarlierClosingContext(params.earlierTranscript);
  if (ctx.blockedByPrompt) return false;

  return params.customerLines.every((line) => {
    const text = String(line.message_text || '').trim();
    const imgUrl =
      typeof line.metadata?.image_url === 'string'
        ? line.metadata.image_url
        : null;
    if (isStickerOrEmojiOnlyLine(text, imgUrl)) return true;
    if (isGratitudeClosingLine(text, { blockAffirmatives: ctx.lastWasNonGenericQuestion })) return true;
    if (ctx.lastWasStatement && isPassiveAckClosingLine(text)) return true;
    return false;
  });
}

/**
 * Reclassifies LLM-generated warm closing / happy parcel-received replies away
 * from draft_only `order_status` / `order_intake` topics to `general_greeting`
 * so they auto-send cleanly instead of escalating to sales staff.
 */
export function normalizeSafeOrderClosingTopic(params: {
  generated: Pick<GeneratedChatbotReply, 'topic' | 'shouldEscalate' | 'aiFailed' | 'copilotHandoff' | 'draftReply'>;
  latestCustomerText: string;
  ruleMap: Map<string, ChatbotTopicRule>;
  attachmentUrl?: string | null;
  hasActiveOrderDraft?: boolean;
  earlierTranscript?: ClosingTranscriptEntry[];
}): boolean {
  const { generated, latestCustomerText, ruleMap } = params;
  if (generated.topic !== 'order_status' && generated.topic !== 'order_intake') return false;
  if (generated.shouldEscalate || generated.aiFailed) return false;
  if (generated.copilotHandoff.needed) return false;
  if (PRICE_QUOTE_RE.test(generated.draftReply)) return false;

  const greetingRule = ruleMap.get('general_greeting');
  if (!greetingRule?.enabled || greetingRule.mode !== 'auto_send') return false;

  const hasAttachment = Boolean(params.attachmentUrl);
  const blockIntakeDraft = Boolean(params.hasActiveOrderDraft && generated.topic === 'order_intake');

  if (hasAttachment) {
    if (blockIntakeDraft) return false;
    if (!isHappyOrderReceivedCaption(latestCustomerText, { requireReceivedSignal: true })) {
      return false;
    }
    generated.topic = 'general_greeting';
    return true;
  }

  if (isHappyOrderReceivedCaption(latestCustomerText)) {
    if (blockIntakeDraft) return false;
    generated.topic = 'general_greeting';
    return true;
  }

  if (params.hasActiveOrderDraft) return false;
  const ctx = analyzeEarlierClosingContext(params.earlierTranscript);
  if (ctx.blockedByPrompt) return false;

  const isClosing =
    isGratitudeClosingLine(latestCustomerText, {
      blockAffirmatives: ctx.lastWasNonGenericQuestion || !params.earlierTranscript,
    }) ||
    (ctx.lastWasStatement && isPassiveAckClosingLine(latestCustomerText));
  if (!isClosing) return false;

  generated.topic = 'general_greeting';
  return true;
}
