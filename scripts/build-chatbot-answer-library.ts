/**
 * Builds the chatbot's library of past answers (`chatbot_past_answers`): what a customer
 * asked on Messenger, paired with what a human sales agent replied, with a search
 * embedding. The chatbot pulls the most similar pairs as examples when it drafts a reply
 * (chatbot-past-answers-service.ts).
 *
 * Pairs kept: customer message(s) since the page last spoke -> the first human reply
 * (consecutive messages until the customer speaks again) within 24 h. Skipped: Meta AI's
 * replies, the page's automated greetings, photo-only replies, and anything with personal
 * or order details (phone, address, order #, GCash ref, tracking, email). Customer names
 * are replaced with [name]. Repeated templates are capped per answer.
 *
 * Usage: .\node_modules\.bin\tsx.cmd scripts\build-chatbot-answer-library.ts [--from=2026-08-01] [--dry-run]
 *   Without --from it continues from the newest pair already saved (minus 2 days).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { isMetaSystemOrNoise, isTrivialCustomerMessage } from '../src/lib/services/chatbot/meta-thread-state';
import { embedPastAnswerTexts } from '../src/lib/services/chatbot/chatbot-past-answers-service';

for (const line of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^"|"$/g, '');
}

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const dryRun = process.argv.includes('--dry-run');
const BUCKETS = 80; // small reads: large Management API responses get their connection reset
const MAX_ROWS_PER_ANSWER = 25;
const REPLY_WINDOW_MS = 24 * 3600_000;

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

async function sql<T>(query: string): Promise<T[]> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(`https://api.supabase.com/v1/projects/${process.env.SUPABASE_PROJECT_REF}/database/query`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query }),
      });
      if (res.ok) return (await res.json()) as T[];
      if (attempt >= 4) throw new Error(`SQL ${res.status}: ${(await res.text()).slice(0, 300)}`);
    } catch (err) {
      if (attempt >= 4 || (err instanceof Error && err.message.startsWith('SQL '))) throw err;
    }
    await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
  }
}

interface LogRow {
  customer_psid: string;
  customer_name: string | null;
  sender_type: string;
  message_text: string | null;
  created_at: string;
  by_bot: boolean;
}

export interface PastAnswerPair {
  customer_psid: string;
  question: string;
  answer: string;
  asked_at: string;
  answered_at: string;
  reply_minutes: number;
  answer_hash: string;
  pair_hash: string;
}

// ---------- Privacy ----------

const PERSONAL_RE = [
  /(\+?63|0)9\d{2}[\s.-]?\d{3}[\s.-]?\d{4}/, // PH mobile
  /\b\d{4}\s?\d{3}\s?\d{6}\b/, // 13-digit GCash reference
  /[\w.+-]+@[\w-]+\.[\w.]+/, // email
  /#\s?[0-9A-F]{6,8}\b/i, // order number
  /\b(SPEPH|SPXPH|PH)\d{8,}\b/i, // tracking
  /\b(brgy|barangay|purok|sitio|subd|subdivision|blk|block \d|lot \d|phase \d|zip ?code)\b/i, // address
  /\b(street|st\.|avenue|ave\.)\s/i,
];
const hasPersonal = (s: string) => PERSONAL_RE.some((re) => re.test(s));

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function scrubNames(text: string, name: string | null): string {
  let out = text.replace(/^(hi|hello|hellow|helo|good (morning|afternoon|evening))\s+[A-Z][\w'.-]*( [A-Z][\w'.-]*)?\s*([,!])/gim, '$1 [name]$4');
  for (const part of (name || '').split(/\s+/).filter((w) => w.length >= 3)) {
    out = out.replace(new RegExp(`\\b${escapeRe(part)}\\b`, 'gi'), '[name]');
  }
  return out.replace(/(\[name\]\s*){2,}/g, '[name] ');
}

// Button taps and photos carry no product in the text; short non-questions need context we don't keep.
const BUTTON_ONLY = new Set(['view details', 'sent a photo', 'view sizes prices', 'get started', 'photo']);
const ASKS_RE = /\b(hm|how|magkano|mgkno|mgkano|price|presyo|saan|san|ano|anong|pwede|pede|avail|available|meron|may|ilan|kailan|paano|pano)\b|\?/i;
function usefulQuestion(q: string): boolean {
  const n = norm(q);
  const lines = q.split('\n').map((l) => norm(l)).filter((l) => l && !BUTTON_ONLY.has(l));
  if (!lines.length) return false;
  return n.length >= 20 || ASKS_RE.test(q);
}

const norm = (s: string) => s.toLowerCase().replace(/\[name\]/g, '').replace(/[^a-z0-9₱]+/g, ' ').trim();
const md5 = (s: string) => crypto.createHash('md5').update(s).digest('hex');

// ---------- Pairing ----------

const AI_CLAIM_RE = /^your ai agent will respond/i;
const AI_END_RE = /^(?:\[system\]\s*)?(your ai agent transferred this chat|you took over this chat)/i;

function pairsForCustomer(rows: LogRow[]): PastAnswerPair[] {
  const pairs: PastAnswerPair[] = [];
  let metaAi = false;
  let burst: LogRow[] = [];
  let reply: LogRow[] = [];

  const flush = () => {
    if (burst.length && reply.length) {
      const name = burst[0].customer_name;
      const qRaw = burst.map((r) => r.message_text).join('\n');
      const aRaw = reply.map((r) => r.message_text).join('\n');
      const askedAt = burst[burst.length - 1].created_at;
      const answeredAt = reply[0].created_at;
      const gapMs = new Date(answeredAt).getTime() - new Date(askedAt).getTime();
      const answerOnlyPhotos = reply.every((r) => r.message_text === '[Sent a photo]');
      if (!answerOnlyPhotos && gapMs <= REPLY_WINDOW_MS && !hasPersonal(qRaw) && !hasPersonal(aRaw)) {
        const question = scrubNames(qRaw, name).slice(0, 600).trim();
        const answer = scrubNames(aRaw.replace(/\n?\[Sent a photo\]/g, ' [photo]'), name).slice(0, 1200).trim();
        if (usefulQuestion(question) && norm(answer).length >= 8 && !/\*\*/.test(answer)) {
          const answerHash = md5(norm(answer));
          pairs.push({
            customer_psid: burst[0].customer_psid,
            question,
            answer,
            asked_at: askedAt,
            answered_at: answeredAt,
            reply_minutes: Math.round(gapMs / 60000),
            answer_hash: answerHash,
            pair_hash: md5(`${norm(question)}|${answerHash}`),
          });
        }
      }
    }
    burst = [];
    reply = [];
  };

  for (const r of rows) {
    const text = (r.message_text || '').trim();
    if (AI_CLAIM_RE.test(text)) {
      flush();
      metaAi = true;
      continue;
    }
    if (AI_END_RE.test(text)) {
      metaAi = false;
      continue;
    }
    if (r.sender_type === 'customer') {
      if (reply.length) flush();
      if (!isMetaSystemOrNoise(text) && !isTrivialCustomerMessage(text)) burst.push(r);
      if (burst.length > 6) burst.shift();
      continue;
    }
    if (isMetaSystemOrNoise(text)) continue;
    if (metaAi || r.by_bot) {
      // Meta's AI (or our bot) answered: not a sales example.
      burst = [];
      reply = [];
      continue;
    }
    // Later follow-ups (e.g. next day "any update?") are not part of the answer.
    const withinReply = !reply.length || new Date(r.created_at).getTime() - new Date(reply[0].created_at).getTime() <= 30 * 60_000;
    if (burst.length && reply.length < 4 && withinReply) reply.push(r);
  }
  flush();
  return pairs;
}

async function loadBucket(bucket: number, fromIso: string): Promise<LogRow[]> {
  return sql<LogRow>(`
    select customer_psid, customer_name, sender_type, message_text, created_at,
      coalesce((metadata->>'sent_by_bot')::boolean, false) as by_bot
    from conversation_logs
    where created_at >= '${fromIso}'
      and abs(hashtext(customer_psid)) % ${BUCKETS} = ${bucket}
    order by customer_psid, created_at`);
}

async function main() {
  let fromIso: string;
  if (arg('from')) {
    fromIso = new Date(`${arg('from')}T00:00:00+08:00`).toISOString();
  } else {
    const [latest] = await sql<{ max: string | null }>('select max(answered_at) as max from chatbot_past_answers');
    fromIso = latest?.max
      ? new Date(new Date(latest.max).getTime() - 2 * 86400_000).toISOString()
      : new Date('2026-08-01T00:00:00+08:00').toISOString();
  }
  console.log(`Reading chats since ${fromIso}${dryRun ? ' (dry run)' : ''}`);

  const all: PastAnswerPair[] = [];
  let rowsRead = 0;
  for (let b = 0; b < BUCKETS; b++) {
    const rows = await loadBucket(b, fromIso);
    rowsRead += rows.length;
    let start = 0;
    for (let i = 1; i <= rows.length; i++) {
      if (i === rows.length || rows[i].customer_psid !== rows[start].customer_psid) {
        all.push(...pairsForCustomer(rows.slice(start, i)));
        start = i;
      }
    }
    process.stdout.write(`\rBuckets ${b + 1}/${BUCKETS} · messages ${rowsRead} · pairs ${all.length}`);
  }
  console.log('');

  // Dedupe, count how often each answer was sent, cap repeated templates (keep newest).
  const uses = new Map<string, number>();
  for (const p of all) uses.set(p.answer_hash, (uses.get(p.answer_hash) ?? 0) + 1);
  const seen = new Set<string>();
  const perAnswer = new Map<string, number>();
  const kept = all
    .sort((a, b) => b.answered_at.localeCompare(a.answered_at))
    .filter((p) => {
      if (seen.has(p.pair_hash)) return false;
      seen.add(p.pair_hash);
      const n = (perAnswer.get(p.answer_hash) ?? 0) + 1;
      perAnswer.set(p.answer_hash, n);
      return n <= MAX_ROWS_PER_ANSWER;
    });
  console.log(`Pairs found: ${all.length}; unique answers: ${uses.size}; kept after dedupe/cap: ${kept.length}`);

  if (dryRun) {
    const sample = kept.filter((_, i) => i % Math.max(1, Math.floor(kept.length / 15)) === 0).slice(0, 15);
    for (const p of sample) console.log(`\nQ: ${p.question.replace(/\s+/g, ' ').slice(0, 160)}\nA: ${p.answer.replace(/\s+/g, ' ').slice(0, 200)}`);
    return;
  }

  // Via SQL, not PostgREST: the API returns at most 1,000 rows.
  const existing = await sql<{ pair_hash: string }>(`select pair_hash from chatbot_past_answers where answered_at >= '${fromIso}'`);
  const existingSet = new Set(existing.map((r) => r.pair_hash));
  const toInsert = kept.filter((p) => !existingSet.has(p.pair_hash));
  console.log(`New pairs to embed and save: ${toInsert.length}`);

  for (let i = 0; i < toInsert.length; i += 100) {
    const batch = toInsert.slice(i, i + 100);
    const vectors = await embedPastAnswerTexts(batch.map((p) => p.question));
    const rows = batch.map((p, k) => ({
      ...p,
      answer_uses: uses.get(p.answer_hash) ?? 1,
      embedding: vectors[k] ? `[${vectors[k]!.join(',')}]` : null,
    }));
    for (let attempt = 0; ; attempt++) {
      const { error } = await supabase.from('chatbot_past_answers').upsert(rows, { onConflict: 'pair_hash', ignoreDuplicates: true });
      if (!error) break;
      if (attempt >= 3) throw error; // dropped connections happen; retry a few times
      await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
    }
    process.stdout.write(`\rSaved ${Math.min(i + 100, toInsert.length)}/${toInsert.length}`);
  }
  console.log('');

  // Keep answer_uses current for templates seen again in this run.
  const usesRows = [...uses.entries()].filter(([, n]) => n > 1);
  for (let i = 0; i < usesRows.length; i += 500) {
    const values = usesRows.slice(i, i + 500).map(([h, n]) => `('${h}', ${n})`).join(',');
    await sql(`update chatbot_past_answers c set answer_uses = greatest(c.answer_uses, v.n)
      from (values ${values}) as v(h, n) where c.answer_hash = v.h`);
  }
  console.log('Done.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
