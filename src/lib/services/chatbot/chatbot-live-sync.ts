import type { SupabaseClient } from '@supabase/supabase-js';
import type { ChatbotSettings, PancakeConversationMessageItem, PendingHandoff } from '@/types';
import { getPancakeConfig, pancakeConversationId } from '@/lib/services/pancake/pancake-client';
import { getPancakeConversationMessages } from '@/lib/services/pancake/pancake-read-client';
import {
  decideHandBack,
  takeChatBackForBot,
  botMayAnswerThread,
  type HandBackDecision,
} from './chatbot-handback';
import { parsePendingHandoff } from './chatbot-pending-handoff';
import { prunePendingForOpenCard } from './chatbot-tier2-safety';
import {
  classifyMetaThread,
  computeActiveHumanPause,
  isExplicitSessionPause,
  isMetaHandoffMessage,
  isMetaSystemOrNoise,
  isStickerImageUrl,
  isTransferTriggerMessage,
  isTrivialCustomerMessage,
  pickUnansweredCustomerLogs,
  type MetaThreadClassification,
  type ThreadLogRow,
} from './meta-thread-state';

export type ThreadLogWithCustomerName = ThreadLogRow & { customer_name?: string | null };

export interface LiveSyncInsertRow {
  customer_psid: string;
  customer_name: string | null;
  message_text: string;
  sender_type: 'customer' | 'agent';
  created_at: string;
  metadata: Record<string, unknown>;
}

export interface LiveSyncResult {
  ok: boolean;
  source: 'pancake' | 'meta' | 'none';
  insertedCount: number;
  insertedAgentCount: number;
}

function normWs(text: string | null | undefined): string {
  return (text || '').replace(/\s+/g, ' ').trim();
}

function isAttachmentPlaceholderText(text: string | null | undefined): boolean {
  const t = (text || '').trim();
  return t === '[Sent a photo]' || t === '[Sent a sticker]' || t.startsWith('[Sent an attachment');
}

/**
 * Unprocessed customer messages that STILL have no real human or bot reply after them.
 * Unlike a raw `unprocLogs.filter(...)`, this stops at the latest real agent/bot reply so
 * a customer message that sales already answered (e.g. `"Sige po maam"`) is never answered again.
 */
export function pickUnprocessedUnansweredCustomerLogs<T extends ThreadLogRow>(
  logsChron: T[],
  max = 6
): T[] {
  let lastRealReplyIdx = -1;
  for (let i = logsChron.length - 1; i >= 0; i--) {
    const l = logsChron[i];
    const text = (l.message_text || '').trim();
    if (isMetaSystemOrNoise(text)) continue;
    if (l.sender_type === 'customer') continue;
    if (l.metadata?.delivery === 'failed') continue;
    if (isMetaHandoffMessage(text)) continue;
    lastRealReplyIdx = i;
    break;
  }

  return logsChron
    .slice(lastRealReplyIdx + 1)
    .filter((l) => {
      if (l.chatbot_processed_at || l.sender_type !== 'customer') return false;
      const imgUrl = typeof l.metadata?.image_url === 'string' ? l.metadata.image_url : null;
      return !isMetaSystemOrNoise(l.message_text) && !isTrivialCustomerMessage(l.message_text, imgUrl);
    })
    .slice(-max);
}

/**
 * Filters live Pancake messages against recent `conversation_logs` rows so missed human/customer
 * messages are inserted without duplicating `sent_by_bot` / `sent_by_staff` rows or old history.
 */
export function filterNewLivePancakeMessages(params: {
  liveMessages: PancakeConversationMessageItem[];
  existingLogs: ThreadLogRow[];
  pageId: string;
  psid: string;
  fallbackCustomerName?: string | null;
  dedupWindowCount?: number;
}): LiveSyncInsertRow[] {
  const dedupWindowCount = params.dedupWindowCount ?? 60;
  let cutoffMs = -Infinity;
  if (params.existingLogs.length >= dedupWindowCount) {
    let minMs = Infinity;
    for (const row of params.existingLogs) {
      const ms = Date.parse(row.created_at);
      if (Number.isFinite(ms) && ms < minMs) minMs = ms;
    }
    if (Number.isFinite(minMs)) cutoffMs = minMs - 60_000;
  }

  const existingMids = new Set<string>();
  for (const row of params.existingLogs) {
    const mid = row.metadata?.fb_mid;
    if (typeof mid === 'string' && mid.trim()) existingMids.add(mid.trim());
  }

  const sorted = [...params.liveMessages].sort(
    (a, b) => Date.parse(a.insertedAt) - Date.parse(b.insertedAt)
  );
  const toInsert: LiveSyncInsertRow[] = [];

  for (const m of sorted) {
    if (m.isRemoved) continue;
    const text = m.text.trim();
    if (!text && !m.attachmentUrl) continue;

    const msgMs = Date.parse(m.insertedAt);
    if (!Number.isFinite(msgMs) || msgMs < cutoffMs) continue;
    if (existingMids.has(m.id)) continue;

    const senderType: 'customer' | 'agent' = m.fromId === params.pageId ? 'agent' : 'customer';
    const normLive = normWs(text);
    const liveIsAtt = isAttachmentPlaceholderText(text);

    const hasMatch = params.existingLogs.some((row) => {
      if (row.sender_type !== senderType) return false;
      if (row.metadata?.delivery === 'failed') return false;
      const rowMs = Date.parse(row.created_at);
      if (!Number.isFinite(rowMs) || Math.abs(rowMs - msgMs) > 120_000) return false;
      if (normWs(row.message_text) === normLive) return true;
      return liveIsAtt && isAttachmentPlaceholderText(row.message_text);
    });
    if (hasMatch) continue;

    existingMids.add(m.id);
    const nonStickerImageUrl =
      m.attachmentUrl && !isStickerImageUrl(m.attachmentUrl) ? m.attachmentUrl : null;
    const customerName =
      senderType === 'customer'
        ? m.fromName || params.fallbackCustomerName || null
        : params.fallbackCustomerName || null;

    toInsert.push({
      customer_psid: params.psid,
      customer_name: customerName,
      message_text: text || '[Sent an attachment]',
      sender_type: senderType,
      created_at: m.insertedAt,
      metadata: {
        fb_mid: m.id,
        source: 'pancake_live_sync',
        pancake_conversation_id: m.conversationId,
        ...(nonStickerImageUrl ? { image_url: nonStickerImageUrl } : {}),
      },
    });
  }

  return toInsert;
}

/**
 * Fetches live thread messages from Pancake (with Meta `sync_messages` fallback) and inserts
 * any missing rows into `conversation_logs`. Never throws.
 */
export async function syncThreadMessagesLive(
  supabase: SupabaseClient,
  psid: string,
  opts?: {
    customerName?: string | null;
    fetchImpl?: typeof fetch;
    pageId?: string;
    token?: string;
    disableMetaFallback?: boolean;
  }
): Promise<LiveSyncResult> {
  try {
    const cfg = getPancakeConfig();
    const pageId = opts?.pageId?.trim() || cfg.pageId;
    const token = opts?.token?.trim() || cfg.token;

    if (pageId && token) {
      const convId = pancakeConversationId(pageId, psid);
      const msgRes = await getPancakeConversationMessages({
        conversationId: convId,
        pageId,
        token,
        fetchImpl: opts?.fetchImpl,
      });

      if (msgRes.ok) {
        const { data: recentRows } = await supabase
          .from('conversation_logs')
          .select('id, sender_type, message_text, created_at, metadata, customer_name')
          .eq('customer_psid', psid)
          .order('created_at', { ascending: false })
          .limit(60);

        const existingLogs = ((recentRows || []) as ThreadLogWithCustomerName[]).slice();
        const fallbackName =
          opts?.customerName ||
          existingLogs.find((r) => r.customer_name && !r.customer_name.startsWith('Customer-'))
            ?.customer_name ||
          null;

        const toInsert = filterNewLivePancakeMessages({
          liveMessages: msgRes.messages,
          existingLogs,
          pageId,
          psid,
          fallbackCustomerName: fallbackName,
          dedupWindowCount: 60,
        });

        let insertedCount = 0;
        let insertedAgentCount = 0;
        for (const row of toInsert) {
          const { error } = await supabase.from('conversation_logs').insert(row);
          if (!error) {
            insertedCount++;
            if (row.sender_type === 'agent') insertedAgentCount++;
          } else if (error.code !== '23505') {
            console.warn('[ChatbotLiveSync] insert warning:', error.message);
          }
        }
        return { ok: true, source: 'pancake', insertedCount, insertedAgentCount };
      }
    }

    if (!opts?.disableMetaFallback) {
      const fnClient = (supabase as unknown as {
        functions?: {
          invoke?: (
            name: string,
            args: { body: Record<string, unknown> }
          ) => Promise<{ data?: { insertedCount?: number } | null; error?: unknown }>;
        };
      })?.functions;
      if (typeof fnClient?.invoke === 'function') {
        const { data, error } = await fnClient.invoke('facebook-webhook', {
          body: { action: 'sync_messages', psid },
        });
        return {
          ok: !error,
          source: 'meta',
          insertedCount: Number(data?.insertedCount ?? 0),
          insertedAgentCount: 0,
        };
      }
    }

    return { ok: false, source: 'none', insertedCount: 0, insertedAgentCount: 0 };
  } catch (err) {
    console.warn(`[ChatbotLiveSync] skipped PSID ${psid}:`, err);
    return { ok: false, source: 'none', insertedCount: 0, insertedAgentCount: 0 };
  }
}

export async function prepareThreadWithLiveSync(
  supabase: SupabaseClient,
  params: {
    psid: string;
    initialLogsChron: ThreadLogWithCustomerName[];
    existingSess: Record<string, unknown> | null;
    settings: ChatbotSettings;
    quietSec: number;
    quietGraceSeconds?: number;
    targetPsid?: string;
    bypassPause?: boolean;
    liveSyncOpts?: Parameters<typeof syncThreadMessagesLive>[2];
  }
): Promise<{
  logsChron: ThreadLogWithCustomerName[];
  cls: MetaThreadClassification;
  unprocLogs: ThreadLogWithCustomerName[];
  unprocIds: string[];
  activePending: PendingHandoff | null;
  pendingCleared: boolean;
  handBack: HandBackDecision;
  humanPause: { active: boolean; pauseUntilIso: string | null; lastHumanAtIso: string | null };
  sessionPausedUntil: unknown;
  customerLines: ThreadLogWithCustomerName[];
  liveSyncedCount: number;
}> {
  const { psid, existingSess, settings, quietSec, quietGraceSeconds, targetPsid, bypassPause } = params;
  const rawPending = parsePendingHandoff(existingSess?.pending_handoff_json);
  const manualResumeReason = typeof existingSess?.paused_reason === 'string' ? existingSess.paused_reason : null;
  let sessionPausedUntil: unknown = existingSess?.paused_until ?? null;

  const evaluate = async (logsChron: ThreadLogWithCustomerName[]) => {
    const cls = classifyMetaThread(logsChron);
    const unprocLogs = logsChron.filter((l) => !l.chatbot_processed_at);
    const unprocIds = unprocLogs.map((l) => l.id);
    const { activePending, pendingCleared } = await prunePendingForOpenCard(
      supabase,
      psid,
      rawPending,
      cls.latestHumanReplyAt
    );
    const humanPause = computeActiveHumanPause({
      cls,
      humanPauseHours: settings.humanPauseHours,
      manualResumeReason,
      sessionPausedUntil,
    });
    const handBack: HandBackDecision = bypassPause
      ? { action: 'none', waitingSinceIso: null }
      : await decideHandBack(supabase, {
          psid,
          cls,
          humanPause,
          session: existingSess,
          onlyAfterMetaTransfer: settings.onlyAfterMetaTransfer,
        });
    const hasTransferInUnproc = unprocLogs.some((l) => isTransferTriggerMessage(l.message_text));
    const customerLines =
      hasTransferInUnproc || targetPsid || handBack.action === 'take_back'
        ? pickUnansweredCustomerLogs(logsChron)
        : pickUnprocessedUnansweredCustomerLogs(logsChron);
    return { cls, unprocLogs, unprocIds, activePending, pendingCleared, humanPause, handBack, customerLines };
  };

  let logsChron = params.initialLogsChron;
  let state = await evaluate(logsChron);

  const isManualPaused = isExplicitSessionPause({
    botPaused: existingSess?.bot_paused,
    pausedUntil: sessionPausedUntil,
    pausedReason: manualResumeReason,
  });
  const effectiveHumanPauseActive = state.handBack.action === 'take_back' ? false : state.humanPause.active;
  const passesMetaGate =
    !settings.onlyAfterMetaTransfer ||
    Boolean(targetPsid) ||
    (state.cls.state !== 'meta_ai' && botMayAnswerThread(state.cls, effectiveHumanPauseActive));
  const passesPauseGate = Boolean(bypassPause) || (!effectiveHumanPauseActive && !isManualPaused);
  const passesQuietWindow = (s: typeof state) => {
    const latestEventAt = s.unprocLogs[s.unprocLogs.length - 1]?.created_at ?? s.cls.latestCustomerMessageAt;
    return (
      Boolean(targetPsid) ||
      !latestEventAt ||
      quietSec <= 0 ||
      (Date.now() - new Date(latestEventAt).getTime()) / 1000 + (quietGraceSeconds ?? 0) >= quietSec
    );
  };
  let passesQuietGate = passesQuietWindow(state);

  const shouldLiveSync =
    passesQuietGate &&
    (state.handBack.action === 'take_back' ||
      (passesMetaGate && passesPauseGate && state.customerLines.length > 0));

  let liveSyncedCount = 0;
  if (shouldLiveSync) {
    const customerName =
      logsChron.find((l) => l.customer_name && !l.customer_name.startsWith('Customer-'))?.customer_name ||
      null;
    const syncRes = await syncThreadMessagesLive(supabase, psid, {
      customerName,
      ...params.liveSyncOpts,
    });
    liveSyncedCount = syncRes.insertedCount;
    if (syncRes.insertedCount > 0) {
      const { data: freshLogs } = await supabase
        .from('conversation_logs')
        .select('id, sender_type, message_text, created_at, metadata, chatbot_processed_at, customer_name')
        .eq('customer_psid', psid)
        .order('created_at', { ascending: false })
        .limit(45);
      if (freshLogs && freshLogs.length > 0) {
        logsChron = (freshLogs as ThreadLogWithCustomerName[]).reverse();
        state = await evaluate(logsChron);
        passesQuietGate = passesQuietWindow(state);
      }
    }
  }

  let humanPause = state.humanPause;
  if (state.handBack.action === 'take_back' && !bypassPause && passesQuietGate) {
    await takeChatBackForBot(supabase, psid);
    humanPause = { active: false, pauseUntilIso: null, lastHumanAtIso: humanPause.lastHumanAtIso };
    sessionPausedUntil = null;
  }

  return {
    logsChron,
    cls: state.cls,
    unprocLogs: state.unprocLogs,
    unprocIds: state.unprocIds,
    activePending: state.activePending,
    pendingCleared: state.pendingCleared,
    handBack: state.handBack,
    humanPause,
    sessionPausedUntil,
    customerLines: state.customerLines,
    liveSyncedCount,
  };
}
