/**
 * Builds the chatbot's library of past answers (`chatbot_past_answers`). Pairing, privacy
 * filters and saving live in src/lib/services/chatbot/chatbot-answer-library-builder.ts;
 * the daily cron (/api/cron/recount-reminder) tops it up automatically.
 *
 * Usage: .\node_modules\.bin\tsx.cmd scripts\build-chatbot-answer-library.ts [--from=2026-08-01] [--dry-run]
 *   --from    full build of every chat since that date (Philippine date).
 *   no --from the same top-up the cron does (chats since the newest saved pair).
 */
import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import {
  MAX_ROWS_PER_ANSWER,
  pairsForCustomer,
  savePastAnswerPairs,
  updateAnswerLibrary,
  type LibraryLogRow,
  type PastAnswerPair,
} from '../src/lib/services/chatbot/chatbot-answer-library-builder';

for (const line of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^"|"$/g, '');
}

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const dryRun = process.argv.includes('--dry-run');
const BUCKETS = 80; // small reads: large Management API responses get their connection reset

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

const loadBucket = (bucket: number, fromIso: string) =>
  sql<LibraryLogRow>(`
    select customer_psid, customer_name, sender_type, message_text, created_at,
      coalesce((metadata->>'sent_by_bot')::boolean, false) as by_bot
    from conversation_logs
    where created_at >= '${fromIso}'
      and abs(hashtext(customer_psid)) % ${BUCKETS} = ${bucket}
    order by customer_psid, created_at`);

async function fullBuild(fromIso: string) {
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
  await savePastAnswerPairs(supabase, toInsert, uses, {
    onProgress: (n) => process.stdout.write(`\rSaved ${n}/${toInsert.length}`),
  });
  console.log('');

  // Keep answer_uses current for templates seen again in this run.
  const usesRows = [...uses.entries()].filter(([, n]) => n > 1);
  for (let i = 0; i < usesRows.length; i += 500) {
    const values = usesRows.slice(i, i + 500).map(([h, n]) => `('${h}', ${n})`).join(',');
    await sql(`update chatbot_past_answers c set answer_uses = greatest(c.answer_uses, v.n)
      from (values ${values}) as v(h, n) where c.answer_hash = v.h`);
  }
}

async function main() {
  const from = arg('from');
  if (from) {
    await fullBuild(new Date(`${from}T00:00:00+08:00`).toISOString());
  } else {
    // --top-up-from=ISO re-checks an older window (already-saved pairs are skipped).
    console.log(await updateAnswerLibrary(supabase, { timeBudgetMs: 5 * 60_000, from: arg('top-up-from') }));
  }
  console.log('Done.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
