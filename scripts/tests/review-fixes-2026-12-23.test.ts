import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { toMessengerText, withoutHonorific } from '@/lib/services/chatbot/chatbot-text-guards';

// 1. Bot text never keeps Ma'am / Sir (owner rule 2026-12-03).
const cases: [string, string][] = [
  ["Walang anuman po, Ma'am/Sir Luz! 😊 Maraming salamat din po.", 'Walang anuman po, Luz! 😊 Maraming salamat din po.'],
  ["Hello po, Ma'am/Sir! 😊 Narito po ang mga blender:", 'Hello po! 😊 Narito po ang mga blender:'],
  ["Salamat po sa pag-update, Ma'am Ana! Perfect po.", 'Salamat po sa pag-update, Ana! Perfect po.'],
  ["Opo ma'am pwede po.", 'Opo pwede po.'],
  ['Sir, available po ito.', 'Available po ito.'],
  ['Hi Mam! ₱1,640 po ang 25kg.', 'Hi! ₱1,640 po ang 25kg.'],
  ['Thank you po, sir.', 'Thank you po.'],
  ['Hello po Maam Rose, ito po: • 5kg: ₱750', 'Hello po Rose, ito po: • 5kg: ₱750'],
  ['Sirloin steak tray po ₱350. iPhone case wala po.', 'Sirloin steak tray po ₱350. iPhone case wala po.'],
  ['Madame Bakery set po ₱500', 'Madame Bakery set po ₱500'],
  ['Ate Joy, ito po ang presyo.', 'Ate Joy, ito po ang presyo.'],
];
for (const [input, want] of cases) assert.equal(toMessengerText(input), want, input);
const untouched = 'Price : ₱100 po\niPhone case , wala po';
assert.equal(withoutHonorific(untouched), untouched, 'Text without an honorific comes back unchanged');

const promptSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/services/chatbot/chatbot-persona-prompt.ts'), 'utf8');
assert.ok(!promptSrc.includes('default honorific: "${settings.defaultHonorific}"'), 'Prompt must not offer a default honorific');
assert.ok(!promptSrc.includes('or the neutral "${settings.defaultHonorific}"'), 'Rule 6 must not offer Ma\'am/Sir');

// 2. Follow-ups start alongside the chatbot scan, not on leftover time.
const cronSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/app/api/cron/chatbot-scan/route.ts'), 'utf8');
const fuStart = cronSrc.indexOf('const followupPromise = runThrottledFollowupScan(');
assert.ok(fuStart > 0, 'Cron starts the follow-up scan early');
assert.ok(fuStart < cronSrc.indexOf('scanTransferredInquiries(supabase'), 'Follow-up scan starts before the chatbot scan');
assert.ok(cronSrc.includes('FOLLOWUP_PARALLEL_BUDGET_MS'), 'Follow-up scan has its own budget');

// 3. Completed orders with no ship date (walk-in, pick-up, rider COD) are in the payment audit.
const auditSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/services/payments/payment-audit-service.ts'), 'utf8');
assert.ok(auditSrc.includes('shipped_at, completed_at, status'), 'Audit reads completed_at');
assert.ok(auditSrc.includes('shippedAt: leftAt'), 'Audit dates no-ship-date orders by completion');
const todoSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/services/owner-todo/payment-audit-todo.ts'), 'utf8');
assert.ok(todoSrc.includes('handOverUnpaid'), 'Owner To-Do counts released-but-unpaid walk-in / Lalamove orders');

console.log('REVIEW_FIXES_2026_12_23_TESTS_PASSED');
