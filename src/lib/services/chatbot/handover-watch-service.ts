import type { SupabaseClient } from '@supabase/supabase-js';
import { classifyMetaThread, type ThreadLogRow } from './meta-thread-state';
import { runTier2SafetySweep } from './chatbot-tier2-safety';
import { extractOrderNumbers, extractPhones } from '@/lib/messenger-ai/card-guard-rules';
import { findMatchingOrderForChat, type OrderMatchRow } from '@/lib/services/messenger-ai/order-match-helper';
import { activeHandoverAlerts, findFirstHumanReplyAfter } from '@/lib/chatbot/handover-watch-clock';
import { getStaffScheduleFromSettings, normalizeStaffNonWorkingDays } from '@/lib/chatbot/staff-schedule';

const SCAN_INTERVAL_MS = 5 * 60_000;
const LOOKBACK_HOURS = 72;
const SEVEN_DAYS_MS = 7 * 86_400_000;
const MAX_ORDER_LOOKBACK_MS = 30 * 86_400_000;

export interface HandoverWatchAlertItem {
  id: string;
  psid: string;
  customerId: string | null;
  customerName: string | null;
  transferAt: string;
  transferReason: string | null;
  assignedAgentName: string | null;
  firstHumanReplyAt: string | null;
  alertKind: 'owner_no_reply' | 'agent_no_order' | 'owner_no_order';
  dryRun: boolean;
  source?: 'meta_ai' | 'crm_chatbot';
  escalationReason?: string | null;
}

/**
 * Records a CRM Chatbot escalation into `chat_handover_watch` so owners get the
 * 2-shift-hour unanswered SLA backstop even when Meta's AI is disabled.
 */
export async function recordChatbotEscalationWatch(
  supabase: SupabaseClient,
  params: {
    psid: string;
    customerId: string | null;
    customerName: string | null;
    escalationReason: string | null;
    transferAtIso?: string;
  }
): Promise<boolean> {
  const nowIso = params.transferAtIso || new Date().toISOString();
  const [{ data: s }, { data: cust }, { data: existingOpen }] = await Promise.all([
    supabase
      .from('chatbot_settings')
      .select('handover_watch_popups_enabled')
      .eq('id', 1)
      .maybeSingle(),
    params.customerId
      ? supabase
          .from('customers')
          .select('id, assigned_agent_id, assigned_agent_name')
          .eq('id', params.customerId)
          .maybeSingle()
      : supabase
          .from('customers')
          .select('id, assigned_agent_id, assigned_agent_name')
          .eq('psid', params.psid)
          .maybeSingle(),
    supabase
      .from('chat_handover_watch')
      .select('id, transfer_at')
      .eq('psid', params.psid)
      .eq('source', 'crm_chatbot')
      .eq('status', 'watching')
      .gte('transfer_at', new Date(Date.now() - 12 * 3_600_000).toISOString())
      .order('transfer_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  const resolvedCustomerId = params.customerId ?? (cust?.id ? String(cust.id) : null);
  const transferAt = existingOpen?.transfer_at ? String(existingOpen.transfer_at) : nowIso;
  const dryRun = !Boolean(s?.handover_watch_popups_enabled);
  const { error } = await supabase.from('chat_handover_watch').upsert(
    {
      psid: params.psid,
      customer_id: resolvedCustomerId,
      customer_name: params.customerName,
      transfer_at: transferAt,
      transfer_reason: 'chatbot_escalation',
      source: 'crm_chatbot',
      escalation_reason: params.escalationReason ? params.escalationReason.slice(0, 300) : null,
      assigned_agent_id: cust?.assigned_agent_id ? String(cust.assigned_agent_id) : null,
      assigned_agent_name: cust?.assigned_agent_name ? String(cust.assigned_agent_name) : null,
      status: 'watching',
      dry_run: dryRun,
      updated_at: nowIso,
    },
    { onConflict: 'psid,transfer_at' }
  );
  if (error) {
    console.warn('[HandoverWatch] recordChatbotEscalationWatch failed:', error.message);
    return false;
  }
  return true;
}

export async function runHandoverWatchScan(supabase: SupabaseClient): Promise<{ scanned: number; dryRun: boolean }> {
  const { data: settingsRow } = await supabase
    .from('chatbot_settings')
    .select('handover_watch_popups_enabled, staff_off_sundays, staff_non_working_days_json')
    .eq('id', 1)
    .maybeSingle();
  const dryRun = !Boolean(settingsRow?.handover_watch_popups_enabled);
  const staffSchedule = getStaffScheduleFromSettings({
    staffOffSundays: settingsRow?.staff_off_sundays !== false,
    staffNonWorkingDays: normalizeStaffNonWorkingDays(settingsRow?.staff_non_working_days_json),
  });

  const sinceIso = new Date(Date.now() - LOOKBACK_HOURS * 3_600_000).toISOString();
  const [{ data: transferLogs, error: tErr }, { data: openWatchRows }] = await Promise.all([
    supabase
      .from('conversation_logs')
      .select('customer_psid, created_at')
      .ilike('message_text', '%transferred this chat%')
      .gte('created_at', sinceIso)
      .order('created_at', { ascending: false })
      .limit(120),
    supabase
      .from('chat_handover_watch')
      .select('id, psid, transfer_at, first_human_reply_at, owner_alerted_at, agent_alerted_at, status, source, escalation_reason')
      .in('status', ['watching', 'replied_no_order'])
      .is('order_id', null)
      .order('transfer_at', { ascending: false })
      .limit(150),
  ]);
  if (tErr) throw tErr;

  const openRows = (openWatchRows ?? []) as Array<Record<string, unknown>>;
  const psids = Array.from(
    new Set([
      ...(transferLogs ?? []).map((r) => String(r.customer_psid)),
      ...openRows.map((r) => String(r.psid)),
    ])
  ).slice(0, 60);
  if (psids.length === 0) return { scanned: 0, dryRun };

  const earliestOpenMs = openRows.reduce((min, r) => {
    const t = new Date(String(r.transfer_at)).getTime();
    return Number.isFinite(t) && t < min ? t : min;
  }, new Date(sinceIso).getTime());
  const orderSinceIso = new Date(Math.max(earliestOpenMs - 3_600_000, Date.now() - MAX_ORDER_LOOKBACK_MS)).toISOString();

  const [{ data: recentOrders }, { data: custRows }] = await Promise.all([
    supabase
      .from('orders')
      .select('id, customer_id, created_at, shipping_phone, shipping_name, customers(full_name, mobile_number)')
      .gte('created_at', orderSinceIso)
      .neq('status', 'Cancelled')
      .order('created_at', { ascending: false })
      .limit(2000),
    supabase
      .from('customers')
      .select('id, psid, full_name, mobile_number, assigned_agent_id, assigned_agent_name')
      .in('psid', psids),
  ]);

  const custByPsid = new Map(
    ((custRows ?? []) as Array<Record<string, unknown>>).map((c) => [String(c.psid), c])
  );
  const nowIso = new Date().toISOString();
  let scanned = 0;

  for (const psid of psids) {
    const openForPsidList = openRows.filter((r) => String(r.psid) === psid);
    const earliestWatchMs = openForPsidList.reduce((min, r) => {
      const t = new Date(String(r.transfer_at)).getTime();
      return Number.isFinite(t) && t < min ? t : min;
    }, new Date(sinceIso).getTime());
    const logSinceIso = new Date(Math.min(earliestWatchMs, new Date(sinceIso).getTime())).toISOString();
    const { data: logs } = await supabase
      .from('conversation_logs')
      .select('id, sender_type, message_text, created_at, metadata')
      .eq('customer_psid', psid)
      .gte('created_at', logSinceIso)
      .order('created_at', { ascending: true })
      .limit(200);
    const thread = (logs ?? []) as ThreadLogRow[];
    if (thread.length === 0) continue;

    const classified = classifyMetaThread(thread);
    const cust = custByPsid.get(psid);
    const customerId = cust?.id ? String(cust.id) : null;
    const customerName = cust?.full_name ? String(cust.full_name) : null;
    const assignedAgentId = cust?.assigned_agent_id ? String(cust.assigned_agent_id) : null;
    const assignedAgentName =
      (cust?.assigned_agent_name ? String(cust.assigned_agent_name) : null) || classified.assignedAgentName;

    const allText = thread.map((l) => String(l.message_text || '')).join('\n');
    const phones = new Set(extractPhones(allText));
    if (cust?.mobile_number) {
      for (const p of extractPhones(String(cust.mobile_number))) phones.add(p);
    }
    const staffOrderNos = new Set(
      extractOrderNumbers(
        thread
          .filter((l) => l.sender_type !== 'customer')
          .map((l) => String(l.message_text || ''))
          .join('\n')
      )
    );

    const targets: Array<{
      transferAt: string;
      isChatbotWatch: boolean;
      existingRow?: Record<string, unknown>;
    }> = openForPsidList.map((r) => ({
      transferAt: String(r.transfer_at),
      isChatbotWatch: r.source === 'crm_chatbot',
      existingRow: r,
    }));
    if (classified.transferAt && !targets.some((t) => t.transferAt === classified.transferAt)) {
      targets.push({ transferAt: classified.transferAt, isChatbotWatch: false });
    }

    for (const target of targets) {
      const { transferAt, isChatbotWatch, existingRow } = target;
      const matchedOrder = findMatchingOrderForChat({
        customerId,
        customerName,
        phones,
        staffOrderNos,
        sinceMs: new Date(transferAt).getTime(),
        windowMs: MAX_ORDER_LOOKBACK_MS,
        recentOrders: (recentOrders ?? []) as unknown as OrderMatchRow[],
      });

      let existing = existingRow;
      if (!existing) {
        const { data: fetchedExisting } = await supabase
          .from('chat_handover_watch')
          .select('id, status, transfer_reason, first_human_reply_at, owner_alerted_at, agent_alerted_at')
          .eq('psid', psid)
          .eq('transfer_at', transferAt)
          .maybeSingle();
        existing = (fetchedExisting as Record<string, unknown> | null) ?? undefined;
      }

      if (existing?.status === 'dismissed') continue;

      const scannedFirstReply = findFirstHumanReplyAfter(classified.cleanTranscript, transferAt);
      const existingReply = existing?.first_human_reply_at ? String(existing.first_human_reply_at) : null;
      const existingReplyValid = Boolean(existingReply && new Date(existingReply).getTime() > new Date(transferAt).getTime());
      const firstHumanReplyAt =
        existingReplyValid && (!scannedFirstReply || new Date(existingReply!).getTime() <= new Date(scannedFirstReply).getTime())
          ? existingReply
          : scannedFirstReply;

      const transferReason = isChatbotWatch
        ? 'chatbot_escalation'
        : classified.transferReason || (existing?.transfer_reason ? String(existing.transfer_reason) : null);
      const orderId = matchedOrder?.id ? String(matchedOrder.id) : null;
      const nextStatus = orderId ? 'ordered' : firstHumanReplyAt ? 'replied_no_order' : 'watching';

      const { ownerAlert, agentAlert } = activeHandoverAlerts(
        { status: nextStatus, transferAt, transferReason, firstHumanReplyAt, orderId },
        nowIso,
        staffSchedule
      );

      const patch: Record<string, unknown> = {
        psid,
        customer_id: customerId,
        customer_name: customerName,
        transfer_at: transferAt,
        transfer_reason: transferReason,
        ...(isChatbotWatch ? { source: 'crm_chatbot' } : {}),
        assigned_agent_id: assignedAgentId,
        assigned_agent_name: assignedAgentName,
        first_human_reply_at: firstHumanReplyAt,
        order_id: orderId,
        status: nextStatus,
        dry_run: dryRun,
        updated_at: nowIso,
      };
      if (agentAlert && !existing?.agent_alerted_at) patch.agent_alerted_at = nowIso;
      if (ownerAlert && !existing?.owner_alerted_at) patch.owner_alerted_at = nowIso;

      await supabase.from('chat_handover_watch').upsert(patch, { onConflict: 'psid,transfer_at' });
      scanned++;
    }
  }

  await runTier2SafetySweep(supabase, { staffSchedule }).catch((err) => {
    console.warn('[Tier2Safety] sweep failed:', err);
  });

  return { scanned, dryRun };
}

export async function runThrottledHandoverWatchScan(supabase: SupabaseClient) {
  const now = new Date();
  const cutoff = new Date(now.getTime() - SCAN_INTERVAL_MS).toISOString();
  const { data, error } = await supabase
    .from('chatbot_settings')
    .update({ last_handover_watch_scan_at: now.toISOString() })
    .eq('id', 1)
    .or(`last_handover_watch_scan_at.is.null,last_handover_watch_scan_at.lt."${cutoff}"`)
    .select('id');
  if (error || !(data || []).length) return { ran: false as const };
  return { ran: true as const, ...(await runHandoverWatchScan(supabase)) };
}

export async function listDueHandoverWatchAlerts(
  supabase: SupabaseClient,
  caller: { id: string; isManagement: boolean; isSales?: boolean },
  opts?: { dryRunPreview?: boolean }
): Promise<{ popupsEnabled: boolean; alerts: HandoverWatchAlertItem[]; missedHandovers: HandoverWatchAlertItem[] }> {
  const { data: s } = await supabase
    .from('chatbot_settings')
    .select('handover_watch_popups_enabled, staff_off_sundays, staff_non_working_days_json')
    .eq('id', 1)
    .maybeSingle();
  const popupsEnabled = Boolean(s?.handover_watch_popups_enabled);
  const staffSchedule = getStaffScheduleFromSettings({
    staffOffSundays: s?.staff_off_sundays !== false,
    staffNonWorkingDays: normalizeStaffNonWorkingDays(s?.staff_non_working_days_json),
  });
  if (!popupsEnabled && !(opts?.dryRunPreview && caller.isManagement)) {
    return { popupsEnabled, alerts: [], missedHandovers: [] };
  }

  const { data: rows, error } = await supabase
    .from('chat_handover_watch')
    .select('*')
    .in('status', ['watching', 'replied_no_order'])
    .is('order_id', null)
    .order('transfer_at', { ascending: false })
    .limit(100);
  if (error) throw error;

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const alerts: HandoverWatchAlertItem[] = [];
  const missedHandovers: HandoverWatchAlertItem[] = [];
  // A chat Meta handed over and the chatbot later escalated has two open rows: show one alert per
  // chat (the newest row that is due; rows come newest first).
  const alertedPsids = new Set<string>();

  for (const r of (rows ?? []) as Array<Record<string, unknown>>) {
    if (alertedPsids.has(String(r.psid))) continue;
    const transferAt = String(r.transfer_at);
    const transferReason = r.transfer_reason ? String(r.transfer_reason) : null;
    const { ownerAlert, agentAlert } = activeHandoverAlerts(
      {
        status: String(r.status),
        transferAt,
        transferReason,
        firstHumanReplyAt: r.first_human_reply_at ? String(r.first_human_reply_at) : null,
        orderId: r.order_id ? String(r.order_id) : null,
      },
      nowIso,
      staffSchedule
    );

    const agentId = r.assigned_agent_id ? String(r.assigned_agent_id) : null;
    const isAgentsRow = caller.isSales && (!agentId || agentId === caller.id);
    const kind = caller.isManagement ? ownerAlert ?? agentAlert : isAgentsRow ? agentAlert : null;
    if (!kind) continue;
    alertedPsids.add(String(r.psid));

    const item: HandoverWatchAlertItem = {
      id: String(r.id),
      psid: String(r.psid),
      customerId: r.customer_id ? String(r.customer_id) : null,
      customerName: r.customer_name ? String(r.customer_name) : null,
      transferAt,
      transferReason,
      assignedAgentName: r.assigned_agent_name ? String(r.assigned_agent_name) : null,
      firstHumanReplyAt: r.first_human_reply_at ? String(r.first_human_reply_at) : null,
      alertKind: kind,
      dryRun: Boolean(r.dry_run),
      source: r.source === 'crm_chatbot' ? 'crm_chatbot' : 'meta_ai',
      escalationReason: r.escalation_reason ? String(r.escalation_reason) : null,
    };

    const ageMs = nowMs - new Date(transferAt).getTime();
    if (ageMs > SEVEN_DAYS_MS) {
      if (caller.isManagement) missedHandovers.push(item);
    } else if (alerts.length < 40) {
      alerts.push(item);
    }
  }
  return { popupsEnabled, alerts, missedHandovers };
}
