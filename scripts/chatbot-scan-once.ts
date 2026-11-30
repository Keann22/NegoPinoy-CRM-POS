/**
 * Runs one chatbot shadow scan now, the same as an open dashboard would
 * (drafts only; nothing is sent while auto-send is off).
 * Usage: .\node_modules\.bin\tsx.cmd scripts\chatbot-scan-once.ts
 */
import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { runThrottledChatbotScan } from '../src/lib/services/chatbot/chatbot-auto-scan';
import { scanTransferredInquiries } from '../src/lib/services/chatbot/chatbot-burst-worker';

for (const line of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^"|"$/g, '');
}

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const run = process.argv.includes('--drain')
  ? scanTransferredInquiries(supabase, { maxThreads: 8, maxCandidates: 1000, lookbackHours: 24 })
  : runThrottledChatbotScan(supabase);
run.then((r) => console.log(JSON.stringify(r)));
