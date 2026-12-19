import type { SupabaseClient } from '@supabase/supabase-js';
import { shelfNumberOf } from '@/lib/services/inventory/shelf-stock-service';
import {
  evaluateCopilotUrgency,
  isHintForOrder,
  isPrimaryForOrder,
  ruleTypeForAction,
  sortByCopilotUrgency,
} from '@/lib/messenger-ai/urgency';
import { isOverdueAssignedEscalationPopup, isUrgentPopupCard } from '@/lib/messenger-ai/messenger-desk';
import type {
  CopilotActionPayload,
  CopilotOpenOrderOption,
  MessengerAiAction,
  MessengerAiActionStatus,
  MessengerAiActionType,
  MessengerAiAgentStat,
  MessengerAiDashboardData,
  MessengerAiErrorCategory,
  MessengerAiRule,
  MessengerAiVerdict,
  VariantSearchResult,
} from '@/types';
import { isActionSuperseded } from './messenger-action-executor';
import { closeCards, findHandledCards } from './copilot-card-guard';
import { markRepliedEscalationCards } from './escalation-card-state';
import { attachFoldedHandoffs, hasMergedEscalationNote } from './copilot-handoff-fold';
import {
  fetchAllPendingActionRows,
  fetchPendingActionsForOrder,
  loadActionLastMessageAt,
} from './messenger-card-helpers';
import { syncTeamCardOwners } from './copilot-claim-service';
import { gradeActionFromSales } from './messenger-sales-grader';
import { buildAccuracySummary, mapAliasRow, mapLessonRow } from './messenger-learning-service';
import { persistMessengerProofImage } from './messenger-proof-and-autoscan';

export function toRule(r: Record<string, unknown>): MessengerAiRule {
  return {
    actionType: String(r.action_type) as MessengerAiActionType,
    label: String(r.label),
    phase: Number(r.phase || 1),
    mode: String(r.mode) === 'auto_apply' ? 'auto_apply' : 'stage_confirm',
    enabled: Boolean(r.enabled),
    showInSalesTasks: Boolean(r.show_in_sales_tasks),
    showSalesPopup: Boolean(r.show_sales_popup),
    salesVisibleSince: r.sales_visible_since ? String(r.sales_visible_since) : null,
    minConfidence: Number(r.min_confidence ?? 0.72),
    guardAutoClose: Boolean(r.guard_auto_close),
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
    reviewedById: r.reviewed_by_id ? String(r.reviewed_by_id) : null,
    reviewedByName: r.reviewed_by_name ? String(r.reviewed_by_name) : null,
    reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
    createdAt: String(r.created_at),
    notMineIds: Array.isArray(r.not_mine_ids) ? r.not_mine_ids.map(String) : [],
    guardVerdict: (r.guard_verdict as MessengerAiAction['guardVerdict']) ?? null,
    guardNotes: Array.isArray(r.guard_notes) ? r.guard_notes.map(String) : [],
    guardCheckedAt: r.guard_checked_at ? String(r.guard_checked_at) : null,
  };
}

function isSelfCheckedByAgent(r: {
  reviewed_by_id?: unknown;
  reviewed_by_name?: unknown;
  assignee_ids?: unknown;
}): boolean {
  const reviewerId = r.reviewed_by_id ? String(r.reviewed_by_id) : '';
  const ids = Array.isArray(r.assignee_ids) ? r.assignee_ids.map(String) : [];
  return Boolean(reviewerId && ids.includes(reviewerId) && r.reviewed_by_name);
}

/**
 * Per-Sales Agent Summary for owners (D9): pending/urgent cards by assignee ("Unassigned" when none),
 * and cards an agent checked themselves in the last 7 days (reviewer is one of the card's assignees).
 */
export function buildAgentStats(
  pending: MessengerAiAction[],
  checkedRows: Array<{ reviewed_by_id?: unknown; reviewed_by_name?: unknown; assignee_ids?: unknown }>
): MessengerAiAgentStat[] {
  const stats = new Map<string, MessengerAiAgentStat>();
  const statOf = (name: string) => {
    const key = name.trim() || 'Unassigned';
    let s = stats.get(key);
    if (!s) {
      s = { assigneeName: key, pendingCount: 0, urgentCount: 0, checkedLast7dCount: 0, oldestPendingAt: null };
      stats.set(key, s);
    }
    return s;
  };
  for (const a of pending) {
    const s = statOf(a.assigneeName || 'Unassigned');
    s.pendingCount++;
    if (evaluateCopilotUrgency(a).isUrgent) s.urgentCount++;
    if (a.createdAt && (!s.oldestPendingAt || new Date(a.createdAt).getTime() < new Date(s.oldestPendingAt).getTime())) {
      s.oldestPendingAt = a.createdAt;
    }
  }
  for (const r of checkedRows) {
    if (!isSelfCheckedByAgent(r)) continue;
    statOf(String(r.reviewed_by_name)).checkedLast7dCount++;
  }
  return [...stats.values()].sort(
    (a, b) => b.urgentCount - a.urgentCount || b.pendingCount - a.pendingCount || a.assigneeName.localeCompare(b.assigneeName)
  );
}

export async function getCopilotDashboardData(supabase: SupabaseClient): Promise<MessengerAiDashboardData> {
  const sevenDaysAgoIso = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const [rulesRes, pendingRows, reviewedRes, handledRes, statsRes, lessonsRes, aliasesRes, checked7dRes] = await Promise.all([
    supabase.from('messenger_ai_action_rules').select('*').order('phase').order('action_type'),
    fetchAllPendingActionRows(supabase),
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
      .select('action_type, order_id, proposed_payload, verdict, error_category')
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
    supabase
      .from('messenger_ai_actions')
      .select('id, reviewed_by_id, reviewed_by_name, assignee_ids')
      .not('verdict', 'is', null)
      .gte('reviewed_at', sevenDaysAgoIso)
      .limit(5000),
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
    (statsRes.data ?? []) as Array<{
      action_type: string;
      order_id?: string | null;
      proposed_payload?: CopilotActionPayload | null;
      verdict: string | null;
      error_category: string | null;
    }>
  );

  const pendingActions = pendingRows.map((r) => toAction(r));
  const checked7dRows = (checked7dRes.data ?? []) as Array<Record<string, unknown>>;
  const recentReviewed = (reviewedRes.data ?? []).map((r) => toAction(r as Record<string, unknown>));
  const recentById = new Map(recentReviewed.map((a) => [a.id, a]));
  const selfCheckedIds = checked7dRows
    .filter((r) => isSelfCheckedByAgent(r))
    .map((r) => String(r.id));
  const missingSelfCheckedIds = selfCheckedIds.filter((id) => !recentById.has(id));
  const extraSelfChecked: MessengerAiAction[] = [];
  for (let i = 0; i < missingSelfCheckedIds.length; i += 200) {
    const { data: extraRows } = await supabase
      .from('messenger_ai_actions')
      .select('*')
      .in('id', missingSelfCheckedIds.slice(i, i + 200));
    for (const r of extraRows ?? []) extraSelfChecked.push(toAction(r as Record<string, unknown>));
  }
  const extraById = new Map(extraSelfChecked.map((a) => [a.id, a]));
  const agentCheckedLast7d = selfCheckedIds
    .map((id) => recentById.get(id) ?? extraById.get(id))
    .filter((a): a is MessengerAiAction => Boolean(a))
    .sort((a, b) => new Date(b.reviewedAt ?? 0).getTime() - new Date(a.reviewedAt ?? 0).getTime());

  return {
    autoScanEnabled,
    lastAutoScanAt,
    rules,
    accuracyByAction,
    topErrorCategories,
    pendingActions,
    recentReviewed,
    recentHandled: (handledRes.data ?? []).map((r) => toAction(r as Record<string, unknown>)),
    agentCheckedLast7d,
    lessons: (lessonsRes.data ?? []).map((r) => mapLessonRow(r as Record<string, unknown>)),
    aliases: (aliasesRes.data ?? []).map((r) => mapAliasRow(r as Record<string, unknown>)),
    agentStats: buildAgentStats(pendingActions, checked7dRows),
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

type CopilotQueueCaller = { id: string; isManagement: boolean; isSales?: boolean };

/**
 * Pending cards a caller may see. 'queue' = AI Checks list / Tasks page; 'popup' = Urgent Pop-up.
 * Owners see every card on the queue. Sales see only rules with Show to Sales, their own cards,
 * and cards made after "Start fresh" (sales_visible_since). The pop-up adds Urgent Pop-up + urgency.
 * Filters run before the superseded check so hidden backlog costs no extra queries.
 */
async function fetchVisibleOpenActions(
  supabase: SupabaseClient,
  caller: CopilotQueueCaller,
  mode: 'popup' | 'queue',
  orderScope?: { orderId: string; customerId: string | null; includeActionId?: string | null }
): Promise<MessengerAiAction[]> {
  // Inventory-only staff and other roles never get Messenger checks (D8).
  if (!caller.isManagement && !caller.isSales) return [];

  const [{ data: ruleRows }, actionRows] = await Promise.all([
    supabase
      .from('messenger_ai_action_rules')
      .select('action_type, show_in_sales_tasks, show_sales_popup, sales_visible_since'),
    orderScope
      ? fetchPendingActionsForOrder(supabase, orderScope.orderId, orderScope.customerId, orderScope.includeActionId)
      : fetchAllPendingActionRows(supabase),
  ]);

  const ruleByType = new Map(
    (ruleRows ?? []).map((r) => [
      String(r.action_type),
      {
        inTasks: Boolean(r.show_in_sales_tasks),
        popup: Boolean(r.show_in_sales_tasks) && Boolean(r.show_sales_popup),
        since: r.sales_visible_since ? new Date(String(r.sales_visible_since)).getTime() : null,
      },
    ])
  );
  const allActions = (actionRows ?? []).map((r) => toAction(r as Record<string, unknown>));
  // Sales Team cards follow the customer's agent once there is one; the rest ask "Is this your customer?".
  await syncTeamCardOwners(supabase, allActions).catch((e) => console.error('syncTeamCardOwners failed:', e));
  const candidates = allActions
    .filter((a) => {
      if (orderScope) {
        const matchesOrder =
          isPrimaryForOrder(a, orderScope.orderId) ||
          isHintForOrder(a, orderScope.orderId, orderScope.customerId) ||
          (Boolean(orderScope.includeActionId) && a.id === orderScope.includeActionId);
        if (!matchesOrder) return false;
      }
      const isMine = a.assigneeIds.length === 0 || a.assigneeIds.includes(caller.id);
      if (mode === 'queue' && caller.isManagement) return true;
      if (!caller.isManagement && (a.notMineIds ?? []).includes(caller.id)) return false;
      const rule = ruleByType.get(ruleTypeForAction(a));
      if (!rule) return false;
      const freshEnough = caller.isManagement || rule.since === null || new Date(a.createdAt).getTime() >= rule.since;
      if (!freshEnough || !(caller.isManagement || isMine)) return false;
      if (mode === 'queue') return rule.inTasks;
      const overdueAssignedEsc =
        rule.inTasks && isOverdueAssignedEscalationPopup(a, caller, hasMergedEscalationNote(a));
      return overdueAssignedEsc || (rule.popup && evaluateCopilotUrgency(a).isUrgent);
    });

  // The customer's last message per card, so work staff did before the scan also clears it.
  const lastMessageAt = await loadActionLastMessageAt(supabase, candidates);

  // Checked in bounded batches: the sidebar badge polls this every minute on every open dashboard.
  const superseded: boolean[] = new Array(candidates.length).fill(false);
  for (let i = 0; i < candidates.length; i += 25) {
    const batch = candidates.slice(i, i + 25);
    const results = await Promise.all(
      batch.map((a) => (a.status === 'pending_confirm' ? isActionSuperseded(supabase, a, lastMessageAt(a)) : false))
    );
    results.forEach((val, idx) => {
      superseded[i + idx] = val;
    });
  }
  // Card Guard (2026-12-05): duplicates, new orders under another record, payments without the ref, too late...
  const reasons = await findHandledCards(supabase, candidates.filter((_, i) => !superseded[i]), lastMessageAt);
  candidates.forEach((a, i) => {
    if (superseded[i]) reasons.set(a.id, "staff acted on this after the customer's message");
  });
  for (const [id, why] of await markRepliedEscalationCards(supabase, candidates, lastMessageAt)) reasons.set(id, why);
  const ungraded = new Map<string, string>();
  for (const card of candidates.filter((a) => reasons.has(a.id))) {
    const isDuplicate = reasons.get(card.id)?.startsWith('duplicate');
    const verdict = isDuplicate ? null : await gradeActionFromSales(supabase, card, lastMessageAt(card), 'Auto-Scan').catch(() => null);
    if (!verdict) ungraded.set(card.id, reasons.get(card.id) as string);
  }
  if (ungraded.size > 0) await closeCards(supabase, ungraded);
  // Urgent first (receiver warnings, risky cancels, payments...), then newest (D6).
  return sortByCopilotUrgency(
    candidates
      .filter((a) => {
        if (reasons.has(a.id)) return false;
        if (mode !== 'popup') return true;
        const rule = ruleByType.get(ruleTypeForAction(a));
        const isNormalUrgent = Boolean(rule?.popup && evaluateCopilotUrgency(a).isUrgent);
        return isNormalUrgent || isOverdueAssignedEscalationPopup(a, caller, hasMergedEscalationNote(a));
      })
      .map((a) => ({ ...a, urgentPopup: isUrgentPopupCard(a, ruleByType) }))
  );
}

export async function listPopupActions(supabase: SupabaseClient, caller: CopilotQueueCaller): Promise<MessengerAiAction[]> {
  const cards = await fetchVisibleOpenActions(supabase, caller, 'popup');
  return attachFoldedHandoffs(supabase, cards);
}

export async function listQueueActions(supabase: SupabaseClient, caller: CopilotQueueCaller): Promise<MessengerAiAction[]> {
  const cards = await fetchVisibleOpenActions(supabase, caller, 'queue');
  return attachFoldedHandoffs(supabase, cards);
}

export async function listOrderActions(
  supabase: SupabaseClient,
  caller: CopilotQueueCaller,
  orderId: string,
  opts?: { actionId?: string | null; persistProof?: boolean }
): Promise<{ primary: MessengerAiAction[]; hints: MessengerAiAction[]; selectedAction: MessengerAiAction | null }> {
  const { data: ord } = await supabase.from('orders').select('id, customer_id').eq('id', orderId).maybeSingle();
  const customerId = ord?.customer_id ? String(ord.customer_id) : null;
  if (!ord && !opts?.actionId) return { primary: [], hints: [], selectedAction: null };

  const visible = await fetchVisibleOpenActions(supabase, caller, 'queue', {
    orderId,
    customerId,
    includeActionId: opts?.actionId ?? null,
  });

  if (opts?.persistProof || opts?.actionId) {
    const marker = '/storage/v1/object/public/proof_of_payment/';
    for (const card of visible) {
      if (card.actionType !== 'payment_proof' || !card.attachmentUrl) continue;
      if (!/^https?:\/\//i.test(card.attachmentUrl) || card.attachmentUrl.includes(marker)) continue;
      const archived = await persistMessengerProofImage(supabase, card.attachmentUrl, card.psid).catch(() => null);
      if (archived && archived !== card.attachmentUrl) {
        card.attachmentUrl = archived;
        await supabase.from('messenger_ai_actions').update({ attachment_url: archived }).eq('id', card.id);
      }
    }
  }

  const primary = visible.filter((a) => isPrimaryForOrder(a, orderId));
  const hints = visible.filter((a) => isHintForOrder(a, orderId, customerId));
  const selectedAction = opts?.actionId ? visible.find((a) => a.id === opts.actionId) ?? null : null;
  return { primary, hints, selectedAction };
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
