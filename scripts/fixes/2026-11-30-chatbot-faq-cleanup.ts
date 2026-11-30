/**
 * Chatbot knowledge base cleanup (2026-11-30).
 *
 * - Adds the core store FAQs (CORE_STORE_FAQS) and embeds every verified FAQ, so the
 *   chatbot's vector search can find them (the 2 existing ones had no embedding).
 * - Dismisses the 167 pending FAQs from the May 2026 testing period: AI-generated,
 *   full of "[insert location]" placeholders and wrong policies (open parcel before
 *   paying, 50% down payment, walk-in shop, 7-day returns, LBC). Dismissed, not
 *   deleted: set status back to 'pending' to restore.
 *
 * Usage: .\node_modules\.bin\tsx.cmd scripts\fixes\2026-11-30-chatbot-faq-cleanup.ts [--apply]
 */
import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import {
  CORE_STORE_FAQS,
  saveVerifiedFaq,
  seedDefaultStoreFaqs,
} from '../../src/lib/services/chatbot/chatbot-knowledge-service';

for (const line of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^"|"$/g, '');
}

const apply = process.argv.includes('--apply');
const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

async function main() {
  const { data: pending, error } = await supabase
    .from('pending_faqs')
    .select('id, created_at')
    .eq('status', 'pending');
  if (error) throw error;
  const testing = (pending ?? []).filter((r) => String(r.created_at) < '2026-07-01');
  console.log(`Pending FAQs: ${pending?.length ?? 0}, from before July (to dismiss): ${testing.length}`);
  if (!apply) {
    console.log('Dry run. Pass --apply to seed core FAQs and dismiss the testing ones.');
    return;
  }

  const seeded = await seedDefaultStoreFaqs(supabase);
  console.log('Seeded core FAQs:', seeded);

  // Core answers changed since they were saved (e.g. lay-away: no cancellation, non-refundable).
  const { data: saved } = await supabase.from('gold_standard_knowledge').select('id, question, answer');
  for (const faq of CORE_STORE_FAQS) {
    const row = (saved ?? []).find((r) => String(r.question).trim().toLowerCase() === faq.question.toLowerCase());
    if (row && String(row.answer).trim() !== faq.answer) {
      await saveVerifiedFaq(supabase, { id: String(row.id), question: faq.question, answer: faq.answer });
      console.log('Updated answer:', faq.question);
    }
  }

  const ids = testing.map((r) => r.id);
  for (let i = 0; i < ids.length; i += 100) {
    const { error: upErr } = await supabase
      .from('pending_faqs')
      .update({ status: 'dismissed' })
      .in('id', ids.slice(i, i + 100));
    if (upErr) throw upErr;
  }
  console.log(`Dismissed ${ids.length} testing-period FAQs.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
