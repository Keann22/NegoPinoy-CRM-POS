import type { SupabaseClient } from '@supabase/supabase-js';
import {
  classifyMetaThread,
  isMetaSystemOrNoise,
  type ThreadLogRow,
} from '@/lib/services/chatbot/meta-thread-state';
import type {
  BuyerNeedsMemory,
  ChatbotTopic,
  CopilotHandoffInstruction,
  MatchedProductContext,
  OrderIntakeDraft,
  RecommendedPick,
} from '@/types';

export interface CopilotThreadLine {
  speaker: 'customer' | 'sales' | 'meta_ai' | 'bot';
  text: string;
  createdAt: string;
  hasImage: boolean;
}

export interface ChatbotSessionHint {
  metaThreadState: string | null;
  transferReason: string | null;
  buyerNeeds: BuyerNeedsMemory | null;
  orderDraft: OrderIntakeDraft | null;
  recentTopic: ChatbotTopic | null;
  recentReasoning: string | null;
  matchedProducts: MatchedProductContext[];
  recommendedPicks: RecommendedPick[];
  handoff?: CopilotHandoffInstruction | null;
}

export interface CopilotThreadContext {
  lines: CopilotThreadLine[];
  earlierFormatted: string;
  lastStaffQuestion: string | null;
  cleanTextForSearch: string;
}

export const CONFIRMATION_ONLY_RE =
  /^(?:(?:opo|yes+|oo|ok+|okay|oke|sige|cge)(?:\s+(?:po|mam|ma'?am|sir|madam))?)[.!?\s👍🙏❤️]*$/i;

export const ACTION_PROMPT_RE =
  /\?|\b(confirm|proceed|tuloy|cancel|kulay|color|size|bus|victory|partas|hold|sabay|address|details|order|total|cod|lay-?away|installment|gcash|ipay|ship|ipadala|paki-?check|tama po|ilang|alin)\b/i;

/**
 * Words that point to a CRM action (payment, cancel, hold, edit, bus, damage). When a chat has them,
 * the Sales Chatbot's "just a question" verdict must not stop Copilot from reading it.
 */
export const COPILOT_ACTION_HINT_RE =
  /\b(g-?cash|bayad|binayad|nagbayad|paid|payment|nag-?send|na-?send|sinend|transfer(?:red)?|ref(?:erence)?\s*(?:no|#|number)?|resibo|receipt|cancel|i-?cancel|hold|i-?hold|ipahold|resched(?:ule)?|wag\s+muna|huwag\s+muna|isabay|sabay|pahabol|kuha(?:\s+pa)?\s+ako|pa-?add|paki-?add|dagdag|add|palit|papalitan|bawas|swap|resend|mine|basag|sira|damaged?|defective|bus|victory|partas|five\s*star|sa\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|lunes|martes|miyerkules|huwebes|biyernes|sabado|linggo))\b/i;

function formatPhtStamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-US', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

function formatTimeGap(prevIso: string, currIso: string): string | null {
  const diffMs = new Date(currIso).getTime() - new Date(prevIso).getTime();
  if (!Number.isFinite(diffMs) || diffMs < 6 * 3600_000) return null;
  const hours = Math.round(diffMs / 3600_000);
  if (hours < 24) return `--- ${hours} hours later ---`;
  const days = Math.round(hours / 24);
  return `--- ${days} day${days === 1 ? '' : 's'} later ---`;
}

/**
 * For bursts that are just short confirmations ("Opo", "Yes po", "Ok po"),
 * keep them ONLY when the immediately preceding page/sales message asked a confirmation or choice question.
 */
export async function shouldKeepConfirmationBurst(
  supabase: SupabaseClient,
  psids: string[]
): Promise<Set<string>> {
  const keep = new Set<string>();
  if (psids.length === 0) return keep;

  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const { data, error } = await supabase
    .from('conversation_logs')
    .select('customer_psid, message_text, created_at')
    .in('customer_psid', psids)
    .neq('sender_type', 'customer')
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(psids.length * 6);

  if (error || !data) return keep;

  const latestAgentByPsid = new Map<string, string>();
  for (const row of data) {
    const psid = String(row.customer_psid || '').trim();
    if (!psid || latestAgentByPsid.has(psid)) continue;
    const text = String(row.message_text || '').trim();
    if (!text || isMetaSystemOrNoise(text)) continue;
    latestAgentByPsid.set(psid, text);
  }

  for (const [psid, text] of latestAgentByPsid.entries()) {
    if (ACTION_PROMPT_RE.test(text)) keep.add(psid);
  }
  return keep;
}

/**
 * Converts raw `conversation_logs` (newest-first or chronological) into a clean,
 * speaker-labeled, timestamped Copilot thread split before `burstFirstAt`.
 */
export function buildCopilotThreadContext(
  rawRows: ThreadLogRow[],
  burstFirstAt: string | null
): CopilotThreadContext {
  const chronological = [...rawRows].sort(
    (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
  );

  // Use Meta thread classifier for clean customer/agent/bot separation, and track Meta AI ownership per turn.
  const cls = classifyMetaThread(chronological);
  const cutoffMs = burstFirstAt ? new Date(burstFirstAt).getTime() : Infinity;

  let metaAiActive = false;
  const metaAiTimestamps = new Set<string>();
  for (const row of chronological) {
    const t = String(row.message_text || '').trim();
    if (row.sender_type !== 'customer' && row.metadata?.delivery === 'failed') continue;
    if (/^your ai agent will respond\.?$/i.test(t)) metaAiActive = true;
    else if (/^(?:\[system\]\s*)?(?:your ai agent transferred this chat to you|you took over this chat from your ai agent)\b/i.test(t)) {
      metaAiActive = false;
    } else if (row.sender_type !== 'customer' && !isMetaSystemOrNoise(t)) {
      const isBot = row.metadata?.sent_by_bot === true;
      const isCrmStaff = typeof row.metadata?.sent_by_staff === 'string' && row.metadata.sent_by_staff.trim().length > 0;
      if (isBot || isCrmStaff) {
        metaAiActive = false;
      } else if (metaAiActive) {
        metaAiTimestamps.add(row.created_at);
      }
    }
  }

  const lines: CopilotThreadLine[] = cls.cleanTranscript
    .filter((entry) => new Date(entry.createdAt).getTime() < cutoffMs)
    .slice(-35)
    .map((entry) => {
      const speaker: CopilotThreadLine['speaker'] =
        entry.sender === 'customer'
          ? 'customer'
          : metaAiTimestamps.has(entry.createdAt)
            ? 'meta_ai'
            : entry.sender === 'bot'
              ? 'bot'
              : 'sales';
      return {
        speaker,
        text: entry.text,
        createdAt: entry.createdAt,
        hasImage: entry.hasImage,
      };
    });

  const speakerLabel: Record<CopilotThreadLine['speaker'], string> = {
    customer: 'CUSTOMER',
    sales: 'SALES',
    meta_ai: 'META AI',
    bot: 'OUR BOT',
  };

  const formattedParts: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const curr = lines[i];
    if (i > 0) {
      const gap = formatTimeGap(lines[i - 1].createdAt, curr.createdAt);
      if (gap) formattedParts.push(gap);
    }
    const stamp = formatPhtStamp(curr.createdAt);
    formattedParts.push(`[${stamp}] [${speakerLabel[curr.speaker]}]: ${curr.text}`);
  }

  while (formattedParts.length > 1 && formattedParts.join('\n').length > 5500) {
    formattedParts.shift();
  }

  const fortyEightHoursBeforeCutoff =
    Number.isFinite(cutoffMs) ? cutoffMs - 48 * 3600_000 : Date.now() - 48 * 3600_000;
  const lastStaff = [...lines]
    .reverse()
    .find(
      (l) =>
        l.speaker !== 'customer' &&
        new Date(l.createdAt).getTime() >= fortyEightHoursBeforeCutoff
    );

  const lastStaffQuestion = lastStaff
    ? `[${speakerLabel[lastStaff.speaker]} @ ${formatPhtStamp(lastStaff.createdAt)}]: ${lastStaff.text}`
    : null;

  const cleanTextForSearch = lines
    .slice(-28)
    .map((l) => l.text)
    .join('\n')
    .slice(-3200);

  return {
    lines,
    earlierFormatted: formattedParts.join('\n'),
    lastStaffQuestion,
    cleanTextForSearch,
  };
}

/**
 * Reads any recent (< 24h) Sales Chatbot session & draft reply for this PSID so
 * AI Copilot shares the Chatbot's extracted buyer needs, order draft, and matched products.
 */
export async function loadChatbotSessionHint(
  supabase: SupabaseClient,
  psid: string,
  asOfIso?: string
): Promise<ChatbotSessionHint | null> {
  if (!psid || psid.startsWith('receipt-only-')) return null;

  const refMs = asOfIso ? new Date(asOfIso).getTime() : Date.now();
  const minIso = new Date(refMs - 24 * 3600_000).toISOString();

  let sessQ = supabase
    .from('chatbot_sessions')
    .select('meta_thread_state, last_transfer_reason, buyer_needs_json, order_draft_json, updated_at')
    .eq('psid', psid)
    .gte('updated_at', minIso);
  if (asOfIso) sessQ = sessQ.lte('updated_at', asOfIso);

  let replyQ = supabase
    .from('chatbot_replies')
    .select('topic, ai_reasoning, matched_products_json, recommended_picks_json, order_draft_json, created_at')
    .eq('psid', psid)
    .gte('created_at', minIso)
    .order('created_at', { ascending: false })
    .limit(1);
  if (asOfIso) replyQ = replyQ.lte('created_at', asOfIso);

  const [sessRes, replyRes] = await Promise.all([
    sessQ.maybeSingle(),
    replyQ.maybeSingle(),
  ]);

  const sess = sessRes.data as Record<string, unknown> | null;
  const reply = replyRes.data as Record<string, unknown> | null;
  if (!sess && !reply) return null;

  return {
    metaThreadState: sess?.meta_thread_state ? String(sess.meta_thread_state) : null,
    transferReason: sess?.last_transfer_reason ? String(sess.last_transfer_reason) : null,
    buyerNeeds: (sess?.buyer_needs_json as BuyerNeedsMemory) || null,
    orderDraft: ((reply?.order_draft_json || sess?.order_draft_json) as OrderIntakeDraft) || null,
    recentTopic: reply?.topic ? (String(reply.topic) as ChatbotTopic) : null,
    recentReasoning: reply?.ai_reasoning ? String(reply.ai_reasoning) : null,
    matchedProducts: Array.isArray(reply?.matched_products_json)
      ? (reply.matched_products_json as MatchedProductContext[])
      : [],
    recommendedPicks: Array.isArray(reply?.recommended_picks_json)
      ? (reply.recommended_picks_json as RecommendedPick[])
      : [],
  };
}
