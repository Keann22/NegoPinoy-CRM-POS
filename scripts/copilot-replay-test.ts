/**
 * Historical Replay & Simulation Benchmark for Messenger AI Copilot.
 * Zero live DB writes: replays recent ground-truth Sales events + inquiry-only controls
 * through buildBurstContext(asOfIso) + analyzeMessengerBurst and grades the results.
 *
 * Usage: .\node_modules\.bin\tsx.cmd scripts\copilot-replay-test.ts [--days=60] [--per=60] [--controls=60] [--concurrency=4]
 */
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { loadSharedCatalogSnapshot } from '../src/lib/services/customers/customer-profile-context';
import { analyzeMessengerBurst } from '../src/lib/services/messenger-ai/messenger-ai-analyzer';
import { buildBurstContext, type ReadyMessageBurst } from '../src/lib/services/messenger-ai/messenger-context-builder';
import { isMetaSystemNotice } from '../src/lib/meta-system-notice';
import { isMetaSystemOrNoise } from '../src/lib/services/chatbot/meta-thread-state';
import { assertBulkLlmAllowed, getColabLlmConfig } from '../src/lib/ai/colab-llm';
import type { MessengerAiActionType } from '../src/types';
import {
  gradeReplayCase, renderReplayMarkdown,
  type ReplayBucket, type ReplayCase, type ReplayGroundTruthItem, type ReplayOutcome,
} from './copilot-replay-grader';
import { appendOutcome, loadCheckpoint, saveCasesSnapshot } from './copilot-replay-checkpoint';

for (const line of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
}

const arg = (name: string, fallback: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;

const DAYS = Number(arg('days', '60'));
const PER = Number(arg('per', '60'));
const CONTROLS = Number(arg('controls', '60'));
const ONLY = arg('only', '');
const SKIP = new Set(arg('skip', '').split(',').map((s) => s.trim()).filter(Boolean));
const RESUME = process.argv.includes('--resume');
const wantBucket = (b: ReplayBucket) => (!ONLY || ONLY === b) && !SKIP.has(b);
const CONCURRENCY = Math.max(1, Math.min(6, Number(arg('concurrency', '4'))));
const OUT_BASE = arg('out', `scripts/reports/${new Date().toISOString().slice(0, 10)}-copilot-replay-60d`);

const keepAliveAgent = new https.Agent({ keepAlive: true, maxSockets: 6 });
const staticGetCache = new Map<string, { status: number; headers: Record<string, string>; body: string }>();

function httpsFetchOnce(urlStr: string, init?: RequestInit): Promise<{ status: number; headers: Record<string, string>; body: string }> {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const hdrs: Record<string, string> = {};
    if (init?.headers) {
      if (init.headers instanceof Headers) init.headers.forEach((v, k) => { hdrs[k] = v; });
      else if (Array.isArray(init.headers)) init.headers.forEach(([k, v]) => { hdrs[k] = v; });
      else Object.assign(hdrs, init.headers as Record<string, string>);
    }
    const req = https.request(
      { hostname: u.hostname, port: u.port || 443, path: u.pathname + u.search, method: init?.method || 'GET', headers: hdrs, agent: keepAliveAgent, timeout: 10000 },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        res.on('end', () => {
          const outHeaders: Record<string, string> = {};
          for (const [k, v] of Object.entries(res.headers)) {
            if (typeof v === 'string') outHeaders[k] = v;
            else if (Array.isArray(v)) outHeaders[k] = v.join(', ');
          }
          resolve({ status: res.statusCode || 200, headers: outHeaders, body: Buffer.concat(chunks).toString('utf8') });
        });
      }
    );
    req.on('timeout', () => { req.destroy(new Error('https request timeout')); });
    req.on('error', reject);
    if (init?.body) req.write(typeof init.body === 'string' ? init.body : String(init.body));
    req.end();
  });
}

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
  global: {
    fetch: async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/auth/v1/admin/users')) {
        return new Response(JSON.stringify({ users: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      const method = (init?.method || 'GET').toUpperCase();
      const cacheable = method === 'GET' && (url.includes('/rest/v1/messenger_product_aliases') || url.includes('/rest/v1/messenger_ai_feedback_lessons'));
      if (cacheable && staticGetCache.has(url)) {
        const c = staticGetCache.get(url)!;
        return new Response(c.body, { status: c.status, headers: c.headers });
      }
      let lastErr: unknown;
      for (let i = 0; i < 3; i++) {
        try {
          const res = await httpsFetchOnce(url, init);
          if (cacheable && res.status >= 200 && res.status < 300) staticGetCache.set(url, res);
          return new Response(res.body, { status: res.status, headers: res.headers });
        } catch (e) { lastErr = e; await sleep(300 * (i + 1)); }
      }
      throw lastErr;
    },
  },
});

function buildTimeSlices(sinceIso: string, numSlices = 5): Array<{ startIso: string; endIso: string }> {
  const startMs = new Date(sinceIso).getTime();
  const endMs = Date.now();
  const step = Math.max(1, Math.floor((endMs - startMs) / numSlices));
  const slices: Array<{ startIso: string; endIso: string }> = [];
  for (let i = 0; i < numSlices; i++) {
    const s = startMs + i * step;
    const e = i === numSlices - 1 ? endMs : startMs + (i + 1) * step;
    slices.push({ startIso: new Date(s).toISOString(), endIso: new Date(e).toISOString() });
  }
  return slices.reverse();
}

const PURE_GREETING_RE = /^(?:hi+|hello+|hey+|good\s*(?:morning|afternoon|evening)|maayong\s*(?:buntag|hapon|gabii)|magandang\s*(?:umaga|hapon|gabi))(?:\s+(?:po|mam|ma'?am|sir|madam))?[.!\s]*$/i;
const COMPLAINT_HINT_RE = /\b(basag|sira|kulang|hawakan|wrong item|maling item|natanggap.*kulang|defective)\b/i;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const BUCKET_KEYWORDS: Partial<Record<ReplayBucket, RegExp>> = {
  payment_proof: /bayad|paid|sent|gcash|hulog|payment|resibo|receipt|transfer|bdo|bpi|maya/i,
  order_cancel: /cancel|kansel|wag na|huwag na|di na tuloy|hindi na tuloy/i,
  order_hold_or_reschedule: /hold|isabay|sabay|wait|hintay|next week|sahod|payday|petsa|date|resched|lipat/i,
  bus_shipping_request: /bus|terminal|victory|partas|genesis|dltb|jam|jac|ceres|five star|solid north|baliwag|cargo/i,
};

async function isUrlAlive(url: string | null | undefined): Promise<boolean> {
  if (!url || !/^https?:\/\//i.test(url)) return false;
  if (url.includes('supabase.co/storage')) return true;
  try { return (await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(1500) })).ok; }
  catch { return false; }
}

async function buildBurstBeforeEvent(
  supabase: SupabaseClient,
  psid: string,
  eventAt: string,
  bucket: ReplayBucket,
  fallbackProofUrl?: string | null
): Promise<{ burst: ReadyMessageBurst; asOfIso: string } | null> {
  const lookbackHours = bucket === 'payment_proof' ? 168 : 48;
  const winStart = new Date(new Date(eventAt).getTime() - lookbackHours * 3_600_000).toISOString();
  const { data: logs, error } = await supabase
    .from('conversation_logs')
    .select('id, sender_type, message_text, metadata, created_at')
    .eq('customer_psid', psid)
    .gte('created_at', winStart)
    .lte('created_at', eventAt)
    .order('created_at', { ascending: true })
    .limit(60);
  if (error) return null;

  const custMsgs = (logs ?? [])
    .map((l) => {
      const meta = (l.metadata && typeof l.metadata === 'object' ? l.metadata : null) as Record<string, unknown> | null;
      return {
        id: String(l.id),
        sender_type: l.sender_type,
        text: String(l.message_text || '').trim(),
        createdAt: String(l.created_at),
        imageUrl: typeof meta?.image_url === 'string' ? meta.image_url : null,
      };
    })
    .filter((l) => {
      if (l.sender_type !== 'customer') return false;
      if (isMetaSystemNotice(l.text) || isMetaSystemOrNoise(l.text)) return false;
      if (l.imageUrl) return true;
      const t = l.text.trim();
      return Boolean(t) && !PURE_GREETING_RE.test(t) && !/^(ok|okay|po|ty|thank you|thanks|salamat|noted|oo|yes|amen)$/i.test(t);
    });
  if (custMsgs.length === 0) return null;

  // Group into 20-minute clusters
  const clusters: Array<typeof custMsgs> = [];
  for (const m of custMsgs) {
    const prev = clusters[clusters.length - 1];
    if (!prev || new Date(m.createdAt).getTime() - new Date(prev[prev.length - 1].createdAt).getTime() > 20 * 60_000) {
      clusters.push([m]);
    } else {
      prev.push(m);
    }
  }

  let chosen = clusters[clusters.length - 1];
  const kw = BUCKET_KEYWORDS[bucket];
  if (kw) {
    const matched = [...clusters].reverse().find((cl) =>
      cl.some((m) => (bucket === 'payment_proof' && Boolean(m.imageUrl)) || kw.test(m.text))
    );
    if (!matched && bucket === 'payment_proof' && !fallbackProofUrl) return null;
    if (matched) chosen = matched;
  }

  const slice = chosen.slice(-8);
  let attachmentUrl = [...slice].reverse().find((m) => Boolean(m.imageUrl))?.imageUrl ?? null;
  if (bucket === 'payment_proof') {
    if (fallbackProofUrl && fallbackProofUrl.includes('supabase.co/storage')) {
      attachmentUrl = fallbackProofUrl;
    } else {
      if (attachmentUrl && !(await isUrlAlive(attachmentUrl))) attachmentUrl = null;
      if (!attachmentUrl && fallbackProofUrl && (await isUrlAlive(fallbackProofUrl))) attachmentUrl = fallbackProofUrl;
    }
    const hasTextSignal = slice.some((m) => kw!.test(m.text) && /\d/.test(m.text));
    if (!attachmentUrl && !hasTextSignal) return null;
  }

  const chatExcerpt = slice
    .map((m) => `${m.text}${m.imageUrl && !m.text.includes('photo') ? ' [photo]' : ''}`.trim())
    .filter(Boolean)
    .join('\n') || (attachmentUrl ? '[Customer sent a photo]' : '');
  if (!chatExcerpt) return null;

  return {
    asOfIso: slice[slice.length - 1].createdAt,
    burst: {
      psid,
      logIds: slice.map((m) => m.id),
      messages: slice.map((m) => ({ id: m.id, text: m.text, createdAt: m.createdAt, imageUrl: m.imageUrl })),
      chatExcerpt,
      attachmentUrl,
    },
  };
}

async function samplePositiveCases(sinceIso: string): Promise<ReplayCase[]> {
  const cases: ReplayCase[] = [];
  const seenKey = new Set<string>();
  const countBucket = (b: ReplayBucket) => cases.filter((c) => c.bucket === b).length;

  const tryAdd = async (
    bucket: ReplayBucket, psid: string | null | undefined, customerId: string | null, customerName: string | null,
    eventAt: string, gt: ReplayCase['groundTruth'], dedupeId: string, fallbackProofUrl?: string | null
  ) => {
    if (!psid || seenKey.has(`${bucket}:${dedupeId}`)) return;
    const built = await buildBurstBeforeEvent(sb, psid, eventAt, bucket, fallbackProofUrl);
    if (!built) return;
    seenKey.add(`${bucket}:${dedupeId}`);
    cases.push({ id: `${bucket}:${dedupeId.slice(0, 8)}`, bucket, psid, customerId, customerName, burst: built.burst, asOfIso: built.asOfIso, groundTruth: gt });
  };

  // 1. payment_proof (dedupe by payment.id, name-fallback PSID, and saved proof_url fallback)
  if (wantBucket('payment_proof')) {
    const { data: pays } = await sb
      .from('payments')
      .select('id, order_id, amount, payment_method, reference_number, proof_url, created_at, orders(id, customer_id, customers(id, full_name, psid))')
      .in('payment_method', ['GCash', 'Bank Transfer'])
      .gte('created_at', sinceIso)
      .order('created_at', { ascending: false })
      .limit(1000);

    const psidCache = new Map<string, string | null>();
    const resolvePsid = async (cust: { full_name?: string | null; psid?: string | null } | null): Promise<string | null> => {
      if (cust?.psid) return String(cust.psid);
      const name = String(cust?.full_name || '').trim();
      if (!name) return null;
      if (psidCache.has(name)) return psidCache.get(name) ?? null;
      const words = name.split(/\s+/).filter((w) => w.length >= 3);
      let found: string | null = null;
      if (words.length >= 2) {
        const { data: m } = await sb
          .from('customers')
          .select('psid')
          .ilike('full_name', `%${words[0]}%${words[words.length - 1]}%`)
          .not('psid', 'is', null)
          .limit(1);
        found = m?.[0]?.psid ? String(m[0].psid) : null;
      }
      psidCache.set(name, found);
      return found;
    };

    const sortedPays = [...(pays ?? [])].sort((a, b) => {
      const oa = Array.isArray(a.orders) ? a.orders[0] : a.orders;
      const ca = oa ? (Array.isArray(oa.customers) ? oa.customers[0] : oa.customers) : null;
      const ob = Array.isArray(b.orders) ? b.orders[0] : b.orders;
      const cb = ob ? (Array.isArray(ob.customers) ? ob.customers[0] : ob.customers) : null;
      return (cb?.psid ? 1 : 0) - (ca?.psid ? 1 : 0);
    });
    const proofFallbacks: Array<{ p: NonNullable<typeof pays>[number]; c: { id?: string; full_name?: string; psid?: string } | null; psid: string | null }> = [];
    for (let i = 0; i < sortedPays.length; i++) {
      const p = sortedPays[i];
      if (countBucket('payment_proof') >= PER) break;
      if ((i + 1) % 50 === 0) console.log(`  sampling payment_proof ${i + 1}/${sortedPays.length} (found ${countBucket('payment_proof')})...`);
      const o = Array.isArray(p.orders) ? p.orders[0] : p.orders;
      const c = o ? (Array.isArray(o.customers) ? o.customers[0] : o.customers) : null;
      const psid = await resolvePsid(c);
      const gt: ReplayCase['groundTruth'] = {
        eventAt: String(p.created_at),
        orderId: String(p.order_id),
        amount: Number(p.amount || 0),
        referenceNumber: p.reference_number ? String(p.reference_number) : null,
        paymentMethod: String(p.payment_method),
        summary: `₱${Number(p.amount).toLocaleString()} (${p.payment_method}) on #${String(p.order_id).slice(0, 7).toUpperCase()}`,
      };
      const beforeCount = cases.length;
      await tryAdd('payment_proof', psid, c?.id ?? null, c?.full_name ?? null, String(p.created_at), gt, String(p.id), p.proof_url ? String(p.proof_url) : null);
      if (cases.length === beforeCount && /^https?:\/\//i.test(String(p.proof_url || ''))) {
        proofFallbacks.push({ p, c, psid });
      }
    }

    for (const fb of proofFallbacks) {
      if (countBucket('payment_proof') >= PER) break;
      const payId = String(fb.p.id);
      if (seenKey.has(`payment_proof:${payId}`)) continue;
      const url = String(fb.p.proof_url);
      if (!(await isUrlAlive(url))) continue;
      seenKey.add(`payment_proof:${payId}`);
      const synPsid = fb.psid || `receipt-only-${payId}`;
      cases.push({
        id: `payment_proof:${payId.slice(0, 8)}`, bucket: 'payment_proof', psid: synPsid,
        customerId: fb.c?.id ? String(fb.c.id) : null, customerName: fb.c?.full_name ? String(fb.c.full_name) : null,
        asOfIso: String(fb.p.created_at),
        burst: { psid: synPsid, logIds: [], messages: [{ id: payId, text: '[Customer sent a photo]', createdAt: String(fb.p.created_at), imageUrl: url }], chatExcerpt: '[Customer sent a photo]', attachmentUrl: url },
        groundTruth: {
          eventAt: String(fb.p.created_at), orderId: String(fb.p.order_id), amount: Number(fb.p.amount || 0),
          referenceNumber: fb.p.reference_number ? String(fb.p.reference_number) : null, paymentMethod: String(fb.p.payment_method),
          summary: `₱${Number(fb.p.amount).toLocaleString()} (${fb.p.payment_method}) on #${String(fb.p.order_id).slice(0, 7).toUpperCase()} [proof_url]`,
        },
      });
    }
  }

  if (ONLY && !['new_order', 'order_edit_items', 'order_hold_or_reschedule', 'order_cancel', 'bus_shipping_request'].includes(ONLY)) {
    return cases;
  }

  // 2. new_order (stratified across 5 chronological slices)
  const slices = buildTimeSlices(sinceIso, 5);
  const perSlice = Math.max(1, Math.ceil(PER / slices.length));

  if (wantBucket('new_order')) {
    for (let sIdx = 0; sIdx < slices.length && countBucket('new_order') < PER; sIdx++) {
      const sl = slices[sIdx];
      const sliceTarget = Math.min(PER, (sIdx + 1) * perSlice);
      const { data: newOrds } = await sb
        .from('orders')
        .select('id, customer_id, created_at, customers(id, full_name, psid), order_items(product_id, product_name, quantity)')
        .neq('status', 'Cancelled')
        .gte('created_at', sl.startIso)
        .lte('created_at', sl.endIso)
        .order('created_at', { ascending: false })
        .limit(150);
      for (const o of newOrds ?? []) {
        if (countBucket('new_order') >= sliceTarget) break;
        const c = Array.isArray(o.customers) ? o.customers[0] : o.customers;
        const items: ReplayGroundTruthItem[] = ((o.order_items ?? []) as Array<Record<string, unknown>>)
          .filter((i) => Boolean(i.product_id))
          .map((i) => ({ productId: String(i.product_id), productName: String(i.product_name), quantity: Number(i.quantity || 1) }));
        if (items.length === 0) continue;
        await tryAdd('new_order', c?.psid, c?.id ?? null, c?.full_name ?? null, String(o.created_at), {
          eventAt: String(o.created_at),
          orderId: String(o.id),
          items,
          summary: `New order #${String(o.id).slice(0, 7).toUpperCase()}: ${items.map((i) => `${i.quantity}x ${i.productName}`).join(', ')}`,
        }, String(o.id));
      }
    }
  }

  // 3-6. order_logs buckets (stratified across 5 chronological slices)
  const logBuckets: Array<{ status: string; bucket: ReplayBucket }> = [
    { status: 'Order Edited', bucket: 'order_edit_items' },
    { status: 'Marked Not Ready to Ship', bucket: 'order_hold_or_reschedule' },
    { status: 'Cancelled', bucket: 'order_cancel' },
    { status: 'Marked for bus shipping', bucket: 'bus_shipping_request' },
  ].filter((lb) => wantBucket(lb.bucket));

  for (const lb of logBuckets) {
    for (let sIdx = 0; sIdx < slices.length && countBucket(lb.bucket) < PER; sIdx++) {
      const sl = slices[sIdx];
      const sliceTarget = Math.min(PER, (sIdx + 1) * perSlice);
      const { data: logs } = await sb
        .from('order_logs')
        .select('order_id, created_at')
        .eq('status', lb.status)
        .gte('created_at', sl.startIso)
        .lte('created_at', sl.endIso)
        .order('created_at', { ascending: false })
        .limit(150);

      const ordIds = [...new Set((logs ?? []).map((l) => String(l.order_id)))];
      if (ordIds.length === 0) continue;
      const ordMap = new Map<string, { customer_id: string | null; items: ReplayGroundTruthItem[] }>();
      for (let i = 0; i < ordIds.length; i += 200) {
        const { data: ords } = await sb
          .from('orders')
          .select('id, customer_id, order_items(product_id, product_name, quantity)')
          .in('id', ordIds.slice(i, i + 200));
        for (const o of ords ?? []) {
          const items: ReplayGroundTruthItem[] = ((o.order_items ?? []) as Array<Record<string, unknown>>)
            .filter((it) => Boolean(it.product_id))
            .map((it) => ({ productId: String(it.product_id), productName: String(it.product_name), quantity: Number(it.quantity || 1) }));
          ordMap.set(String(o.id), { customer_id: o.customer_id ? String(o.customer_id) : null, items });
        }
      }

      const custIds = [...new Set([...ordMap.values()].map((v) => v.customer_id).filter((id): id is string => Boolean(id)))];
      const custMap = new Map<string, { full_name: string | null; psid: string }>();
      for (let i = 0; i < custIds.length; i += 200) {
        const { data: cs } = await sb.from('customers').select('id, full_name, psid').in('id', custIds.slice(i, i + 200)).not('psid', 'is', null);
        for (const c of cs ?? []) custMap.set(String(c.id), { full_name: c.full_name ? String(c.full_name) : null, psid: String(c.psid) });
      }

      for (const l of logs ?? []) {
        if (countBucket(lb.bucket) >= sliceTarget) break;
        const ord = ordMap.get(String(l.order_id));
        const cust = ord?.customer_id ? custMap.get(ord.customer_id) : undefined;
        if (!cust) continue;

        let holdCheckOn: string | null = null;
        if (lb.bucket === 'order_hold_or_reschedule') {
          const { data: hold } = await sb.from('order_ship_holds').select('check_on').eq('order_id', l.order_id).order('created_at', { ascending: false }).limit(1).maybeSingle();
          holdCheckOn = hold?.check_on ? String(hold.check_on) : null;
        }

        await tryAdd(lb.bucket, cust.psid, ord?.customer_id ?? null, cust.full_name, String(l.created_at), {
          eventAt: String(l.created_at), orderId: String(l.order_id), items: lb.bucket === 'order_edit_items' ? ord?.items : undefined,
          holdCheckOn, summary: `${lb.status} on #${String(l.order_id).slice(0, 7).toUpperCase()}${holdCheckOn ? ` (check_on ${holdCheckOn})` : ''}`,
        }, String(l.order_id));
      }
    }
  }

  return cases;
}

async function sampleNegativeControls(sinceIso: string): Promise<ReplayCase[]> {
  const slices = buildTimeSlices(sinceIso, 5);
  const perSlice = Math.max(1, Math.ceil(CONTROLS / slices.length));
  const controls: ReplayCase[] = [];
  const seenPsid = new Set<string>();

  for (let sIdx = 0; sIdx < slices.length && controls.length < CONTROLS; sIdx++) {
    const sl = slices[sIdx];
    const sliceTarget = Math.min(CONTROLS, (sIdx + 1) * perSlice);
    const { data: rows } = await sb
      .from('conversation_logs')
      .select('id, customer_psid, message_text, created_at')
      .eq('sender_type', 'customer')
      .gte('created_at', sl.startIso)
      .lte('created_at', sl.endIso)
      .order('created_at', { ascending: false })
      .limit(150);

    for (const r of rows ?? []) {
      if (controls.length >= sliceTarget) break;
      const psid = String(r.customer_psid || '');
      const txt = String(r.message_text || '').trim();
      if (!psid || seenPsid.has(psid) || txt.length < 10 || isMetaSystemNotice(txt) || isMetaSystemOrNoise(txt) || PURE_GREETING_RE.test(txt) || COMPLAINT_HINT_RE.test(txt)) continue;

      const { data: cust } = await sb.from('customers').select('id, full_name').eq('psid', psid).maybeSingle();
      if (!cust?.id) continue;

      const winEnd = new Date(new Date(String(r.created_at)).getTime() + 48 * 3_600_000).toISOString();
      const { data: custOrds } = await sb.from('orders').select('id, created_at').eq('customer_id', cust.id);
      if ((custOrds ?? []).some((o) => o.created_at >= r.created_at && o.created_at <= winEnd)) continue;

      const ordIds = (custOrds ?? []).map((o) => String(o.id));
      if (ordIds.length > 0) {
        const [{ data: pays }, { data: ologs }] = await Promise.all([
          sb.from('payments').select('id').in('order_id', ordIds).gte('created_at', r.created_at).lte('created_at', winEnd).limit(1),
          sb.from('order_logs').select('id').in('order_id', ordIds).gte('created_at', r.created_at).lte('created_at', winEnd).limit(1),
        ]);
        if ((pays && pays.length > 0) || (ologs && ologs.length > 0)) continue;
      }

      const built = await buildBurstBeforeEvent(sb, psid, String(r.created_at), 'no_action');
      if (!built) continue;
      seenPsid.add(psid);
      controls.push({
        id: `no_action:${psid.slice(-6)}`, bucket: 'no_action', psid, customerId: String(cust.id), customerName: String(cust.full_name || 'Customer'),
        burst: built.burst, asOfIso: built.asOfIso, groundTruth: { eventAt: String(r.created_at), summary: 'Inquiry only (no order/payment change within 48h)' },
      });
    }
  }
  return controls;
}

(async () => {
  const sinceIso = new Date(Date.now() - DAYS * 86_400_000).toISOString();
  const ckpt = RESUME ? loadCheckpoint(OUT_BASE) : { savedCases: null, outcomes: [], doneIds: new Set<string>() };
  let allCases: ReplayCase[];
  let catalog: Awaited<ReturnType<typeof loadSharedCatalogSnapshot>>;
  if (ckpt.savedCases) {
    allCases = ckpt.savedCases;
    catalog = await loadSharedCatalogSnapshot(sb);
    console.log(`Resuming from checkpoint: ${ckpt.doneIds.size}/${allCases.length} already done.`);
  } else {
    console.log(`Sampling cases from last ${DAYS} days (per=${PER}, controls=${CONTROLS})...`);
    const [posCases, negCases, cat] = await Promise.all([samplePositiveCases(sinceIso), CONTROLS > 0 ? sampleNegativeControls(sinceIso) : Promise.resolve([]), loadSharedCatalogSnapshot(sb)]);
    allCases = [...posCases, ...negCases];
    catalog = cat;
    saveCasesSnapshot(OUT_BASE, allCases);
    if (fs.existsSync(`${OUT_BASE}.jsonl`)) fs.unlinkSync(`${OUT_BASE}.jsonl`);
  }
  const { data: ruleRows, error: ruleErr } = await sb.from('messenger_ai_action_rules').select('action_type, enabled').eq('enabled', true);
  if (ruleErr || !ruleRows?.length) throw new Error(`Failed to load enabled rules: ${ruleErr?.message || 'empty'}`);

  const enabledTypes = ruleRows.map((r) => String(r.action_type) as MessengerAiActionType);
  const pending = allCases.filter((c) => !ckpt.doneIds.has(c.id));
  assertBulkLlmAllowed({ scriptName: 'copilot-replay-test.ts', callCount: pending.length });
  const colab = getColabLlmConfig();
  console.log(`Running ${pending.length} pending cases (${ckpt.doneIds.size} cached, ${enabledTypes.length} rules) on ${colab ? `Colab (${colab.model})` : 'Gemini'} (concurrency=${CONCURRENCY})...`);

  const outcomes: ReplayOutcome[] = [...ckpt.outcomes];
  let idx = 0, errors = 0;
  const withTimeout = <T>(p: Promise<T>, ms = colab ? 200_000 : 90_000): Promise<T> => Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`Timeout after ${ms}ms`)), ms))]);

  const model = colab ? `colab:${colab.model}` : (process.env.GEMINI_MODEL || 'gemini-2.5-flash');
  const writeCheckpointReport = () => {
    const md = renderReplayMarkdown(outcomes, { days: DAYS, model, generatedAt: new Date().toISOString(), errors });
    fs.mkdirSync(path.dirname(OUT_BASE), { recursive: true });
    fs.writeFileSync(`${OUT_BASE}.md`, md, 'utf8');
    fs.writeFileSync(`${OUT_BASE}.json`, JSON.stringify({ meta: { days: DAYS, model, errors }, outcomes }, null, 2), 'utf8');
    return md;
  };

  async function worker() {
    while (idx < pending.length) {
      const myIdx = idx++;
      const c = pending[myIdx];
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await withTimeout((async () => analyzeMessengerBurst(await buildBurstContext(sb, c.burst, catalog, c.asOfIso, { skipVisualSearch: Boolean(colab) }), enabledTypes))());
          const out = gradeReplayCase(c, res);
          outcomes.push(out);
          appendOutcome(OUT_BASE, out);
          if (outcomes.length % 15 === 0) writeCheckpointReport();
          break;
        } catch (err) {
          const msg = err instanceof Error ? err.message : JSON.stringify(err);
          if (/402|credit/i.test(msg)) { errors++; console.warn(`Case ${c.id} stopped:`, msg.slice(0, 140)); return; }
          if (attempt === 0 && /fetch|timeout|ECONNRESET/i.test(msg)) { await sleep(1500); continue; }
          errors++; console.warn(`Case ${c.id} skipped:`, msg.slice(0, 140)); await sleep(1000);
        }
      }
      if ((myIdx + 1) % 10 === 0 || myIdx + 1 === pending.length) console.log(`Progress: ${myIdx + 1}/${pending.length} (total outcomes=${outcomes.length}, errors=${errors})`);
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

  const md = writeCheckpointReport();

  console.log(`\nSaved:\n  ${OUT_BASE}.md\n  ${OUT_BASE}.json\n`);
  console.log(md.split('## Detailed Failures')[0]);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
