import type { SupabaseClient } from '@supabase/supabase-js';
import { shelfNumberOf } from '@/lib/services/inventory/shelf-stock-service';
import type {
  CopilotActionPayload,
  CopilotOpenOrderOption,
  MessengerAiAction,
  MessengerAiActionStatus,
  MessengerAiActionType,
  MessengerAiDashboardData,
  MessengerAiErrorCategory,
  MessengerAiRule,
  MessengerAiVerdict,
  VariantSearchResult,
} from '@/types';
import { isActionSuperseded } from './messenger-action-executor';
import { gradeActionFromSales } from './messenger-sales-grader';
import { buildAccuracySummary, mapAliasRow, mapLessonRow } from './messenger-learning-service';

export function toRule(r: Record<string, unknown>): MessengerAiRule {
  return {
    actionType: String(r.action_type) as MessengerAiActionType,
    label: String(r.label),
    phase: Number(r.phase || 1),
    mode: String(r.mode) === 'auto_apply' ? 'auto_apply' : 'stage_confirm',
    enabled: Boolean(r.enabled),
    showSalesPopup: Boolean(r.show_sales_popup),
    minConfidence: Number(r.min_confidence ?? 0.72),
    updatedAt: String(r.updated_at),
    updatedByName: r.updated_by_name ? String(r.updated_by_name) : null,
  };
}

export function toAction(r: Record<string, unknown>): MessengerAiAction {
  return {
    id: String(r.id),
    psid: String(r.psid),
    customerId: r.customer_id ? String(r.customer_id) : null,
    customerName: r.customer_name ? String(r.customer_name) : null,
    orderId: r.order_id ? String(r.order_id) : null,
    sourceLogIds: Array.isArray(r.source_log_ids) ? r.source_log_ids.map(String) : [],
    chatExcerpt: String(r.chat_excerpt || ''),
    attachmentUrl: r.attachment_url ? String(r.attachment_url) : null,
    actionType: String(r.action_type) as MessengerAiActionType,
    executionMode: String(r.execution_mode) === 'auto_apply' ? 'auto_apply' : 'stage_confirm',
    confidence: Number(r.confidence || 0.5),
    ambiguousOrder: Boolean(r.ambiguous_order),
    aiReasoning: String(r.ai_reasoning || ''),
    summaryTaglish: String(r.summary_taglish || ''),
    draftReply: r.draft_reply ? String(r.draft_reply) : null,
    beforeSnapshot: (r.before_snapshot as Record<string, unknown>) || {},
    proposedPayload: r.proposed_payload as CopilotActionPayload,
    finalPayload: (r.final_payload as CopilotActionPayload | null) ?? null,
    openOrdersSnapshot: Array.isArray(r.open_orders_snapshot)
      ? (r.open_orders_snapshot as CopilotOpenOrderOption[])
      : [],
    status: String(r.status) as MessengerAiActionStatus,
    assigneeIds: Array.isArray(r.assignee_ids) ? r.assignee_ids.map(String) : [],
    assigneeName: r.assignee_name ? String(r.assignee_name) : null,
    verdict: (r.verdict as MessengerAiVerdict | null) ?? null,
    errorCategory: (r.error_category as MessengerAiErrorCategory | null) ?? null,
    diffFields: Array.isArray(r.diff_fields) ? r.diff_fields.map(String) : null,
    staffNote: r.staff_note ? String(r.staff_note) : null,
    appliedSummary: r.applied_summary ? String(r.applied_summary) : null,
    reviewedByName: r.reviewed_by_name ? String(r.reviewed_by_name) : null,
    reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
    createdAt: String(r.created_at),
  };
}

export async function getCopilotDashboardData(supabase: SupabaseClient): Promise<MessengerAiDashboardData> {
  const [rulesRes, pendingRes, reviewedRes, handledRes, statsRes, lessonsRes, aliasesRes] = await Promise.all([
    supabase.from('messenger_ai_action_rules').select('*').order('phase').order('action_type'),
    supabase
      .from('messenger_ai_actions')
      .select('*')
      .in('status', ['pending_confirm', 'auto_applied_pending_check'])
      .order('created_at', { ascending: false })
      .limit(250),
    supabase
      .from('messenger_ai_actions')
      .select('*')
      .not('verdict', 'is', null)
      .order('reviewed_at', { ascending: false })
      .limit(100),
    supabase
      .from('messenger_ai_actions')
      .select('*')
      // "Already handled" cards only: a pending card also gets reviewed_at while someone is applying it (claim lock).
      .eq('status', 'auto_superseded')
      .is('verdict', null)
      .not('reviewed_at', 'is', null)
      .order('reviewed_at', { ascending: false })
      .limit(50),
    supabase
      .from('messenger_ai_actions')
      .select('action_type, verdict, error_category')
      .not('verdict', 'is', null)
      .limit(2000),
    supabase
      .from('messenger_ai_feedback_lessons')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(50),
    supabase
      .from('messenger_product_aliases')
      .select('*')
      .order('hit_count', { ascending: false })
      .limit(100),
  ]);

  if (rulesRes.error) throw rulesRes.error;
  const rawRuleRows = (rulesRes.data ?? []) as Array<Record<string, unknown>>;
  const rules = rawRuleRows.map((r) => toRule(r));
  const autoScanEnabled = rawRuleRows.some((r) => Boolean(r.auto_scan_enabled));
  const lastAutoScanAt =
    rawRuleRows
      .map((r) => (r.last_auto_scan_at ? String(r.last_auto_scan_at) : null))
      .filter((x): x is string => Boolean(x))
      .sort()
      .pop() ?? null;
  const { accuracyByAction, topErrorCategories } = buildAccuracySummary(
    rules,
    (statsRes.data ?? []) as Array<{ action_type: string; verdict: string | null; error_category: string | null }>
  );

  return {
    autoScanEnabled,
    lastAutoScanAt,
    rules,
    accuracyByAction,
    topErrorCategories,
    pendingActions: (pendingRes.data ?? []).map((r) => toAction(r as Record<string, unknown>)),
    recentReviewed: (reviewedRes.data ?? []).map((r) => toAction(r as Record<string, unknown>)),
    recentHandled: (handledRes.data ?? []).map((r) => toAction(r as Record<string, unknown>)),
    lessons: (lessonsRes.data ?? []).map((r) => mapLessonRow(r as Record<string, unknown>)),
    aliases: (aliasesRes.data ?? []).map((r) => mapAliasRow(r as Record<string, unknown>)),
  };
}

export async function searchCatalogVariants(
  supabase: SupabaseClient,
  query: string
): Promise<VariantSearchResult[]> {
  const q = query.trim();
  const { data: parents } = await supabase
    .from('products')
    .select('parent_id')
    .not('parent_id', 'is', null)
    .limit(2000);
  const parentIds = new Set((parents ?? []).map((r) => String(r.parent_id)));
  let req = supabase
    .from('products')
    .select('id, name, selling_price, sale_price, is_on_sale, shelf_stock, stock_level')
    .not('name', 'ilike', '[DELETED]%')
    .not('name', 'ilike', '[ARCHIVED]%')
    .limit(40);
  if (q) req = req.ilike('name', `%${q}%`);
  const { data, error } = await req;
  if (error) throw error;
  return (data ?? [])
    .filter((p) => !parentIds.has(String(p.id)))
    .slice(0, 20)
    .map((p) => ({
      id: String(p.id),
      name: String(p.name),
      sellingPrice: Number(p.is_on_sale && p.sale_price ? p.sale_price : p.selling_price || 0),
      shelfStock: shelfNumberOf(
        { shelf_stock: p.shelf_stock as number | null, stock_level: p.stock_level as number | null },
        0
      ),
    }));
}

async function fetchVisibleOpenActions(
  supabase: SupabaseClient,
  caller: { id: string; isManagement: boolean },
  showAllForManagement: boolean
): Promise<MessengerAiAction[]> {
  const [{ data: ruleRows }, { data: actionRows, error }] = await Promise.all([
    supabase.from('messenger_ai_action_rules').select('action_type, show_sales_popup'),
    supabase
      .from('messenger_ai_actions')
      .select('*')
      .in('status', ['pending_confirm', 'auto_applied_pending_check'])
      .order('created_at', { ascending: false })
      .limit(250),
  ]);
  if (error) throw error;

  const popupEnabled = new Set(
    (ruleRows ?? []).filter((r) => Boolean(r.show_sales_popup)).map((r) => String(r.action_type))
  );
  const candidates = (actionRows ?? [])
    .map((r) => toAction(r as Record<string, unknown>))
    .filter((a) => {
      const allowedByRule = (showAllForManagement && caller.isManagement) || popupEnabled.has(a.actionType);
      if (!allowedByRule) return false;
      const isMine = a.assigneeIds.length === 0 || a.assigneeIds.includes(caller.id);
      return caller.isManagement || isMine;
    });

  // The customer's last message per card, so work staff did before the scan also clears it.
  const pendingCards = candidates.filter((a) => a.status === 'pending_confirm');
  const logIds = [...new Set(pendingCards.flatMap((a) => a.sourceLogIds))];
  const logTime = new Map<string, string>();
  for (let i = 0; i < logIds.length; i += 200) {
    const { data: logs } = await supabase
      .from('conversation_logs')
      .select('id, created_at')
      .in('id', logIds.slice(i, i + 200));
    for (const l of logs ?? []) logTime.set(String(l.id), String(l.created_at));
  }
  const lastMessageAt = (a: MessengerAiAction): string | null => {
    const times = a.sourceLogIds.map((id) => logTime.get(id)).filter((t): t is string => Boolean(t));
    if (times.length === 0) return null;
    return new Date(Math.max(...times.map((t) => new Date(t).getTime()))).toISOString();
  };

  // Checked in parallel: the sidebar badge polls this every minute on every open dashboard.
  const superseded = await Promise.all(
    candidates.map((a) => (a.status === 'pending_confirm' ? isActionSuperseded(supabase, a, lastMessageAt(a)) : false))
  );
  const supersededCandidates = candidates.filter((_, i) => superseded[i]);
  const ungradedIds: string[] = [];
  for (const card of supersededCandidates) {
    const verdict = await gradeActionFromSales(supabase, card, lastMessageAt(card), 'Auto-Scan').catch(() => null);
    if (!verdict) ungradedIds.push(card.id);
  }
  if (ungradedIds.length > 0) {
    await supabase
      .from('messenger_ai_actions')
      .update({ status: 'auto_superseded' })
      .in('id', ungradedIds)
      .eq('status', 'pending_confirm');
  }
  const out = candidates.filter((_, i) => !superseded[i]);

  // Show payment proofs first so sales clear GCash confirmations immediately.
  return out.sort((a, b) => {
    const aPay = a.actionType === 'payment_proof' ? 1 : 0;
    const bPay = b.actionType === 'payment_proof' ? 1 : 0;
    if (aPay !== bPay) return bPay - aPay;
    return b.createdAt.localeCompare(a.createdAt);
  });
}

export async function listPopupActions(
  supabase: SupabaseClient,
  caller: { id: string; isManagement: boolean }
): Promise<MessengerAiAction[]> {
  return fetchVisibleOpenActions(supabase, caller, false);
}

export async function listQueueActions(
  supabase: SupabaseClient,
  caller: { id: string; isManagement: boolean }
): Promise<MessengerAiAction[]> {
  return fetchVisibleOpenActions(supabase, caller, true);
}

/**
 * Dismisses untouched pending_confirm dry-run cards older than `olderThanHours`
 * as `auto_superseded` without saving a rejection verdict or fake mistake lesson.
 */
export async function dismissStalePendingActions(
  supabase: SupabaseClient,
  olderThanHours: number = 24
): Promise<{ dismissedCount: number }> {
  const hours = Math.max(1, Math.min(720, Math.round(olderThanHours)));
  const cutoffIso = new Date(Date.now() - hours * 3_600_000).toISOString();
  const { data, error } = await supabase
    .from('messenger_ai_actions')
    .update({ status: 'auto_superseded' })
    .eq('status', 'pending_confirm')
    .lt('created_at', cutoffIso)
    .select('id');
  if (error) throw error;
  return { dismissedCount: (data ?? []).length };
}
