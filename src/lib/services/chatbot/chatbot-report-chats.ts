import type { SupabaseClient } from '@supabase/supabase-js';
import { sanitizeSearchToken } from '@/lib/chatbot/chatbot-report-rules';
import type {
  ChatbotReportMessageSnap,
  RecentBotChatCandidate,
} from '@/types/chatbot-reports.types';

const DAY_MS = 86_400_000;
const MAX_CANDIDATES = 20;

/** What the customer actually saw from the bot, from `chatbot_replies.status`. */
export function botStatusOf(status: unknown): RecentBotChatCandidate['botStatus'] {
  switch (String(status || '')) {
    case 'auto_sent':
    case 'sent_manual':
    case 'copied':
      return 'sent';
    case 'escalated':
      return 'handoff';
    case 'draft':
    case 'dismissed':
      return 'draft';
    default:
      return null;
  }
}

function preview(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > 90 ? `${flat.slice(0, 87)}...` : flat;
}

/**
 * Chats the reporter is most likely complaining about: recent bot-touched chats (deduped by
 * PSID), their own customers first. A search also finds Meta-AI-only chats by the customer's
 * name (linked customer records and unlinked chat names).
 */
export async function listRecentBotChats(
  supabase: SupabaseClient,
  opts: { q?: string | null; callerId?: string | null } = {}
): Promise<RecentBotChatCandidate[]> {
  const { data: replyRows, error: repErr } = await supabase
    .from('chatbot_replies')
    .select('id, psid, customer_id, customer_name, draft_reply, edited_reply, topic, status, created_at')
    .gte('created_at', new Date(Date.now() - 7 * DAY_MS).toISOString())
    .order('created_at', { ascending: false })
    .limit(250);
  if (repErr) throw repErr;

  const byPsid = new Map<string, RecentBotChatCandidate>();
  for (const r of (replyRows || []) as Array<Record<string, unknown>>) {
    const psid = String(r.psid || '');
    if (!psid || byPsid.has(psid)) continue;
    byPsid.set(psid, {
      psid,
      customerId: r.customer_id ? String(r.customer_id) : null,
      customerName: String(r.customer_name || `Chat ${psid.slice(-4)}`),
      lastBotReplyId: String(r.id),
      lastBotReplyPreview: preview(String(r.edited_reply || r.draft_reply || '')),
      lastActivityAt: String(r.created_at),
      topic: r.topic ? String(r.topic) : null,
      source: 'chatbot',
      botStatus: botStatusOf(r.status),
      mine: false,
    });
  }

  const q = sanitizeSearchToken(opts.q || '');
  let list: RecentBotChatCandidate[];
  if (q.length < 2) {
    list = Array.from(byPsid.values());
  } else {
    const qLower = q.toLowerCase();
    list = Array.from(byPsid.values()).filter(
      (c) =>
        c.customerName.toLowerCase().includes(qLower) ||
        c.lastBotReplyPreview.toLowerCase().includes(qLower) ||
        c.psid.includes(q)
    );
    await addNameMatches(supabase, q, list);
  }

  await markMine(supabase, list, opts.callerId ?? null);
  return list
    .sort((a, b) => Number(b.mine) - Number(a.mine) || b.lastActivityAt.localeCompare(a.lastActivityAt))
    .slice(0, MAX_CANDIDATES);
}

/** Adds Messenger chats (no bot reply needed) whose customer name matches the search. */
async function addNameMatches(
  supabase: SupabaseClient,
  q: string,
  list: RecentBotChatCandidate[]
): Promise<void> {
  const seen = new Set(list.map((m) => m.psid));
  const push = (psid: string, name: string, at: string, customerId: string | null) => {
    if (!psid || seen.has(psid)) return;
    seen.add(psid);
    list.push({
      psid,
      customerId,
      customerName: name || `Chat ${psid.slice(-4)}`,
      lastBotReplyId: null,
      lastBotReplyPreview: 'Messenger chat (Meta AI or no recent bot reply)',
      lastActivityAt: at,
      topic: null,
      source: 'messenger',
      botStatus: null,
      mine: false,
    });
  };

  const [custRes, logRes] = await Promise.all([
    supabase
      .from('customers')
      .select('id, full_name, psid, created_at')
      .not('psid', 'is', null)
      .ilike('full_name', `%${q}%`)
      .order('created_at', { ascending: false })
      .limit(12),
    // Chats that aren't linked to a customer record yet (most Meta AI chats).
    supabase
      .from('conversation_logs')
      .select('customer_psid, customer_name, created_at')
      .gte('created_at', new Date(Date.now() - 14 * DAY_MS).toISOString())
      .eq('sender_type', 'customer')
      .ilike('customer_name', `%${q}%`)
      .order('created_at', { ascending: false })
      .limit(80),
  ]);

  for (const c of (logRes.data || []) as Array<Record<string, unknown>>) {
    push(String(c.customer_psid || ''), String(c.customer_name || ''), String(c.created_at), null);
  }
  for (const c of (custRes.data || []) as Array<Record<string, unknown>>) {
    push(String(c.psid || ''), String(c.full_name || ''), String(c.created_at || new Date().toISOString()), String(c.id));
  }
}

/** Flags chats whose customer is assigned to the reporter, so they are listed first. */
async function markMine(
  supabase: SupabaseClient,
  list: RecentBotChatCandidate[],
  callerId: string | null
): Promise<void> {
  if (!callerId || list.length === 0) return;
  const { data } = await supabase
    .from('customers')
    .select('id, psid, assigned_agent_id')
    .in('psid', list.map((c) => c.psid));
  const byPsid = new Map(
    ((data || []) as Array<{ id: string; psid: string; assigned_agent_id: string | null }>).map((c) => [c.psid, c])
  );
  for (const c of list) {
    const cust = byPsid.get(c.psid);
    if (!cust) continue;
    c.mine = cust.assigned_agent_id === callerId;
    if (!c.customerId) c.customerId = cust.id;
  }
}

/**
 * The last 8 messages of the chat. With an anchor (the reported bot reply), the messages up to
 * 5 minutes after it, so a report filed hours later still shows what the bot was answering.
 */
export async function buildChatSnapshot(
  supabase: SupabaseClient,
  psid: string,
  anchorIso: string | null
): Promise<ChatbotReportMessageSnap[]> {
  let query = supabase
    .from('conversation_logs')
    .select('sender_type, message_text, created_at, metadata')
    .eq('customer_psid', psid)
    .order('created_at', { ascending: false })
    .limit(8);
  if (anchorIso) {
    const anchorMs = Date.parse(anchorIso);
    if (Number.isFinite(anchorMs)) query = query.lte('created_at', new Date(anchorMs + 5 * 60_000).toISOString());
  }
  const { data } = await query;
  return ((data || []) as Array<Record<string, unknown>>)
    .reverse()
    .map((m) => {
      const meta = (m.metadata as Record<string, unknown> | null) || null;
      return {
        senderType: String(m.sender_type || 'customer'),
        text: String(m.message_text || '').slice(0, 800),
        createdAt: String(m.created_at),
        sentByBot: meta?.sent_by_bot === true,
      };
    });
}
