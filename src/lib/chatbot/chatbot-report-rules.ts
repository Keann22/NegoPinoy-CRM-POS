import type {
  ChatbotIssueReport,
  ChatbotReportCategory,
  ChatbotReportStatus,
} from '@/types/chatbot-reports.types';

export interface ChatbotReportCategoryMeta {
  key: ChatbotReportCategory;
  label: string;
  shortLabel: string;
  hint: string;
}

export const CHATBOT_REPORT_CATEGORIES: ChatbotReportCategoryMeta[] = [
  { key: 'wrong_price', label: 'Wrong price', shortLabel: 'Price', hint: 'Quoted wrong amount, down payment, or installment' },
  { key: 'wrong_product', label: 'Wrong product / variant', shortLabel: 'Product', hint: 'Matched wrong item, size, or color' },
  { key: 'wrong_policy', label: 'Wrong policy / info', shortLabel: 'Policy', hint: 'Wrong COD, lay-away, warranty, or shipping rule' },
  { key: 'missed_question', label: 'Missed a question', shortLabel: 'Missed Q', hint: 'Ignored part of what the customer asked' },
  { key: 'should_have_handed_off', label: 'Should have handed off', shortLabel: 'No handoff', hint: 'Bot answered when Sales should have stepped in' },
  { key: 'handed_off_too_early', label: 'Handed off too early', shortLabel: 'Early handoff', hint: 'Bot passed to team even though it could answer' },
  { key: 'missing_spec', label: 'Missing product spec', shortLabel: 'Missing spec', hint: 'Height, size, thickness, or wattage not in catalog' },
  { key: 'awkward_tone', label: 'Awkward tone / wording', shortLabel: 'Tone', hint: 'Robotic, too long, or confusing Taglish' },
  { key: 'meta_ai_issue', label: 'Meta AI issue', shortLabel: 'Meta AI', hint: 'Meta built-in AI said something wrong before transfer' },
  { key: 'other', label: 'Other / Suggestion', shortLabel: 'Other', hint: 'General idea or anything else to improve' },
];

const CATEGORY_SET = new Set<string>(CHATBOT_REPORT_CATEGORIES.map((c) => c.key));
const STATUS_SET = new Set<string>(['open', 'in_progress', 'fixed', 'dismissed']);

export function isValidReportCategory(value: unknown): value is ChatbotReportCategory {
  return typeof value === 'string' && CATEGORY_SET.has(value);
}

export function isValidReportStatus(value: unknown): value is ChatbotReportStatus {
  return typeof value === 'string' && STATUS_SET.has(value);
}

export function categoryLabel(category: ChatbotReportCategory): string {
  return CHATBOT_REPORT_CATEGORIES.find((c) => c.key === category)?.label ?? category;
}

/** Strips PostgREST filter metacharacters and trims search text. */
export function sanitizeSearchToken(raw: string): string {
  return raw.replace(/[%_,()]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
}

/**
 * Masks PH mobile numbers, email addresses, and 12+ digit reference/tracking
 * numbers before exporting reports to an external AI chat, while keeping
 * normal peso amounts (e.g. ₱1,640, P750) untouched.
 */
export function redactPiiForAiExport(text: string): string {
  if (!text) return '';
  return text
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[email]')
    .replace(/(?:\+?63|0)\s*9\d{2}[\s-]?\d{3}[\s-]?\d{4}\b/g, '[phone]')
    .replace(/\b\d{12,}\b/g, '[ref]');
}

/** Counts and sorts report categories descending for pattern summaries. */
export function summarizeReportCategories(
  rows: Array<{ category: ChatbotReportCategory }>
): Array<{ category: ChatbotReportCategory; count: number }> {
  const counts = new Map<ChatbotReportCategory, number>();
  for (const r of rows) {
    counts.set(r.category, (counts.get(r.category) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count);
}

/** Formats reports into a PII-redacted markdown batch for AI-assisted fixes. */
export function formatReportsForAiBatch(reports: ChatbotIssueReport[]): string {
  if (reports.length === 0) return 'No reports in this view.';
  const lines: string[] = [`# Chatbot Issue Reports (${reports.length})`, ''];
  reports.forEach((r, idx) => {
    lines.push(`## ${idx + 1}. [${categoryLabel(r.category)}] (${r.status})`);
    lines.push(`- Reported by: ${r.reporterName} · ${r.createdAt}`);
    if (r.note) lines.push(`- Staff note: ${redactPiiForAiExport(r.note)}`);
    if (r.botReplySnapshot) {
      const b = r.botReplySnapshot;
      lines.push(`- Topic: ${b.topic} (${Math.round(b.confidence * 100)}% conf${b.checkerVerdict ? `, checker: ${b.checkerVerdict}` : ''})`);
      if (b.matchedProductNames.length > 0) {
        lines.push(`- Matched products: ${b.matchedProductNames.join(', ')}`);
      }
      if (b.checkerProblems && b.checkerProblems.length > 0) {
        lines.push(`- Checker flags: ${b.checkerProblems.map((p) => p.detail || p.code || 'flag').join('; ')}`);
      }
      lines.push(`- Bot reply: ${redactPiiForAiExport(b.draftReply)}`);
    }
    if (r.chatSnapshot.length > 0) {
      lines.push('- Recent chat:');
      for (const m of r.chatSnapshot.slice(-5)) {
        const who = m.senderType === 'customer' ? 'Customer' : m.sentByBot ? 'Our bot' : 'Page';
        lines.push(`  - ${who}: ${redactPiiForAiExport(m.text).slice(0, 260)}`);
      }
    }
    if (r.screenshotPath) lines.push('- Screenshot attached: yes (view in Simulator > Bot Reports)');
    lines.push('');
  });
  return lines.join('\n').trim();
}
