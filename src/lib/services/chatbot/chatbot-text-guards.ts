/**
 * Shared customer-facing text guards for the Wais na Nanay chatbot.
 * Extracted from chatbot-reply-engine.ts so pure helpers can sanitize drafts without circular imports.
 */

const RUN_OUT_CLAUSE_RE =
  /\s*,?\s*(?:\b(?:at|and)\s+)?(?:para\s+)?(?:po\s+)?hindi\s+(?:rin\s+|na\s+)?(?:po\s+)?(?:kayo\s+)?(?:ma)?u?ubusan(?:\s+(?:po\s+)?ng\s+stock)?/gi;

const URGENCY_RE =
  /\b(maubusan|mauubusan|maubos|mauunahan|habang may stock|ilan na lang|\d+\s*(?:pcs?\s*)?na lang (?:po )?(?:ang )?(?:natitira|stock|left)|limited (?:stock|lang)|last stock|ngayon lang|hanggang bukas|bago tumaas)\b/i;

/**
 * Owner rule (2026-12-01): no urgency of any kind.
 * A "so you don't run out" clause is cut; any other sentence with running-out or deadline words is dropped.
 */
export function withoutUrgency(text: string): string {
  const parts = text.replace(RUN_OUT_CLAUSE_RE, '').split(/(?<=[.!?])(\s+)/);
  let out = '';
  for (let i = 0; i < parts.length; i += 2) {
    let sentence = parts[i];
    const gap = parts[i + 1] ?? '';
    if (URGENCY_RE.test(sentence)) continue;
    sentence = sentence.replace(
      /^(\s*)(?:,\s*)?(?:at|and)\s+(\S)/i,
      (_m, sp: string, c: string) => sp + c.toUpperCase()
    );
    out += sentence + gap;
  }
  return out.replace(/[ \t]+\n/g, '\n').trim();
}

const HONORIFIC = String.raw`(?:ma['’]?am\s*\/\s*sir|sir\s*\/\s*ma['’]?am|ma['’]?am|maam|mam|madam|sir)`;
const HONORIFIC_ANY_RE = new RegExp(String.raw`\b${HONORIFIC}\b`, 'iu');
// A line that starts with one ("Sir, available po"): drop it and its comma, capitalize what follows.
const HONORIFIC_LINE_START_RE = new RegExp(String.raw`(^|\n)([ \t]*)${HONORIFIC}\b\.?[ \t]*[,;]?[ \t]*(\p{L})`, 'giu');
// ", Ma'am/Sir!" / "po Ma'am." / "Hi Sir 😊": the word and the comma before it go.
const HONORIFIC_ALONE_RE = new RegExp(
  String.raw`,?[ \t]*\b${HONORIFIC}\b(?=[ \t]*(?:[!?.,;:)\n]|$|\p{Extended_Pictographic}))`,
  'giu'
);
// "Ma'am Luz" / "Ma'am/Sir Luz" / "opo ma'am pwede": the word goes, the rest stays.
const HONORIFIC_BEFORE_WORD_RE = new RegExp(String.raw`\b${HONORIFIC}\b\.?[ \t]+(?=\S)`, 'giu');

/**
 * Owner rule (2026-12-03): never guess Ma'am / Sir. The prompt says so, but 109 of 678 replies the
 * bot sent on Dec 21-22 still had one (it copied customers' "ma'am/sir", meant for us), so bot
 * text loses them in code. Only bot-written text passes here, never what staff type.
 */
export function withoutHonorific(text: string): string {
  if (!HONORIFIC_ANY_RE.test(text)) return text;
  return text
    .replace(HONORIFIC_LINE_START_RE, (_m, a: string, b: string, c: string) => a + b + c.toUpperCase())
    .replace(HONORIFIC_ALONE_RE, '')
    .replace(HONORIFIC_BEFORE_WORD_RE, '')
    .replace(/[ \t]+([!?.,;:])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ');
}

const URL_RE = /https?:\/\/[^\s<>()]+/gi;

function withProtectedUrls(text: string, transform: (safeText: string) => string): string {
  const urls: string[] = [];
  const masked = text.replace(URL_RE, (raw) => {
    const trailingMatch = raw.match(/[.,!?;:]+$/);
    const trailing = trailingMatch ? trailingMatch[0] : '';
    const cleanUrl = trailing ? raw.slice(0, -trailing.length) : raw;
    if (!cleanUrl) return raw;
    const idx = urls.length;
    urls.push(cleanUrl);
    return `\uE000URL${idx}\uE001${trailing}`;
  });
  const transformed = transform(masked);
  if (urls.length === 0) return transformed;
  return transformed.replace(/\uE000URL(\d+)\uE001/g, (_m, idx) => urls[Number(idx)] ?? '');
}

function applyMessengerText(text: string): string {
  return withoutHonorific(withoutUrgency(text))
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/^[ \t]*[*-][ \t]+/gm, '• ')
    .replace(/(^|[\s(])\*(\S[^*\n]*?\S|\S)\*(?=[\s).,!?]|$)/g, '$1$2')
    .trim();
}

/**
 * Messenger shows markdown as raw characters, so bold/italic markers are stripped
 * and "* " / "- " bullets become "• ".
 */
export function toMessengerText(text: string): string {
  return withProtectedUrls(text, applyMessengerText);
}

/** Applies Messenger text + urgency guards and strips accidental internal tool terms. */
export function sanitizeCustomerFacingText(text: string): string {
  return withProtectedUrls(text, (safe) =>
    applyMessengerText(safe)
      .replace(/\b(?:Sales\s+)?Copilot\b/gi, 'aming sales team')
      .replace(/\b(?:CRM|AI\s+agent|chatbot)\b/gi, 'team namin')
      .replace(/[ \t]{2,}/g, ' ')
      .trim()
  );
}
