import assert from 'node:assert/strict';
import {
  CHATBOT_REPORT_CATEGORIES,
  categoryLabel,
  formatReportsForAiBatch,
  isValidReportCategory,
  isValidReportStatus,
  redactPiiForAiExport,
  sanitizeSearchToken,
  summarizeReportCategories,
} from '@/lib/chatbot/chatbot-report-rules';
import { validateReceiptImageBase64 } from '@/lib/receipt-image-validation';
import { resolveReportCategory } from '@/lib/services/chatbot/chatbot-report-service';
import { botStatusOf } from '@/lib/services/chatbot/chatbot-report-chats';
import type { ChatbotIssueReport } from '@/types/chatbot-reports.types';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

console.log('chatbot-issue-reports.test.ts');

test('validates report categories and statuses', () => {
  assert.equal(CHATBOT_REPORT_CATEGORIES.length, 10);
  assert.equal(isValidReportCategory('wrong_price'), true);
  assert.equal(isValidReportCategory('meta_ai_issue'), true);
  assert.equal(isValidReportCategory('invalid_cat'), false);
  assert.equal(isValidReportStatus('open'), true);
  assert.equal(isValidReportStatus('fixed'), true);
  assert.equal(isValidReportStatus('closed'), false);
  assert.equal(categoryLabel('wrong_price'), 'Wrong price');
});

test('sanitizes search tokens for PostgREST ilike', () => {
  assert.equal(sanitizeSearchToken('  Maria%_ (Santos),  '), 'Maria Santos');
});

test('redactPiiForAiExport masks PH numbers, emails, and 12+ digit refs while keeping prices', () => {
  const input =
    'Price is ₱1,640 (P750 down). Call 09171234567 or +63 917-123-4567, email maria@example.com, ref 1234567890123.';
  const out = redactPiiForAiExport(input);
  assert.ok(out.includes('₱1,640'), 'preserves peso price');
  assert.ok(out.includes('P750'), 'preserves P-prefixed price');
  assert.ok(!out.includes('09171234567'), 'masks 09xx number');
  assert.ok(!out.includes('917-123-4567'), 'masks +639xx number');
  assert.ok(!out.includes('maria@example.com'), 'masks email');
  assert.ok(!out.includes('1234567890123'), 'masks 13-digit ref');
  assert.ok(out.includes('[phone]') && out.includes('[email]') && out.includes('[ref]'));
});

test('summarizeReportCategories counts and sorts descending', () => {
  const summary = summarizeReportCategories([
    { category: 'wrong_price' },
    { category: 'missing_spec' },
    { category: 'wrong_price' },
    { category: 'wrong_policy' },
    { category: 'missing_spec' },
    { category: 'wrong_price' },
  ]);
  assert.deepEqual(summary, [
    { category: 'wrong_price', count: 3 },
    { category: 'missing_spec', count: 2 },
    { category: 'wrong_policy', count: 1 },
  ]);
});

test('formatReportsForAiBatch includes category, note, redacted chat, checker verdict, and screenshot', () => {
  const sample: ChatbotIssueReport = {
    id: 'r1',
    createdAt: '2026-12-18T05:00:00Z',
    updatedAt: '2026-12-18T05:00:00Z',
    status: 'open',
    category: 'wrong_price',
    note: 'Should be ₱1,640, call 09171234567',
    psid: 'psid-1',
    customerId: null,
    customerName: 'Maria',
    chatbotReplyId: 'rep-1',
    source: 'header',
    reporterId: 'u1',
    reporterName: 'Jan Marie',
    chatSnapshot: [
      { senderType: 'customer', text: 'Magkano rice barrel 25kg?', createdAt: '2026-12-18T04:58:00Z' },
    ],
    botReplySnapshot: {
      id: 'rep-1',
      topic: 'product_inquiry',
      confidence: 0.92,
      draftReply: '₱1,590 po ang 25kg.',
      shouldEscalate: false,
      escalationReason: null,
      checkerVerdict: 'hold',
      checkerProblems: [{ code: 'price_not_in_catalog', detail: '₱1,590 not in catalog' }],
      matchedProductNames: ['Rice Barrel 25kg'],
      createdAt: '2026-12-18T04:59:00Z',
    },
    screenshotPath: 'r1.png',
    screenshotSignedUrl: null,
    resolutionNote: null,
    resolvedByName: null,
    resolvedAt: null,
  };

  const md = formatReportsForAiBatch([sample]);
  assert.ok(md.includes('[Wrong price]'));
  assert.ok(md.includes('₱1,640'));
  assert.ok(!md.includes('09171234567'));
  assert.ok(md.includes('checker: hold'));
  assert.ok(md.includes('Screenshot attached: yes'));
});

test('validateReceiptImageBase64 accepts valid PNG magic bytes and rejects invalid payloads', () => {
  const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  const okRes = validateReceiptImageBase64(`data:image/png;base64,${pngHeader.toString('base64')}`);
  assert.equal(okRes.ok, true);
  if (okRes.ok) {
    assert.equal(okRes.ext, 'png');
    assert.equal(okRes.mimeType, 'image/png');
  }

  const badRes = validateReceiptImageBase64('data:image/png;base64,aGVsbG8=');
  assert.equal(badRes.ok, false);
});

test('a screenshot or a note alone can be sent (category falls back to Other)', () => {
  assert.equal(resolveReportCategory('wrong_price', false, false), 'wrong_price');
  assert.equal(resolveReportCategory(null, false, true), 'other');
  assert.equal(resolveReportCategory(undefined, true, false), 'other');
  assert.equal(resolveReportCategory('bogus', false, true), 'other');
  assert.throws(() => resolveReportCategory(null, false, false), /what went wrong/);
});

test('recent chats tag what the customer saw from the bot', () => {
  assert.equal(botStatusOf('auto_sent'), 'sent');
  assert.equal(botStatusOf('sent_manual'), 'sent');
  assert.equal(botStatusOf('copied'), 'sent');
  assert.equal(botStatusOf('escalated'), 'handoff');
  assert.equal(botStatusOf('draft'), 'draft');
  assert.equal(botStatusOf(null), null);
});

console.log(`\nAll ${passed} tests passed!`);
