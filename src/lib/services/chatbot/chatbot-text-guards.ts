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
  return withoutUrgency(text)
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
