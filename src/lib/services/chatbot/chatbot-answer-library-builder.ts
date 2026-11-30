import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { embedPastAnswerTexts } from './chatbot-past-answers-service';
import { isMetaSystemOrNoise, isTrivialCustomerMessage } from './meta-thread-state';

/**
 * Builds the library of past answers (`chatbot_past_answers`) from Messenger chats:
 * customer message(s) since the page last spoke -> the first human sales reply.
 *
 * - Full build: scripts/build-chatbot-answer-library.ts (reads all chats since a date).
 * - Daily top-up: `updateAnswerLibrary()`, called by the daily cron, adds chats since the
 *   newest saved pair.
 *
 * Skipped: Meta AI's replies, the page's automated greetings (Meta noise), photo-only
 * replies, button/photo-only questions, AI-formatted text, and anything with personal or
 * order details (phone, address, order #, GCash ref, tracking, email). Names -> [name].
 */

export interface LibraryLogRow {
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

export const MAX_ROWS_PER_ANSWER = 25;
const REPLY_WINDOW_MS = 24 * 3600_000;
const REPLY_SPAN_MS = 30 * 60_000;

// ---------- Privacy and quality ----------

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

const norm = (s: string) => s.toLowerCase().replace(/\[name\]/g, '').replace(/[^a-z0-9₱]+/g, ' ').trim();
const md5 = (s: string) => crypto.createHash('md5').update(s).digest('hex');

// Button taps and photos carry no product in the text; short non-questions need context we don't keep.
const BUTTON_ONLY = new Set(['view details', 'sent a photo', 'view sizes prices', 'get started', 'photo']);
const ASKS_RE = /\b(hm|how|magkano|mgkno|mgkano|price|presyo|saan|san|ano|anong|pwede|pede|avail|available|meron|may|ilan|kailan|paano|pano)\b|\?/i;
function usefulQuestion(q: string): boolean {
  const lines = q.split('\n').map((l) => norm(l)).filter((l) => l && !BUTTON_ONLY.has(l));
  if (!lines.length) return false;
  return norm(q).length >= 20 || ASKS_RE.test(q);
}

// ---------- Pairing ----------

const AI_CLAIM_RE = /^your ai agent will respond/i;
const AI_END_RE = /^(?:\[system\]\s*)?(your ai agent transferred this chat|you took over this chat)/i;

/** Pairs for one customer's messages, oldest first. */
export function pairsForCustomer(rows: LibraryLogRow[]): PastAnswerPair[] {
  const pairs: PastAnswerPair[] = [];
  let metaAi = false;
  let burst: LibraryLogRow[] = [];
  let reply: LibraryLogRow[] = [];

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
    const withinReply = !reply.length || new Date(r.created_at).getTime() - new Date(reply[0].created_at).getTime() <= REPLY_SPAN_MS;
    if (burst.length && reply.length < 4 && withinReply) reply.push(r);
  }
  flush();
  return pairs;
}

/** Groups rows (any order) by customer and pairs each customer's chat in time order. */
export function pairsFromRows(rows: LibraryLogRow[]): PastAnswerPair[] {
  const byPsid = new Map<string, LibraryLogRow[]>();
  for (const r of rows) {
    const list = byPsid.get(r.customer_psid);
    if (list) list.push(r);
    else byPsid.set(r.customer_psid, [r]);
  }
  const out: PastAnswerPair[] = [];
  for (const list of byPsid.values()) {
    list.sort((a, b) => a.created_at.localeCompare(b.created_at));
    out.push(...pairsForCustomer(list));
  }
  return out;
}

// ---------- Saving ----------

/** Embeds and saves pairs (100 per batch), skipping ones already saved. Returns how many were saved. */
export async function savePastAnswerPairs(
  supabase: SupabaseClient,
  pairs: PastAnswerPair[],
  answerUses: Map<string, number>,
  opts: { deadline?: number; onProgress?: (saved: number) => void } = {}
): Promise<number> {
  let saved = 0;
  for (let i = 0; i < pairs.length; i += 100) {
    if (opts.deadline && Date.now() > opts.deadline) break;
    const batch = pairs.slice(i, i + 100);
    const vectors = await embedPastAnswerTexts(batch.map((p) => p.question));
    const rows = batch
      .map((p, k) => ({ ...p, answer_uses: answerUses.get(p.answer_hash) ?? 1, embedding: vectors[k] ? `[${vectors[k]!.join(',')}]` : null }))
      .filter((r) => r.embedding); // an unembedded pair can't be found; the next run retries it
    for (let attempt = 0; rows.length; attempt++) {
      const { error } = await supabase.from('chatbot_past_answers').upsert(rows, { onConflict: 'pair_hash', ignoreDuplicates: true });
      if (!error) break;
      if (attempt >= 3) throw error; // dropped connections happen; retry a few times
      await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
    }
    saved += rows.length;
    opts.onProgress?.(saved);
  }
  return saved;
}

// ---------- Daily top-up ----------

const PAGE = 1000;
const MAX_WINDOW_MS = 3 * 86400_000;

/**
 * Adds chats since the newest saved pair (at most 3 days per run, so a missed week
 * catches up over a few runs). Reads one day before that for context, keeps only pairs
 * answered after it, and stops before the time budget runs out. Safe to run repeatedly.
 */
export async function updateAnswerLibrary(
  supabase: SupabaseClient,
  opts: { timeBudgetMs?: number; from?: string } = {}
): Promise<{ from: string; to: string; messagesRead: number; newPairs: number; saved: number }> {
  const deadline = Date.now() + (opts.timeBudgetMs ?? 35_000);
  const { data: latest } = await supabase
    .from('chatbot_past_answers')
    .select('answered_at')
    .order('answered_at', { ascending: false })
    .limit(1);
  const fromMs = opts.from
    ? new Date(opts.from).getTime()
    : latest?.[0]?.answered_at
      ? new Date(latest[0].answered_at).getTime()
      : Date.now() - 86400_000;
  const toMs = Math.min(fromMs + MAX_WINDOW_MS, Date.now() - 3600_000); // leave the last hour: replies may still be coming
  const result = { from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString(), messagesRead: 0, newPairs: 0, saved: 0 };
  if (toMs <= fromMs) return result;

  const rows: LibraryLogRow[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await supabase
      .from('conversation_logs')
      .select('customer_psid, customer_name, sender_type, message_text, created_at, sent_by_bot:metadata->sent_by_bot')
      .gte('created_at', new Date(fromMs - 86400_000).toISOString())
      .lt('created_at', new Date(toMs).toISOString())
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + PAGE - 1);
    if (error) throw error;
    for (const r of data ?? []) {
      rows.push({ ...(r as Omit<LibraryLogRow, 'by_bot'>), by_bot: (r as { sent_by_bot?: unknown }).sent_by_bot === true });
    }
    if (!data || data.length < PAGE || Date.now() > deadline - 15_000) break;
  }
  result.messagesRead = rows.length;

  const cutoff = toMs - REPLY_SPAN_MS; // a reply this recent may still get more messages
  const candidates = pairsFromRows(rows).filter((p) => {
    const t = new Date(p.answered_at).getTime();
    return t > fromMs && t < cutoff;
  });

  // Drop pairs already saved, and templates already in the library MAX_ROWS_PER_ANSWER times.
  const uses = new Map<string, number>();
  for (const p of candidates) uses.set(p.answer_hash, (uses.get(p.answer_hash) ?? 0) + 1);
  const hashes = [...new Set(candidates.map((p) => p.pair_hash))];
  const answerHashes = [...uses.keys()];
  const existingPairs = new Set<string>();
  const existingPerAnswer = new Map<string, { count: number; uses: number }>();
  for (let i = 0; i < hashes.length; i += 200) {
    const { data } = await supabase.from('chatbot_past_answers').select('pair_hash').in('pair_hash', hashes.slice(i, i + 200));
    for (const r of data ?? []) existingPairs.add(String(r.pair_hash));
  }
  for (let i = 0; i < answerHashes.length; i += 200) {
    const { data } = await supabase
      .from('chatbot_past_answers')
      .select('answer_hash, answer_uses')
      .in('answer_hash', answerHashes.slice(i, i + 200))
      .limit(5000);
    for (const r of data ?? []) {
      const e = existingPerAnswer.get(String(r.answer_hash)) ?? { count: 0, uses: 0 };
      existingPerAnswer.set(String(r.answer_hash), { count: e.count + 1, uses: Math.max(e.uses, Number(r.answer_uses ?? 1)) });
    }
  }

  const perAnswer = new Map<string, number>();
  const seen = new Set<string>();
  const toSave = candidates.filter((p) => {
    if (existingPairs.has(p.pair_hash) || seen.has(p.pair_hash)) return false;
    seen.add(p.pair_hash);
    const n = (perAnswer.get(p.answer_hash) ?? existingPerAnswer.get(p.answer_hash)?.count ?? 0) + 1;
    perAnswer.set(p.answer_hash, n);
    return n <= MAX_ROWS_PER_ANSWER;
  });
  result.newPairs = toSave.length;

  const totalUses = new Map<string, number>();
  for (const [h, n] of uses) totalUses.set(h, (existingPerAnswer.get(h)?.uses ?? 0) + n);
  result.saved = await savePastAnswerPairs(supabase, toSave, totalUses, { deadline: deadline - 5_000 });

  // Templates sent again: bump the count on rows already saved (a hint for the prompt).
  for (const [h, n] of totalUses) {
    const prev = existingPerAnswer.get(h);
    if (prev && n > prev.uses) {
      if (Date.now() > deadline) break;
      await supabase.from('chatbot_past_answers').update({ answer_uses: n }).eq('answer_hash', h);
    }
  }
  return result;
}
