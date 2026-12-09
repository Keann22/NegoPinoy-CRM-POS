import type { SupabaseClient } from '@supabase/supabase-js';
import type { OrderEditItemChange, OrderEditItemsPayload } from '@/types';

function itemKey(it: OrderEditItemChange): string {
  return (it.productId || it.productName || '').trim().toLowerCase();
}

export function mergeOrderEditItems(
  existing: OrderEditItemChange[],
  incoming: OrderEditItemChange[]
): OrderEditItemChange[] {
  const merged = new Map<string, OrderEditItemChange>();
  for (const it of existing) {
    const k = itemKey(it);
    if (k) merged.set(k, it);
  }
  for (const it of incoming) {
    const k = itemKey(it);
    if (!k) continue;
    merged.set(k, it);
  }
  return Array.from(merged.values());
}

/**
 * Phase 2: One new-order card per chat. If this PSID already has a pending new-order card,
 * merge items, source_log_ids, and chat_excerpt into it instead of inserting a duplicate.
 */
export async function tryMergePendingNewOrderCard(
  supabase: SupabaseClient,
  input: {
    psid: string;
    logIds: string[];
    chatExcerpt: string;
    confidence: number;
    proposedPayload: OrderEditItemsPayload;
    summaryTaglish: string;
    aiReasoning: string;
  }
): Promise<boolean> {
  const { data: existingRows, error } = await supabase
    .from('messenger_ai_actions')
    .select('id, source_log_ids, chat_excerpt, confidence, proposed_payload')
    .eq('psid', input.psid)
    .eq('action_type', 'order_edit_items')
    .eq('status', 'pending_confirm')
    .order('created_at', { ascending: false })
    .limit(5);
  if (error || !existingRows?.length) return false;

  const target = existingRows.find((r) => {
    const p = r.proposed_payload as Partial<OrderEditItemsPayload> | null;
    return p?.kind === 'order_edit_items' && (Boolean(p.createNewOrder) || !p.orderId);
  });
  if (!target) return false;

  const prevPayload = target.proposed_payload as OrderEditItemsPayload;
  const mergedItems = mergeOrderEditItems(prevPayload.items || [], input.proposedPayload.items || []);
  const prevLogs = Array.isArray(target.source_log_ids) ? target.source_log_ids.map(String) : [];
  const mergedLogs = Array.from(new Set([...prevLogs, ...input.logIds]));
  const prevExcerpt = String(target.chat_excerpt || '').trim();
  const nextExcerpt = prevExcerpt
    ? `${prevExcerpt}\n${input.chatExcerpt}`.slice(-1200)
    : input.chatExcerpt.slice(0, 1200);

  const mergedPayload: OrderEditItemsPayload = {
    ...prevPayload,
    ...input.proposedPayload,
    orderId: null,
    createNewOrder: true,
    items: mergedItems,
    note: input.proposedPayload.note || prevPayload.note || null,
  };

  const { error: updErr } = await supabase
    .from('messenger_ai_actions')
    .update({
      source_log_ids: mergedLogs,
      chat_excerpt: nextExcerpt,
      confidence: Math.max(Number(target.confidence || 0), input.confidence),
      proposed_payload: mergedPayload,
      summary_taglish: input.summaryTaglish,
      ai_reasoning: input.aiReasoning,
    })
    .eq('id', target.id);
  if (updErr) throw updErr;
  return true;
}
