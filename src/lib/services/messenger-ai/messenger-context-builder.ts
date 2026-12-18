import type { SupabaseClient } from '@supabase/supabase-js';
import type { SharedCatalogSnapshot } from '@/lib/services/customers/customer-profile-context';
import { listPeople } from '@/lib/services/staff-tasks/staff-task-service';
import { isMetaSystemNotice } from '@/lib/meta-system-notice';
import { isStickerImageUrl } from '@/lib/services/chatbot/meta-thread-state';
import type {
  CopilotHandoffInstruction,
  CopilotOpenOrderOption,
  CopilotWaitingPrompt,
  MessengerAiLesson,
  VariantSearchResult,
} from '@/types';
import { findExtraCopilotOrders, loadCustomerOpenOrdersForCopilot } from './messenger-card-helpers';
import { filterDeferredBotBursts } from './copilot-bot-defer';
import { findPaymentCatchupBursts } from './copilot-offhours-catchup';
import { mapLessonRow } from './messenger-learning-service';
import { loadCustomerPhase2Context } from './messenger-phase2-context';
import { buildCatalogLeafSummary, retrieveCopilotCandidateVariants, type CopilotAliasRow } from './messenger-product-retrieval';
import {
  buildCopilotThreadContext,
  CONFIRMATION_ONLY_RE,
  loadChatbotSessionHint,
  shouldKeepConfirmationBurst,
  type ChatbotSessionHint,
} from './messenger-thread-context';

export class CopilotError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export interface ReadyMessageBurst {
  psid: string;
  logIds: string[];
  messages: Array<{ id: string; text: string; createdAt: string; imageUrl: string | null }>;
  chatExcerpt: string;
  attachmentUrl: string | null;
}

export interface BurstContext {
  burst: ReadyMessageBurst;
  customer: {
    id: string | null;
    fullName: string | null;
    mobileNumber: string | null;
    addressSummary: string | null;
    storeCredit: number;
  };
  openOrders: CopilotOpenOrderOption[];
  recentClosedOrders: CopilotOpenOrderOption[];
  waitingPrompts: CopilotWaitingPrompt[];
  recentThread: Array<{ senderType: string; text: string; createdAt: string }>;
  formattedEarlierThread: string;
  lastStaffQuestion: string | null;
  chatbotHint: ChatbotSessionHint | null;
  customerProfileHint: string | null;
  visualMatchCount: number;
  candidateVariants: VariantSearchResult[];
  catalogLeaves?: VariantSearchResult[];
  matchedAliases: Array<{ phrase: string; productId: string; productName: string }>;
  lessons: MessengerAiLesson[];
  assigneeIds: string[];
  assigneeName: string | null;
}

/** Owner, 2026-11-28: scan only chats from the last 2 hours. */
export const COPILOT_LOOKBACK_HOURS = 2;
/** A burst that fails this many scans is given up (no more Gemini calls). */
export const COPILOT_MAX_SCAN_ATTEMPTS = 3;

const TRIVIAL_RE = /^(hi+|hello+|hey+|((ty|thank\s*you|thanks|salamat|noted)(\s*po)?)|amen|god\s*bless|welcome|👍+|🙏+|❤️+|\[sent\s+a\s+sticker\]|\[thumbs\s+up\])[.!?\s👍🙏❤️]*$/i;

function effectiveImageUrl(m: { imageUrl: string | null }): string | null {
  return m.imageUrl && !isStickerImageUrl(m.imageUrl) ? m.imageUrl : null;
}

function effectiveText(m: { text: string; imageUrl: string | null }): string {
  const trimmed = (m.text || '').trim();
  return isStickerImageUrl(m.imageUrl) && (trimmed === '[Sent a photo]' || !trimmed) ? '[Sent a sticker]' : trimmed;
}

export function isConfirmationOnlyBurst(
  messages: Array<{ text: string; imageUrl: string | null }>
): boolean {
  if (messages.some((m) => Boolean(effectiveImageUrl(m)))) return false;
  const combined = messages.map((m) => effectiveText(m)).filter(Boolean).join(' ');
  if (!combined) return false;
  return messages.every((m) => CONFIRMATION_ONLY_RE.test(effectiveText(m)));
}

/**
 * A saved customer message as the Copilot reads it. Stickers come in as image attachments and are
 * saved as "[Sent a photo]" with the sticker's image (a third of customer "photos"), so the Copilot
 * read a thumbs-up as a product photo or a payment screenshot. A sticker has no photo here and reads
 * "[Sent a sticker]", which TRIVIAL_RE skips like a typed 👍.
 */
export function copilotMessageOf(
  messageText: string | null | undefined,
  metadata: Record<string, unknown> | null
): { text: string; imageUrl: string | null } {
  const text = String(messageText || '').trim();
  const imageUrl = typeof metadata?.image_url === 'string' ? metadata.image_url : null;
  if (!isStickerImageUrl(imageUrl)) return { text, imageUrl };
  return { text: text === '[Sent a photo]' || !text ? '[Sent a sticker]' : text, imageUrl: null };
}

export function isTrivialBurst(
  messages: Array<{ text: string; imageUrl: string | null }>
): boolean {
  if (messages.some((m) => Boolean(effectiveImageUrl(m)))) return false;
  const combined = messages.map((m) => effectiveText(m)).filter(Boolean).join(' ');
  if (!combined) return true;
  if (/\d{3,}|#|gcash|bayad|cancel|hold|dagdag|add|palit|bawas|swap|change|resend|basag|sira|bus|victory/i.test(combined)) {
    return false;
  }
  return messages.every((m) => TRIVIAL_RE.test(effectiveText(m)));
}

export async function findReadyMessageBursts(
  supabase: SupabaseClient,
  opts: { maxBursts?: number; quietSeconds?: number; lookbackHours?: number; includePaymentCatchup?: boolean } = {}
): Promise<{ readyBursts: ReadyMessageBurst[]; trivialLogIds: string[] }> {
  const maxBursts = Math.min(20, Math.max(1, opts.maxBursts ?? 6));
  const quietMs = Math.max(0, opts.quietSeconds ?? 75) * 1000;
  // Owner, 2026-11-28: only the last 2 hours. Older chats are treated as handled by sales.
  // A hard cap, whatever the caller asks: on 2026-11-30 a 7-day scan made ~140 cards from chats sales
  // had already answered.
  const lookbackHours = Math.min(COPILOT_LOOKBACK_HOURS, Math.max(1, opts.lookbackHours ?? COPILOT_LOOKBACK_HOURS));
  const since = new Date(Date.now() - lookbackHours * 3600 * 1000).toISOString();

  // Newest first so a fresh payment isn't stuck behind older chats; regrouped oldest-first below.
  const { data, error } = await supabase
    .from('conversation_logs')
    .select('id, customer_psid, message_text, created_at, metadata')
    .eq('sender_type', 'customer')
    .is('ai_analyzed_at', null)
    .lt('ai_scan_attempts', COPILOT_MAX_SCAN_ATTEMPTS)
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(400);
  if (error) throw error;
  const trivialLogIds: string[] = [];

  const byPsid = new Map<
    string,
    Array<{ id: string; text: string; createdAt: string; imageUrl: string | null }>
  >();

  for (const row of [...(data ?? [])].reverse()) {
    const psid = String(row.customer_psid || '').trim();
    if (!psid) continue;
    if (isMetaSystemNotice(row.message_text)) {
      trivialLogIds.push(String(row.id));
      continue;
    }
    const meta = (row.metadata && typeof row.metadata === 'object' ? row.metadata : null) as Record<string, unknown> | null;
    const { text, imageUrl } = copilotMessageOf(row.message_text, meta);
    const list = byPsid.get(psid) || [];
    list.push({
      id: String(row.id),
      text,
      createdAt: String(row.created_at),
      imageUrl,
    });
    byPsid.set(psid, list);
  }

  const now = Date.now();
  const candidates: Array<ReadyMessageBurst & { sortMs: number; isCatchup?: boolean }> = [];
  const confirmationCandidates: Array<ReadyMessageBurst & { sortMs: number; isCatchup?: boolean }> = [];

  for (const [psid, msgs] of byPsid.entries()) {
    const firstMs = new Date(msgs[0].createdAt).getTime();
    const lastMs = new Date(msgs[msgs.length - 1].createdAt).getTime();
    const quietEnough = now - lastMs >= quietMs;
    const spanMaxed = now - firstMs >= 180_000;
    if (!quietEnough && !spanMaxed) continue;

    if (isTrivialBurst(msgs)) {
      trivialLogIds.push(...msgs.map((m) => m.id));
      continue;
    }

    const attachmentUrl = [...msgs].reverse().find((m) => m.imageUrl)?.imageUrl ?? null;
    const chatExcerpt = msgs
      .map((m) => `${m.text}${m.imageUrl && !m.text.includes('photo') ? ' [photo]' : ''}`)
      .filter(Boolean)
      .join('\n')
      .slice(0, 1200);
    const entry = {
      psid,
      logIds: msgs.map((m) => m.id),
      messages: msgs,
      chatExcerpt,
      attachmentUrl,
      sortMs: lastMs,
    };

    if (isConfirmationOnlyBurst(msgs)) {
      confirmationCandidates.push(entry);
    } else {
      candidates.push(entry);
    }
  }

  if (confirmationCandidates.length > 0) {
    const keepPsids = await shouldKeepConfirmationBurst(
      supabase,
      confirmationCandidates.map((c) => c.psid)
    );
    for (const c of confirmationCandidates) {
      if (keepPsids.has(c.psid)) candidates.push(c);
      else trivialLogIds.push(...c.logIds);
    }
  }

  if (opts.includePaymentCatchup !== false) {
    const { catchupBursts, handledLogIds } = await findPaymentCatchupBursts(supabase, {
      excludePsids: new Set(byPsid.keys()),
      maxBursts,
      quietMs,
      normalWindowHours: lookbackHours,
      maxScanAttempts: COPILOT_MAX_SCAN_ATTEMPTS,
    });
    trivialLogIds.push(...handledLogIds);
    for (const b of catchupBursts) candidates.push({ ...b, isCatchup: true });
  }

  const eligibleCandidates = await filterDeferredBotBursts(supabase, candidates).catch(() => candidates);

  // Priority: (0) live <2h photo bursts newest-first, (1) 2h-36h payment catch-up bursts, (2) live <2h text bursts oldest-first.
  const priorityTier = (c: { attachmentUrl: string | null; isCatchup?: boolean }) =>
    !c.isCatchup && c.attachmentUrl ? 0 : c.isCatchup ? 1 : 2;
  eligibleCandidates.sort((a, b) => {
    const tDiff = priorityTier(a) - priorityTier(b);
    if (tDiff !== 0) return tDiff;
    if (priorityTier(a) === 1) {
      const aPhoto = a.attachmentUrl ? 1 : 0;
      const bPhoto = b.attachmentUrl ? 1 : 0;
      if (aPhoto !== bPhoto) return bPhoto - aPhoto;
      return b.sortMs - a.sortMs;
    }
    return priorityTier(a) === 0 ? b.sortMs - a.sortMs : a.sortMs - b.sortMs;
  });

  const readyBursts: ReadyMessageBurst[] = eligibleCandidates
    .slice(0, maxBursts)
    .map(({ sortMs: _omit, isCatchup: _omitCatchup, ...burst }) => burst);

  return { readyBursts, trivialLogIds };
}

export async function buildBurstContext(
  supabase: SupabaseClient,
  burst: ReadyMessageBurst,
  catalog: SharedCatalogSnapshot,
  asOfIso?: string,
  opts?: { chatbotHandoffOverride?: CopilotHandoffInstruction | null; skipVisualSearch?: boolean }
): Promise<BurstContext> {
  let threadQuery = supabase
    .from('conversation_logs')
    .select('id, sender_type, message_text, created_at, metadata')
    .eq('customer_psid', burst.psid);
  if (asOfIso) threadQuery = threadQuery.lte('created_at', asOfIso);

  const [{ data: custRow }, { data: threadRows }, { data: aliasRows }, { data: lessonRows }, staffPeople, chatbotHintRaw] =
    await Promise.all([
      supabase
        .from('customers')
        .select('id, full_name, mobile_number, address_line, city, province, store_credit, assigned_agent_id, assigned_agent_name, preferred_payment')
        .eq('psid', burst.psid)
        .maybeSingle(),
      threadQuery.order('created_at', { ascending: false }).limit(45),
      supabase
        .from('messenger_product_aliases')
        .select('phrase_normalized, product_id, product_name, hit_count')
        .order('hit_count', { ascending: false })
        .limit(200),
      supabase
        .from('messenger_ai_feedback_lessons')
        .select('id, action_id, action_type, verdict, error_category, chat_excerpt, what_ai_did, what_was_right, lesson_text, active, created_by_name, created_at')
        .eq('active', true)
        .order('created_at', { ascending: false })
        .limit(10),
      listPeople(supabase).catch(() => []),
      loadChatbotSessionHint(supabase, burst.psid, asOfIso).catch(() => null),
    ]);

  const chatbotHint = opts?.chatbotHandoffOverride
    ? {
        ...(chatbotHintRaw ?? {
          metaThreadState: null,
          transferReason: null,
          buyerNeeds: null,
          orderDraft: null,
          recentTopic: null,
          recentReasoning: null,
          matchedProducts: [],
          recommendedPicks: [],
        }),
        handoff: opts.chatbotHandoffOverride,
      }
    : chatbotHintRaw;

  let { openOrders, salesNames } = await loadCustomerOpenOrdersForCopilot(
    supabase,
    custRow?.id ? String(custRow.id) : null,
    asOfIso
  );

  const chatTexts = [burst.chatExcerpt, ...(threadRows ?? []).map((t) => String(t.message_text || ''))];
  const extra = await findExtraCopilotOrders(supabase, {
    customerId: custRow?.id ? String(custRow.id) : null,
    customerName: custRow?.full_name ? String(custRow.full_name) : null,
    existingIds: openOrders.map((o) => o.id),
    chatTexts,
    asOfIso,
  }).catch(() => ({ orders: [], salesNames: [] }));
  openOrders = [...openOrders, ...extra.orders];
  salesNames.push(...extra.salesNames);

  const openOrderIds = openOrders.map((o) => o.id);
  const [{ waitingPrompts, recentClosedOrders }, profileRes] = await Promise.all([
    loadCustomerPhase2Context(supabase, custRow?.id ? String(custRow.id) : null, openOrderIds),
    custRow?.id
      ? supabase
          .from('customer_profiles')
          .select('persona_type, persona_label, buying_style')
          .eq('customer_id', String(custRow.id))
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const buyingStyle = (profileRes.data?.buying_style && typeof profileRes.data.buying_style === 'object'
    ? profileRes.data.buying_style
    : {}) as Record<string, unknown>;
  const customerProfileHint = [
    profileRes.data?.persona_type ? `persona=${profileRes.data.persona_type}` : null,
    custRow?.preferred_payment ? `prefPay=${custRow.preferred_payment}` : null,
    typeof buyingStyle.shippingPreference === 'string' && buyingStyle.shippingPreference
      ? `prefShip=${buyingStyle.shippingPreference}`
      : null,
  ]
    .filter(Boolean)
    .join(' | ') || null;

  const threadContext = buildCopilotThreadContext(
    (threadRows ?? []).map((r) => ({
      id: String(r.id),
      sender_type: String(r.sender_type || 'customer'),
      message_text: r.message_text ? String(r.message_text) : null,
      created_at: String(r.created_at),
      metadata: (r.metadata && typeof r.metadata === 'object' ? r.metadata : null) as Record<string, unknown> | null,
    })),
    burst.messages[0]?.createdAt ?? null
  );

  const { candidateVariants, matchedAliases, visualMatchCount } = await retrieveCopilotCandidateVariants(supabase, {
    psid: burst.psid,
    burstText: burst.chatExcerpt,
    attachmentUrl: burst.attachmentUrl,
    earlierSearchText: threadContext.cleanTextForSearch,
    catalog,
    aliasRows: (aliasRows ?? []) as CopilotAliasRow[],
    chatbotHint,
    asOfIso,
    skipVisualSearch: opts?.skipVisualSearch,
  });

  // CRM customer owner ALWAYS wins over order fallback.
  const crmAgentId = custRow?.assigned_agent_id ? String(custRow.assigned_agent_id).trim() : '';
  const crmAgentName = custRow?.assigned_agent_name ? String(custRow.assigned_agent_name).trim().toLowerCase() : '';
  const crmPerson = crmAgentId
    ? staffPeople.find((p) => p.key.split(',').includes(crmAgentId))
    : crmAgentName
    ? staffPeople.find((p) => p.name.trim().toLowerCase() === crmAgentName)
    : undefined;

  const targetAgent = salesNames[0]?.trim().toLowerCase() || '';
  const orderPerson = !crmPerson && targetAgent
    ? staffPeople.find((p) => p.name.trim().toLowerCase() === targetAgent)
    : undefined;
  const matchedPerson = crmPerson || orderPerson;
  const salesPeople = staffPeople.filter((p) => p.roles.some((r) => r.toLowerCase() === 'sales'));
  const assigneeIds = matchedPerson
    ? matchedPerson.key.split(',').filter(Boolean)
    : crmAgentId
    ? [crmAgentId]
    : Array.from(new Set(salesPeople.flatMap((p) => p.key.split(',').filter(Boolean))));
  const assigneeName = matchedPerson
    ? matchedPerson.name
    : custRow?.assigned_agent_name
    ? String(custRow.assigned_agent_name)
    : salesNames[0] || (salesPeople.length ? 'Sales Team' : null);

  const lessons: MessengerAiLesson[] = ((lessonRows ?? []) as Array<Record<string, unknown>>).map(mapLessonRow);

  const recentThread = threadContext.lines.slice(-24).map((m) => ({
    senderType: m.speaker === 'customer' ? 'customer' : 'agent',
    text: m.text,
    createdAt: m.createdAt,
  }));

  return {
    burst,
    customer: {
      id: custRow?.id ? String(custRow.id) : null,
      fullName: custRow?.full_name ? String(custRow.full_name) : null,
      mobileNumber: custRow?.mobile_number ? String(custRow.mobile_number) : null,
      addressSummary: [custRow?.address_line, custRow?.city, custRow?.province].filter(Boolean).join(', ') || null,
      storeCredit: Number(custRow?.store_credit || 0),
    },
    openOrders,
    recentClosedOrders,
    waitingPrompts,
    recentThread,
    formattedEarlierThread: threadContext.earlierFormatted,
    lastStaffQuestion: threadContext.lastStaffQuestion,
    chatbotHint,
    customerProfileHint,
    visualMatchCount,
    candidateVariants,
    catalogLeaves: buildCatalogLeafSummary(catalog),
    matchedAliases,
    lessons: lessons.slice(0, 8),
    assigneeIds,
    assigneeName,
  };
}
