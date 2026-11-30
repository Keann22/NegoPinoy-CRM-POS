/**
 * Chatbot backtest: run the Wais na Nanay chatbot on real customer questions from the
 * past days and put its draft next to what the page actually replied. Saves nothing
 * to the database (no chatbot_replies, no sessions, no processed flags); costs one
 * Gemini reply call + 1-2 embedding calls per sample.
 *
 * Caveat: stock, prices and orders are read as they are NOW, not as they were when the
 * customer asked.
 *
 * Usage: .\node_modules\.bin\tsx.cmd scripts\chatbot-backtest.ts [--days=7] [--per=8] [--out=scripts/reports/x.md]
 */
import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { retrieveChatbotContext } from '../src/lib/services/chatbot/chatbot-retrieval-service';
import { generateChatbotReply } from '../src/lib/services/chatbot/chatbot-reply-engine';
import { loadChatbotSettingsAndRules } from '../src/lib/services/chatbot/chatbot-settings-service';
import {
  classifyMetaThread,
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
const days = Number(arg('days', '7'));
const per = Number(arg('per', '8'));
const outPath = arg('out', `scripts/reports/${new Date().toISOString().slice(0, 10)}-chatbot-backtest`);

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

async function sql<T>(query: string): Promise<T[]> {
  const res = await fetch(`https://api.supabase.com/v1/projects/${process.env.SUPABASE_PROJECT_REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  if (!res.ok) throw new Error(`SQL ${res.status}: ${await res.text()}`);
  return (await res.json()) as T[];
}

interface Sample {
  id: string;
  customer_psid: string;
  message_text: string;
  created_at: string;
  reply_at: string;
  cat: string;
}

// Customer questions the page answered within 2 hours, a few per kind, picked pseudo-randomly.
const SAMPLE_SQL = `
with c as (
  select l.id, l.customer_psid, l.message_text, l.created_at,
    (select min(a.created_at) from conversation_logs a
      where a.customer_psid = l.customer_psid and a.sender_type = 'agent'
        and a.created_at > l.created_at and a.created_at < l.created_at + interval '2 hours'
        and a.message_text not ilike '[System]%') as reply_at,
    case
      when l.message_text ~* '(magkano|\\mhm\\M|how much|price|presyo)' then 'price'
      when l.message_text ~* '(avail|stock|meron pa|meron po ba|may .* pa)' then 'availability'
      when l.message_text ~* '(layaway|lay-away|hulog|hulugan|installment|gcash|\\mcod\\M|bayad)' then 'payment'
      when l.message_text ~* '(order ko|tracking|kailan|dating|darating|nasaan)' then 'order_status'
      else 'other' end as cat
  from conversation_logs l
  where l.sender_type = 'customer'
    and l.created_at between now() - interval '${days} days' and now() - interval '3 hours'
    and length(l.message_text) >= 8
    and l.message_text not ilike '[%'
    and l.message_text not in ('Get started', 'View Sizes & Prices')
)
select id, customer_psid, message_text, created_at, reply_at, cat from (
  select c.*, row_number() over (partition by cat order by md5(id::text)) rn
  from c where reply_at is not null
) x where rn <= ${per} order by cat, created_at`;

async function runSample(s: Sample, settings: Awaited<ReturnType<typeof loadChatbotSettingsAndRules>>) {
  const { data: before } = await supabase
    .from('conversation_logs')
    .select('id, sender_type, message_text, created_at, metadata, chatbot_processed_at')
    .eq('customer_psid', s.customer_psid)
    .lte('created_at', s.created_at)
    .order('created_at', { ascending: false })
    .limit(28);
  const { data: after } = await supabase
    .from('conversation_logs')
    .select('sender_type, message_text, created_at')
    .eq('customer_psid', s.customer_psid)
    .gte('created_at', s.reply_at)
    .order('created_at', { ascending: true })
    .limit(8);

  const logs = ((before ?? []) as ThreadLogRow[]).reverse();
  const cls = classifyMetaThread(logs);

  // The customer's burst: their messages since the page last spoke, up to this one.
  const burst: ThreadLogRow[] = [];
  for (let i = logs.length - 1; i >= 0; i--) {
    const l = logs[i];
    if (l.sender_type !== 'customer') {
      if (isMetaSystemOrNoise(l.message_text)) continue;
      break;
    }
    if (!isMetaSystemOrNoise(l.message_text) && !isTrivialCustomerMessage(l.message_text)) burst.unshift(l);
    if (burst.length >= 6) break;
  }
  const latestCustomerText = burst.map((l) => l.message_text).join('\n') || s.message_text;
  const attachmentUrl =
    [...burst].reverse().map((l) => (l.metadata?.image_url ? String(l.metadata.image_url) : null)).find(Boolean) ?? null;

  const pageReply: string[] = [];
  for (const r of after ?? []) {
    if (r.sender_type === 'customer') break;
    if (!isMetaSystemOrNoise(r.message_text)) pageReply.push(String(r.message_text));
    if (pageReply.length >= 3) break;
  }

  const transcriptText = cls.cleanTranscript
    .slice(-14)
    .map((t) => `[${t.sender === 'customer' ? 'CUSTOMER' : 'STAFF/META'}]: ${t.text}`)
    .join('\n');

  const context = await retrieveChatbotContext(supabase, {
    psid: s.customer_psid,
    searchText: latestCustomerText,
    attachmentUrl,
  });
  const gen = await generateChatbotReply({
    settings: settings.settings,
    enabledTopics: settings.rules.filter((r) => r.enabled).map((r) => r.topic),
    context,
    prevBuyerNeeds: {},
    prevOrderDraft: null,
    transferReason: cls.transferReason,
    transcriptText,
    latestCustomerText,
    attachmentUrl,
  });

  return {
    cat: s.cat,
    askedAtPht: new Date(new Date(s.created_at).getTime() + 8 * 3600_000).toISOString().slice(0, 16).replace('T', ' '),
    threadState: cls.state,
    customerLinked: Boolean(context.customer),
    customer: latestCustomerText,
    hadPhoto: Boolean(attachmentUrl),
    pageReply: pageReply.join('\n'),
    botReply: gen.draftReply,
    topic: gen.topic,
    confidence: gen.confidence,
    escalate: gen.shouldEscalate,
    escalationReason: gen.escalationReason,
    topProducts: context.matchedProducts.slice(0, 3).map((p) => `${p.name} ₱${p.effectivePrice}`),
    faqs: context.matchedFaqs.map((f) => f.question),
  };
}

async function main() {
  const samples = await sql<Sample>(SAMPLE_SQL);
  console.log(`Samples: ${samples.length}`);
  const settings = await loadChatbotSettingsAndRules(supabase);
  const results: Array<Awaited<ReturnType<typeof runSample>> | { cat: string; customer: string; error: string }> = [];

  const queue = [...samples];
  async function worker() {
    for (let s = queue.shift(); s; s = queue.shift()) {
      try {
        results.push(await runSample(s, settings));
        process.stdout.write('.');
      } catch (err) {
        results.push({ cat: s.cat, customer: s.message_text, error: err instanceof Error ? err.message : String(err) });
        process.stdout.write('x');
      }
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  console.log('');

  results.sort((a, b) => a.cat.localeCompare(b.cat));
  fs.writeFileSync(`${outPath}.json`, JSON.stringify(results, null, 1));
  const md = results
    .map((r, i) => {
      if ('error' in r) return `### ${i + 1}. [${r.cat}] ERROR\n> ${r.customer}\n\n${r.error}\n`;
      return [
        `### ${i + 1}. [${r.cat}] ${r.askedAtPht} PHT · thread: ${r.threadState} · linked: ${r.customerLinked ? 'yes' : 'no'}${r.hadPhoto ? ' · photo' : ''}`,
        `**Customer:** ${r.customer.replace(/\n/g, ' / ')}`,
        `**Page replied:** ${r.pageReply.replace(/\n/g, ' / ') || '(nothing)'}`,
        `**Bot draft** (${r.topic}, ${Math.round(r.confidence * 100)}%${r.escalate ? `, ESCALATE: ${r.escalationReason}` : ''}): ${r.botReply.replace(/\n/g, ' / ')}`,
        `_Products found:_ ${r.topProducts.join('; ') || 'none'} · _FAQs:_ ${r.faqs.join('; ') || 'none'}`,
        '',
      ].join('\n\n');
    })
    .join('\n');
  fs.writeFileSync(`${outPath}.md`, `# Chatbot backtest (${new Date().toISOString().slice(0, 10)})\n\n${md}`);
  console.log(`Wrote ${outPath}.md and .json`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
