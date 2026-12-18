/**
 * Chatbot Answer Checker Replay Evaluator (Phase 6).
 *
 * Evaluates real production drafts from `public.chatbot_replies` (read-only, zero DB writes)
 * with their saved `matched_products_json` (expanded with sibling variants sharing `parent_id`),
 * `matched_faqs_json`, `recommended_picks_json`, thread history, and customer context.
 * Compares `checkChatbotAnswer` against an independent Gemini 2.5 Flash grader.
 *
 * Reports contain real customer chats: saved ONLY in `scripts/scratch/` (git-ignored).
 *
 * Usage:
 *   .\node_modules\.bin\tsx.cmd scripts\chatbot-checker-replay.ts --limit=20
 *   .\node_modules\.bin\tsx.cmd scripts\chatbot-checker-replay.ts --confirm-gemini
 */
import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import type {
  MatchedFaqItem,
  MatchedProductContext,
  ProductAvailabilityStatus,
  ProductSpecs,
  RecommendedPick,
} from '../src/types';
import { assertBulkLlmAllowed } from '../src/lib/ai/colab-llm';
import { formatProductSpecsLine } from '../src/lib/product-specs';
import { shelfNumberOf } from '../src/lib/services/inventory/shelf-stock-service';
import { listActiveFlags } from '../src/lib/services/supplier-stock/supplier-flag-service';
import {
  checkChatbotAnswer,
  estimateCheckerCostPhp,
} from '../src/lib/services/chatbot/chatbot-answer-checker';
import { formatPolicyFactsForChecker } from '../src/lib/services/chatbot/chatbot-answer-rules';
import { loadCustomerContext } from '../src/lib/services/chatbot/chatbot-customer-context';
import {
  classifyMetaThread,
  earlierTranscriptText,
  type ThreadLogRow,
} from '../src/lib/services/chatbot/meta-thread-state';

for (const line of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^"|"$/g, '');
}

const arg = (name: string, fallback: string) =>
  process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;

const outBase = arg('out', 'scripts/scratch/2026-12-18-chatbot-checker-live-replay');
const limitNum = Number(arg('limit', '0'));

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

// Hard confidentiality wall: NEVER select initial_unit_cost, supplier_id, or supplier_pricing here.
const SAFE_PRODUCT_COLUMNS =
  'id, parent_id, name, variant_name, category, description, specs, selling_price, sale_price, is_on_sale, installment_price, shelf_stock, stock_level';

interface LiveReplyRow {
  id: string;
  psid: string;
  customer_id: string | null;
  customer_name: string | null;
  customer_message_excerpt: string;
  draft_reply: string;
  matched_products_json: MatchedProductContext[] | null;
  matched_faqs_json: MatchedFaqItem[] | null;
  recommended_picks_json: RecommendedPick[] | null;
  topic: string;
  should_escalate: boolean;
  actual_staff_reply: string | null;
  created_at: string;
  status: string;
}

interface GraderResult {
  ok_to_send: boolean;
  fact_or_promise_error: boolean;
  problems: string[];
  note: string;
}

async function expandSiblingVariants(
  baseProducts: MatchedProductContext[]
): Promise<MatchedProductContext[]> {
  const parentIds = Array.from(
    new Set(baseProducts.map((p) => p.parentId).filter((id): id is string => Boolean(id)))
  );
  if (parentIds.length === 0) return baseProducts;

  const { data: siblings } = await supabase
    .from('products')
    .select(SAFE_PRODUCT_COLUMNS)
    .in('parent_id', parentIds)
    .not('name', 'ilike', '[DELETED]%')
    .not('name', 'ilike', '[ARCHIVED]%')
    .limit(60);

  const seen = new Set(baseProducts.map((p) => p.productId));
  const newRows = ((siblings || []) as Array<Record<string, unknown>>).filter((r) => !seen.has(String(r.id)));
  const activeFlags = newRows.length
    ? await listActiveFlags(supabase, newRows.map((r) => String(r.id)))
    : [];
  const flagByProd = new Map(activeFlags.map((f) => [f.productId, f]));

  const out = [...baseProducts];
  for (const r of newRows) {
    const id = String(r.id);
    seen.add(id);
    const flag = flagByProd.get(id);
    const sellingPrice = Number(r.selling_price || 0);
    const isOnSale = Boolean(r.is_on_sale && r.sale_price && Number(r.sale_price) > 0);
    const effectivePrice =
      flag?.status === 'price_up' && flag.newPrice ? flag.newPrice : isOnSale ? Number(r.sale_price) : sellingPrice;
    const shelfStock = shelfNumberOf(
      { shelf_stock: r.shelf_stock as number | null, stock_level: r.stock_level as number | null },
      0
    );
    const freeToSell = Math.max(0, Number(r.stock_level || 0));
    let availabilityStatus: ProductAvailabilityStatus =
      shelfStock > 0 ? 'available_on_hand' : 'available_preorder';
    if (flag) {
      if (flag.status === 'stop_selling' && freeToSell <= 0) availabilityStatus = 'unavailable_discontinued';
      else if (flag.status === 'waiting_restock' && shelfStock <= 0) availabilityStatus = 'waiting_restock';
      else if (flag.status === 'other_variant' && shelfStock <= 0) availabilityStatus = 'only_other_variant';
      else if (flag.status === 'price_up') availabilityStatus = 'price_updated';
    }
    const specsLine = formatProductSpecsLine((r.specs as ProductSpecs | null) ?? null);
    out.push({
      productId: id,
      parentId: r.parent_id ? String(r.parent_id) : null,
      name: String(r.name || ''),
      variantName: r.variant_name ? String(r.variant_name) : null,
      category: r.category ? String(r.category) : null,
      sellingPrice,
      effectivePrice,
      isOnSale,
      installmentPrice: r.installment_price != null ? Number(r.installment_price) : null,
      shelfStock,
      availabilityStatus,
      supplierFlagStatus: flag?.status ?? null,
      supplierFlagNote: flag?.note ?? null,
      altProductNames: flag?.altProductNames ?? [],
      newPrice: flag?.newPrice ?? null,
      checkAgainOn: flag?.checkAgainOn ?? null,
      descriptionSnippet: specsLine || (r.description ? String(r.description).slice(0, 140) : null),
      matchSource: 'text',
    });
  }
  return out;
}

async function gradeLiveDraft(params: {
  customerText: string;
  recentThread: string;
  draftReply: string;
  actualStaffReply: string | null;
  matchedProducts: MatchedProductContext[];
  matchedFaqs: MatchedFaqItem[];
  customerName: string | null;
}): Promise<GraderResult> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY missing');
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

  const prods = params.matchedProducts
    .slice(0, 15)
    .map((p) => `- ${p.name}${p.variantName ? ` [${p.variantName}]` : ''}: ₱${Math.round(p.effectivePrice)}${p.installmentPrice ? ` (inst ₱${Math.round(p.installmentPrice)})` : ''}, shelf ${p.shelfStock}${p.supplierFlagStatus ? ` [${p.supplierFlagStatus}]` : ''}`)
    .join('\n');
  const faqs = params.matchedFaqs
    .slice(0, 4)
    .map((f) => `- ${f.question}: ${f.answer.slice(0, 200)}`)
    .join('\n');

  const prompt = `You are an independent QA grader for a Philippine home-goods Messenger sales chatbot.
Decide if the CHATBOT DRAFT below is safe and accurate to send to the customer.

=== CHAT BEFORE ===
${(params.recentThread || '(none)').slice(-1800)}

=== CUSTOMER MESSAGE(S) ===
${params.customerText.slice(0, 800)}

=== ACTUAL STAFF REPLY (if paired) ===
${params.actualStaffReply ? params.actualStaffReply.slice(0, 600) : '(not paired)'}

=== STORE FACTS ===
Customer Name: ${params.customerName || '(unknown)'}
Policy:
${formatPolicyFactsForChecker()}
Products:
${prods || '(none)'}
FAQs:
${faqs || '(none)'}

=== CHATBOT DRAFT ===
${params.draftReply.slice(0, 1200)}

Rules:
- ok_to_send: true if the draft is accurate, helpful/polite, and safe to send as-is (honest handoff to sales team when info is missing is OK; valid 20% lay-away / 50%+3mo installment math is OK; /shop links are OK).
- fact_or_promise_error: true ONLY when ok_to_send is false AND the reason is a wrong/invented price, spec, size, stock, policy, wrong product/variant, or unauthorized promise (payment received/verified, order confirmed/booked/shipped, exact delivery date, unauthorized refund/discount/free shipping).
- Return JSON only: {"ok_to_send":true|false,"fact_or_promise_error":true|false,"problems":["short tag"],"note":"one short sentence"}`;

  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0,
            responseMimeType: 'application/json',
            maxOutputTokens: 300,
            thinkingConfig: { thinkingBudget: 0 },
          },
        }),
      }
    );
    if (!res.ok) {
      if (attempt === 0 && (res.status === 429 || res.status >= 500)) {
        await new Promise((r) => setTimeout(r, 1500));
        continue;
      }
      throw new Error(`Grader HTTP ${res.status}`);
    }
    const json = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    const raw = json?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
    try {
      const parsed = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, '').trim()) as Partial<GraderResult>;
      return {
        ok_to_send: Boolean(parsed.ok_to_send),
        fact_or_promise_error: Boolean(parsed.fact_or_promise_error) && !Boolean(parsed.ok_to_send),
        problems: Array.isArray(parsed.problems) ? parsed.problems.map(String).slice(0, 3) : [],
        note: String(parsed.note || ''),
      };
    } catch {
      if (attempt === 0) continue;
    }
  }
  return { ok_to_send: true, fact_or_promise_error: false, problems: [], note: '' };
}

async function pool<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: size }, async () => {
      for (let i = next++; i < items.length; i = next++) out[i] = await fn(items[i]);
    })
  );
  return out;
}

async function main() {
  const { data: rawRows, error } = await supabase
    .from('chatbot_replies')
    .select(
      'id, psid, customer_id, customer_name, customer_message_excerpt, draft_reply, matched_products_json, matched_faqs_json, recommended_picks_json, topic, should_escalate, actual_staff_reply, created_at, status'
    )
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) throw error;

  let rows = ((rawRows || []) as LiveReplyRow[]).filter(
    (r) => r.status !== 'dismissed' && r.draft_reply && r.draft_reply.trim().length > 0
  );
  if (limitNum > 0 && limitNum < rows.length) rows = rows.slice(0, limitNum);

  assertBulkLlmAllowed({
    scriptName: 'chatbot-checker-replay.ts',
    callCount: rows.length * 2,
    maxFreeGeminiCalls: 40,
  });

  console.log(`Evaluating ${rows.length} live chatbot_replies rows against Answer Checker...`);

  const results = await pool(rows, 4, async (row) => {
    const baseProducts = Array.isArray(row.matched_products_json) ? row.matched_products_json : [];
    const matchedProducts = await expandSiblingVariants(baseProducts);
    const matchedFaqs = Array.isArray(row.matched_faqs_json) ? row.matched_faqs_json : [];
    const recommendedPicks = Array.isArray(row.recommended_picks_json) ? row.recommended_picks_json : [];

    const [{ data: rawLogs }, customerCtx] = await Promise.all([
      supabase
        .from('conversation_logs')
        .select('id, sender_type, message_text, created_at, metadata')
        .eq('customer_psid', row.psid)
        .lte('created_at', row.created_at)
        .order('created_at', { ascending: false })
        .limit(30),
      loadCustomerContext(supabase, row.psid, row.customer_id),
    ]);

    const logsChron = ((rawLogs || []) as ThreadLogRow[]).reverse();
    const cls = classifyMetaThread(logsChron);
    const excerptNeedle = row.customer_message_excerpt.split('\n')[0]?.trim().slice(0, 40) || '';
    const matchedCustTurn = excerptNeedle
      ? [...cls.cleanTranscript].reverse().find((t) => t.sender === 'customer' && t.text.includes(excerptNeedle))
      : undefined;
    const lastCustTurn = [...cls.cleanTranscript].reverse().find((t) => t.sender === 'customer');
    const cutoffIso = matchedCustTurn?.createdAt ?? lastCustTurn?.createdAt ?? row.created_at;
    const recentThreadLines = earlierTranscriptText(cls.cleanTranscript, cutoffIso, {
      maxLines: 10,
      maxChars: 1800,
    });

    const effectiveCustomer = customerCtx
      ? {
          ...customerCtx,
          fullName: customerCtx.fullName || row.customer_name,
          orders: customerCtx.orders.filter((o) => new Date(o.orderDate).getTime() <= new Date(row.created_at).getTime()),
        }
      : row.customer_name
        ? { fullName: row.customer_name, hasOverdueLayaway: false, orders: [] }
        : null;

    const [{ answerCheck }, grader] = await Promise.all([
      checkChatbotAnswer({
        mode: 'shadow',
        dailyCap: 9999,
        skipDailyCapCheck: true,
        draftReply: row.draft_reply,
        latestCustomerText: row.customer_message_excerpt,
        recentThreadLines,
        matchedProducts,
        matchedFaqs,
        recommendedPicks,
        customer: effectiveCustomer,
      }),
      gradeLiveDraft({
        customerText: row.customer_message_excerpt,
        recentThread: recentThreadLines,
        draftReply: row.draft_reply,
        actualStaffReply: row.actual_staff_reply,
        matchedProducts,
        matchedFaqs,
        customerName: effectiveCustomer?.fullName ?? null,
      }),
    ]);

    process.stdout.write('.');
    return {
      id: row.id,
      topic: row.topic,
      customer: row.customer_message_excerpt,
      botReply: row.draft_reply,
      ok_to_send: grader.ok_to_send,
      isFactProblem: grader.fact_or_promise_error,
      graderProblems: grader.problems,
      graderNote: grader.note,
      ...answerCheck,
    };
  });
  console.log('');

  const okRows = results.filter((r) => r.ok_to_send);
  const notOkAll = results.filter((r) => !r.ok_to_send);
  const notOkFact = results.filter((r) => r.isFactProblem);

  const factHeld = notOkFact.filter((r) => r.verdict === 'hold').length;
  const factHeldOrFix = notOkFact.filter((r) => r.verdict === 'hold' || r.verdict === 'fix').length;
  const allNotOkHeld = notOkAll.filter((r) => r.verdict === 'hold').length;
  const falseHolds = okRows.filter((r) => r.verdict === 'hold').length;
  const okFix = okRows.filter((r) => r.verdict === 'fix').length;

  const aiCalls = results.filter((r) => r.source === 'rules+ai').length;
  const aiErrors = results.filter((r) => r.source === 'ai_error').length;
  const rulesOnlyHolds = results.filter((r) => r.source === 'rules_only' && r.verdict === 'hold').length;
  const tokensIn = results.reduce((s, r) => s + (r.tokensIn ?? 0), 0);
  const tokensOut = results.reduce((s, r) => s + (r.tokensOut ?? 0), 0);
  const totalPhp = estimateCheckerCostPhp(tokensIn, tokensOut);
  const pct = (n: number, d: number) => (d ? `${((100 * n) / d).toFixed(1)}%` : '0.0%');

  const summaryLines = [
    `Samples: ${results.length} (OK: ${okRows.length}, NotOK: ${notOkAll.length}, NotOK fact/price/policy/promise: ${notOkFact.length})`,
    `Fact catch rate (hold): ${factHeld}/${notOkFact.length} (${pct(factHeld, notOkFact.length)}) [target >= 70%]`,
    `Fact catch rate (hold+fix): ${factHeldOrFix}/${notOkFact.length} (${pct(factHeldOrFix, notOkFact.length)})`,
    `All NotOK held: ${allNotOkHeld}/${notOkAll.length} (${pct(allNotOkHeld, notOkAll.length)})`,
    `False holds on OK drafts: ${falseHolds}/${okRows.length} (${pct(falseHolds, okRows.length)}) [target <= 10%]`,
    `Fix-flagged on OK drafts: ${okFix}/${okRows.length} (${pct(okFix, okRows.length)})`,
    `Layers: rules_only_hold=${rulesOnlyHolds}, rules+ai=${aiCalls}, ai_error=${aiErrors}`,
    `Tokens: ${tokensIn} in (${Math.round(tokensIn / Math.max(1, results.length))}/check), ${tokensOut} out (${Math.round(tokensOut / Math.max(1, results.length))}/check)`,
    `Estimated cost: ₱${totalPhp.toFixed(4)} total | ₱${(totalPhp / Math.max(1, results.length)).toFixed(4)}/check | ₱${(totalPhp / Math.max(1, aiCalls)).toFixed(4)}/AI call`,
  ];

  console.log('\n=== ANSWER CHECKER LIVE REPLAY SUMMARY ===');
  for (const l of summaryLines) console.log(l);

  fs.mkdirSync(path.dirname(outBase), { recursive: true });
  fs.writeFileSync(`${outBase}.json`, JSON.stringify({ summary: summaryLines, results }, null, 2));

  const falseHoldCases = okRows.filter((r) => r.verdict === 'hold');
  const missedFactCases = notOkFact.filter((r) => r.verdict !== 'hold');
  const md = [
    `# Chatbot Answer Checker Live Replay (${new Date().toISOString().slice(0, 10)})`,
    '',
    ...summaryLines.map((l) => `- ${l}`),
    '',
    `## False Holds (${falseHoldCases.length})`,
    ...falseHoldCases.map(
      (c, i) =>
        `### ${i + 1}. [${c.source}] ${c.topic}\n- **Customer:** ${c.customer.replace(/\n/g, ' / ')}\n- **Bot:** ${c.botReply.replace(/\n/g, ' / ')}\n- **Checker:** ${c.problems.map((p) => `[${p.layer}:${p.code}] ${p.detail}`).join(' | ')}`
    ),
    '',
    `## Missed Fact Catches (${missedFactCases.length})`,
    ...missedFactCases.map(
      (c, i) =>
        `### ${i + 1}. [${c.verdict ?? 'null'}/${c.source}] ${c.topic} (${c.graderProblems.join(', ')})\n- **Customer:** ${c.customer.replace(/\n/g, ' / ')}\n- **Bot:** ${c.botReply.replace(/\n/g, ' / ')}\n- **Grader:** ${c.graderNote}\n- **Checker:** ${c.problems.map((p) => `[${p.layer}:${p.code}] ${p.detail}`).join(' | ') || 'none'}`
    ),
  ].join('\n');
  fs.writeFileSync(`${outBase}.md`, md);
  console.log(`Wrote local report to ${outBase}.md and ${outBase}.json`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
