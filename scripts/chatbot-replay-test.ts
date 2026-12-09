/**
 * Chatbot replay test: replay real chats that Meta's AI agent handed over to sales
 * ("Your AI agent transferred this chat to you"), let the Wais na Nanay chatbot draft
 * the first reply, and have a second Gemini call grade the draft against what sales
 * actually sent. Grouped by topic so we know where the chatbot is ready and where not.
 *
 * Read-only: saves nothing to the database. Costs per sample: one reply call, one
 * grading call, 1-2 embedding calls.
 *
 * Caveats: prices, stock and order statuses are read as they are NOW, not as they were
 * when the customer asked (orders made after the chat are hidden). The grader is told
 * not to count price differences against the chatbot.
 *
 * Reports contain real customer chats: they stay in scripts/reports, never commit them.
 *
 * Usage: .\node_modules\.bin\tsx.cmd scripts\chatbot-replay-test.ts [--from=2026-08-01] [--per=50] [--out=scripts/reports/x]
 *   --per = samples per month (Aug, Sep, Oct, Nov ...).
 */
import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { retrieveChatbotContext } from '../src/lib/services/chatbot/chatbot-retrieval-service';
import { generateChatbotReply } from '../src/lib/services/chatbot/chatbot-reply-engine';
import { loadChatbotSettingsAndRules } from '../src/lib/services/chatbot/chatbot-settings-service';
import { assertBulkLlmAllowed, callColabChatJson, isColabLlmEnabled } from '../src/lib/ai/colab-llm';
import {
  chatContextForSearch,
  classifyMetaThread,
  earlierTranscriptText,
  extractTransferReason,
  pickRecentCustomerImageUrl,
  pickUnansweredCustomerLogs,
  isMetaSystemOrNoise,
  isTrivialCustomerMessage,
  type ThreadLogRow,
} from '../src/lib/services/chatbot/meta-thread-state';

for (const line of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^"|"$/g, '');
}

const arg = (name: string, fallback: string) =>
  process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;
const fromPht = arg('from', '2026-08-01');
const per = Number(arg('per', '50'));
/** --only=regex: replay just the handovers whose customer messages match (quick re-checks). */
const onlyRe = process.argv.find((a) => a.startsWith('--only='))?.slice('--only='.length);
const outPath = arg('out', `scripts/reports/${new Date().toISOString().slice(0, 10)}-chatbot-replay`);
const REPLY_WINDOW_H = 48;

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const pht = (iso: string) => new Date(new Date(iso).getTime() + 8 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');

async function sql<T>(query: string): Promise<T[]> {
  // Retries dropped connections (2026-12-03: connects to Supabase sometimes hung 10-15 s).
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(`https://api.supabase.com/v1/projects/${process.env.SUPABASE_PROJECT_REF}/database/query`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query }),
      });
      if (!res.ok) throw new Error(`SQL ${res.status}: ${await res.text()}`);
      return (await res.json()) as T[];
    } catch (err) {
      if (attempt >= 4 || (err instanceof Error && err.message.startsWith('SQL '))) throw err;
      await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
    }
  }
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

// ---------- 1. Pick handovers ----------

interface Transfer { id: string; customer_psid: string; created_at: string; message_text: string; m: string }

// One handover per customer per month, pseudo-random order, 3x oversampled (many are never answered).
const transferSql = (fromIso: string) => `
with t as (
  select id, customer_psid, created_at, message_text,
    to_char(created_at at time zone 'Asia/Manila', 'YYYY-MM') m,
    row_number() over (partition by customer_psid, to_char(created_at at time zone 'Asia/Manila', 'YYYY-MM') order by created_at) k
  from conversation_logs
  where (message_text ilike 'Your AI agent transferred%' or message_text ilike '[System] Your AI agent transferred%')
    and created_at >= '${fromIso}' and created_at < now() - interval '3 days'
)
select id, customer_psid, created_at, message_text, m from (
  select t.*, row_number() over (partition by m order by md5(id::text)) rn from t where k = 1
) x where rn <= ${per * 3} order by m, rn`;

// ---------- 2. Rebuild the moment sales answered ----------

type Skip = 'no_reply_48h' | 'meta_took_back' | 'photo_only_reply' | 'no_question';
interface Prepared {
  transfer: Transfer;
  before: ThreadLogRow[];
  burst: ThreadLogRow[];
  salesReply: string;
  replyAt: string;
}

const isHuman = (r: ThreadLogRow) =>
  r.sender_type !== 'customer' && !isMetaSystemOrNoise(r.message_text) && r.metadata?.sent_by_bot !== true;

async function prepare(t: Transfer): Promise<Prepared | Skip> {
  const until = new Date(new Date(t.created_at).getTime() + REPLY_WINDOW_H * 3600_000).toISOString();
  const cols = 'id, sender_type, message_text, created_at, metadata';
  const [{ data: earlier }, { data: later }] = await Promise.all([
    supabase.from('conversation_logs').select(cols).eq('customer_psid', t.customer_psid)
      .lte('created_at', t.created_at).order('created_at', { ascending: false }).limit(45),
    supabase.from('conversation_logs').select(cols).eq('customer_psid', t.customer_psid)
      .gt('created_at', t.created_at).lte('created_at', until).order('created_at', { ascending: true }).limit(60),
  ]);
  const after = (later ?? []) as ThreadLogRow[];

  const firstHuman = after.findIndex(isHuman);
  if (firstHuman < 0) return 'no_reply_48h';
  if (after.slice(0, firstHuman).some((r) => /^your ai agent will respond/i.test((r.message_text || '').trim()))) {
    return 'meta_took_back';
  }

  // Sales' reply: consecutive human messages until the customer speaks again (max 4).
  const reply: string[] = [];
  for (const r of after.slice(firstHuman)) {
    if (r.sender_type === 'customer') break;
    if (isHuman(r)) reply.push(String(r.message_text));
    if (reply.length >= 4) break;
  }
  if (reply.every((x) => x === '[Sent a photo]')) return 'photo_only_reply';

  const before = [...((earlier ?? []) as ThreadLogRow[]).reverse(), ...after.slice(0, firstHuman)];

  // Same as the live worker on a transfer: the messages our page hasn't answered yet
  // (chatbot-burst-worker.ts), within 24 h of the handover. If there are none, the old pick
  // (the customer's last 6 real messages) keeps the sample set the same as earlier runs.
  const since = new Date(t.created_at).getTime() - 24 * 3600_000;
  const recent = before.filter((l) => new Date(l.created_at).getTime() >= since);
  const unanswered = pickUnansweredCustomerLogs(recent);
  const burst = unanswered.length
    ? unanswered
    : recent
        .filter((l) => l.sender_type === 'customer' && !isMetaSystemOrNoise(l.message_text) && !isTrivialCustomerMessage(l.message_text))
        .slice(-6);
  if (!burst.length) return 'no_question';

  return { transfer: t, before, burst, salesReply: reply.join('\n'), replyAt: after[firstHuman].created_at };
}

// ---------- 3. Chatbot draft + grading ----------

const TOPICS = [
  'price', 'stock_availability', 'product_advice', 'cod_payment_method', 'layaway_installment',
  'order_taking', 'order_status_tracking', 'shipping_delivery', 'payment_proof', 'complaint_return', 'other',
] as const;
const VERDICTS = ['same', 'partly', 'different', 'bot_better'] as const;

interface Grade {
  topic: (typeof TOPICS)[number];
  verdict: (typeof VERDICTS)[number];
  ok_to_send: boolean;
  bot_only_hands_off: boolean;
  /** Customer still deciding: did the draft end with one easy step toward ordering? null = not applicable. */
  next_step: boolean | null;
  /** Pressure, urgency or more than one push. */
  pushy: boolean;
  problems: string[];
  note: string;
}

async function grade(transcript: string, customer: string, sales: string, bot: string): Promise<Grade> {
  const prompt = `You grade a Messenger sales chatbot for a Philippine home-goods shop (COD, lay-away, installment).
Below is a real chat, the reply a human sales agent actually sent, and the chatbot's draft for the same moment.

Rules for grading:
- Prices and stock may have changed since the chat: do NOT count a different peso amount or stock number against the chatbot. Judge whether it gave the kind of answer needed (e.g. a price when a price was asked).
- The chatbot cannot see things sales did off-chat (calls, photos, checking the shelf). If sales answered from such knowledge, judge whether the chatbot's honest hand-off was reasonable.
- "same": the draft does the same job as the sales reply (same answer or next step). If the draft answers exactly what the customer asked (e.g. the price of the size they named) while sales pasted a longer template (e.g. the whole price list), that is "same".
- If the customer's latest message only closes the chat (thanks, "pm nalang po", "pag may budget na") and the draft closes politely, that is "same" even if sales re-sent a price list.
- "partly": right direction but misses part of what sales covered, or adds a detail sales wouldn't.
- "different": wrong answer, wrong policy, makes something up, ignores the question, or a reply that would confuse the customer.
- "bot_better": the sales reply was poor (no answer, wrong, just a greeting template) and the draft answers properly.
- ok_to_send: could the draft be sent to this customer as-is without harm or embarrassment?
- bot_only_hands_off: the draft only says the team will check/follow up, without answering anything.
- next_step: if the customer is still deciding (asking prices/sizes/terms, comparing, "pag-iisipan", budget worries), does the draft end with ONE easy step toward ordering (a choice question, lay-away to reserve, asking for missing order details)? true/false; null if the customer isn't deciding (complaint, order status, already ordered, pure thanks).
- pushy: true if the draft pressures the customer (urgency like "ngayon lang", "mauubusan", "2 na lang", repeated pushing, ignoring a clear no).
- problems: up to 3 short tags, e.g. "wrong policy", "made up stock", "re-asks known info", "too long", "wrong honorific", "missed question", "no price given", "pushy".
- topic: what the customer needed, one of: ${TOPICS.join(', ')}.

=== CHAT BEFORE (oldest to newest) ===
${transcript}

=== CUSTOMER'S UNANSWERED MESSAGE(S) ===
${customer}

=== WHAT SALES SENT ===
${sales}

=== CHATBOT DRAFT ===
${bot}

Return JSON: {"topic":"...","verdict":"...","ok_to_send":true,"bot_only_hands_off":false,"next_step":null,"pushy":false,"problems":[],"note":"one short sentence"}`;

  if (isColabLlmEnabled()) {
    const raw = await callColabChatJson({ promptText: prompt, temperature: 0, maxTokens: 512 });
    const g = JSON.parse(raw || '{}') as Partial<Grade>;
    return {
      topic: TOPICS.includes(g.topic as Grade['topic']) ? (g.topic as Grade['topic']) : 'other',
      verdict: VERDICTS.includes(g.verdict as Grade['verdict']) ? (g.verdict as Grade['verdict']) : 'different',
      ok_to_send: Boolean(g.ok_to_send),
      bot_only_hands_off: Boolean(g.bot_only_hands_off),
      next_step: g.next_step === true ? true : g.next_step === false ? false : null,
      pushy: Boolean(g.pushy),
      problems: Array.isArray(g.problems) ? g.problems.map(String).slice(0, 3) : [],
      note: String(g.note || ''),
    };
  }

  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0, responseMimeType: 'application/json', maxOutputTokens: 512, thinkingConfig: { thinkingBudget: 0 } },
        }),
      }
    );
    if (res.ok) {
      const json = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
      const g = JSON.parse(json.candidates?.[0]?.content?.parts?.[0]?.text || '{}') as Partial<Grade>;
      return {
        topic: TOPICS.includes(g.topic as Grade['topic']) ? (g.topic as Grade['topic']) : 'other',
        verdict: VERDICTS.includes(g.verdict as Grade['verdict']) ? (g.verdict as Grade['verdict']) : 'different',
        ok_to_send: Boolean(g.ok_to_send),
        bot_only_hands_off: Boolean(g.bot_only_hands_off),
        next_step: g.next_step === true ? true : g.next_step === false ? false : null,
        pushy: Boolean(g.pushy),
        problems: Array.isArray(g.problems) ? g.problems.map(String).slice(0, 3) : [],
        note: String(g.note || ''),
      };
    }
    if (attempt >= 2 || ![429, 500, 502, 503, 504].includes(res.status)) {
      throw new Error(`Grader ${res.status}: ${(await res.text()).slice(0, 160)}`);
    }
    await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
  }
}

type Settings = Awaited<ReturnType<typeof loadChatbotSettingsAndRules>>;

async function replay(p: Prepared, settings: Settings) {
  const askedAt = p.burst[p.burst.length - 1].created_at;
  const cls = classifyMetaThread(p.before);
  const customerText = p.burst.map((l) => l.message_text).join('\n');
  const attachmentUrl = pickRecentCustomerImageUrl(p.before, p.burst);
  const transcript = earlierTranscriptText(cls.cleanTranscript, p.burst[0]?.created_at ?? null);

  const context = await retrieveChatbotContext(supabase, {
    psid: p.transfer.customer_psid,
    searchText: customerText,
    attachmentUrl,
    hideOwnPastAnswers: true, // never show the chatbot the real reply it is graded against
    contextText: chatContextForSearch(cls.cleanTranscript, customerText, { referenceAt: askedAt }),
  });
  // Hide orders the customer made after this chat.
  if (context.customer) {
    context.customer.orders = context.customer.orders.filter((o) => new Date(o.orderDate).getTime() <= new Date(askedAt).getTime());
  }
  const gen = await generateChatbotReply({
    settings: settings.settings,
    enabledTopics: settings.rules.filter((r) => r.enabled).map((r) => r.topic),
    context,
    prevBuyerNeeds: {},
    prevOrderDraft: null,
    transferReason: extractTransferReason(p.transfer.message_text),
    transcriptText: transcript,
    latestCustomerText: customerText,
    attachmentUrl,
  });
  const g = await grade(transcript || '(no earlier messages saved)', customerText, p.salesReply, gen.draftReply);

  return {
    month: p.transfer.m,
    askedAtPht: pht(askedAt),
    replyMinutes: Math.round((new Date(p.replyAt).getTime() - new Date(p.transfer.created_at).getTime()) / 60000),
    transferReason: extractTransferReason(p.transfer.message_text),
    customerLinked: Boolean(context.customer),
    hadPersona: Boolean(context.customer?.personaSummary || context.customer?.personaType),
    hadPhoto: Boolean(attachmentUrl),
    customer: customerText,
    transcript,
    salesReply: p.salesReply,
    botReply: gen.draftReply,
    botEscalate: gen.shouldEscalate,
    pastAnswersUsed: context.pastAnswers.length,
    ...g,
  };
}

// ---------- 4. Report ----------

type Row = Awaited<ReturnType<typeof replay>>;
const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}%` : '-');
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};
const hours = (min: number) => (min < 60 ? `${min} min` : `${(min / 60).toFixed(1)} h`);

function summaryRow(label: string, rows: Row[]) {
  const c = (v: Row['verdict']) => rows.filter((r) => r.verdict === v).length;
  return `| ${label} | ${rows.length} | ${pct(c('same') + c('bot_better'), rows.length)} | ${pct(c('same'), rows.length)} | ${pct(c('partly'), rows.length)} | ${pct(c('different'), rows.length)} | ${pct(c('bot_better'), rows.length)} | ${pct(rows.filter((r) => r.ok_to_send).length, rows.length)} | ${pct(rows.filter((r) => r.bot_only_hands_off).length, rows.length)} | ${pct(rows.filter((r) => r.next_step === true).length, rows.filter((r) => r.next_step !== null).length)} | ${pct(rows.filter((r) => r.pushy).length, rows.length)} |`;
}

function writeReport(rows: Row[], funnel: Record<string, Record<string, number>>, replyMins: number[]) {
  const head = '| | Samples | Good (same + better) | Same | Partly | Different | Bot better | OK to send | Only hands off | Next step (deciding) | Pushy |\n|---|---|---|---|---|---|---|---|---|---|---|';
  const byTopic = TOPICS.map((t) => ({ t, rows: rows.filter((r) => r.topic === t) }))
    .filter((x) => x.rows.length)
    .sort((a, b) => b.rows.length - a.rows.length);
  const months = [...new Set(rows.map((r) => r.month))].sort();
  const problems = new Map<string, number>();
  for (const r of rows) for (const p of r.problems) problems.set(p.toLowerCase(), (problems.get(p.toLowerCase()) ?? 0) + 1);

  const funnelRows = Object.entries(funnel)
    .sort()
    .map(([m, f]) => `| ${m} | ${f.checked ?? 0} | ${f.no_reply_48h ?? 0} (${pct(f.no_reply_48h ?? 0, f.checked ?? 0)}) | ${f.meta_took_back ?? 0} | ${f.photo_only_reply ?? 0} | ${f.no_question ?? 0} | ${f.usable ?? 0} |`);

  const examples = byTopic
    .map(({ t, rows: rs }) =>
      `## ${t} (${rs.length})\n\n` +
      rs
        .map((r) => [
          `### [${r.verdict}${r.ok_to_send ? ', ok to send' : ''}] ${r.askedAtPht} PHT · sales replied after ${hours(r.replyMinutes)}${r.hadPhoto ? ' · photo' : ''}${r.customerLinked ? '' : ' · not linked'}`,
          `**Customer:** ${r.customer.replace(/\n/g, ' / ')}`,
          `**Sales sent:** ${r.salesReply.replace(/\n/g, ' / ')}`,
          `**Chatbot draft:** ${r.botReply.replace(/\n/g, ' / ')}`,
          `_Grader:_ ${r.note}${r.problems.length ? ` (${r.problems.join(', ')})` : ''}`,
          '',
        ].join('\n\n'))
        .join('\n')
    )
    .join('\n');

  const md = `# Chatbot replay test (${new Date().toISOString().slice(0, 10)})

Real chats Meta's AI handed to sales since ${fromPht}. The chatbot drafted the first reply; a second AI call graded it against what sales actually sent. Prices, stock and order statuses are as of today.

## Results by topic

${head}
${byTopic.map((x) => summaryRow(x.t, x.rows)).join('\n')}
${summaryRow('**All**', rows)}

## By month

${head}
${months.map((m) => summaryRow(m, rows.filter((r) => r.month === m))).join('\n')}

## Most common problems

${[...problems.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([p, n]) => `- ${p}: ${n}`).join('\n') || '- none'}

## Handovers checked

Median time from Meta's handover to the first sales reply (answered within ${REPLY_WINDOW_H} h): **${hours(median(replyMins))}**.

| Month | Checked | No reply in ${REPLY_WINDOW_H} h | Meta took it back | Reply was only a photo | No customer question | Used |
|---|---|---|---|---|---|---|
${funnelRows.join('\n')}

# Examples

${examples}
`;
  fs.writeFileSync(`${outPath}.md`, md);
  fs.writeFileSync(`${outPath}.json`, JSON.stringify({ funnel, rows }, null, 1));
}

async function main() {
  const fromIso = new Date(`${fromPht}T00:00:00+08:00`).toISOString();
  const transfers = await sql<Transfer>(transferSql(fromIso));
  console.log(`Handovers to check: ${transfers.length}`);

  const prepared = await pool(transfers, 6, (t) => prepare(t).catch(() => 'no_question' as Skip));
  const funnel: Record<string, Record<string, number>> = {};
  const usable: Prepared[] = [];
  const replyMins: number[] = [];
  transfers.forEach((t, i) => {
    const f = (funnel[t.m] ??= {});
    f.checked = (f.checked ?? 0) + 1;
    const p = prepared[i];
    if (typeof p === 'string') {
      f[p] = (f[p] ?? 0) + 1;
      return;
    }
    replyMins.push((new Date(p.replyAt).getTime() - new Date(t.created_at).getTime()) / 60000);
    if (onlyRe && !new RegExp(onlyRe, 'i').test(p.burst.map((l) => l.message_text).join(' '))) return;
    if ((f.usable ?? 0) < per) {
      f.usable = (f.usable ?? 0) + 1;
      usable.push(p);
    }
  });
  console.log(`Usable: ${usable.length}. Drafting and grading...`);
  assertBulkLlmAllowed({ scriptName: 'chatbot-replay-test.ts', callCount: usable.length * 2 });

  const settings = await loadChatbotSettingsAndRules(supabase);
  let errors = 0;
  const results = await pool(usable, 3, async (p) => {
    try {
      const r = await replay(p, settings);
      process.stdout.write('.');
      return r;
    } catch (err) {
      errors++;
      process.stdout.write('x');
      if (errors <= 3) console.error(`\n${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  });
  const rows = results.filter((r): r is Row => r !== null);
  console.log(`\nDone: ${rows.length} graded, ${errors} failed.`);
  writeReport(rows, funnel, replyMins.map(Math.round));
  console.log(`Wrote ${outPath}.md and .json`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
