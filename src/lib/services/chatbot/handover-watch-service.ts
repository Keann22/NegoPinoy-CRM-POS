import type { SupabaseClient } from '@supabase/supabase-js';
import { classifyMetaThread, type ThreadLogRow } from './meta-thread-state';
import { extractOrderNumbers, extractPhones } from '@/lib/messenger-ai/card-guard-rules';
import { findMatchingOrderForChat, type OrderMatchRow } from '@/lib/services/messenger-ai/order-match-helper';
import { activeHandoverAlerts, findFirstHumanReplyAfter } from '@/lib/chatbot/handover-watch-clock';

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
}

export async function runHandoverWatchScan(supabase: SupabaseClient): Promise<{ scanned: number; dryRun: boolean }> {
  const { data: settingsRow } = await supabase
    .from('chatbot_settings')
    .select('handover_watch_popups_enabled')
    .eq('id', 1)
    .maybeSingle();
  const dryRun = !Boolean(settingsRow?.handover_watch_popups_enabled);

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
      .select('id, psid, transfer_at, first_human_reply_at, owner_alerted_at, agent_alerted_at, status')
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
    const openForPsid = openRows.find((r) => String(r.psid) === psid);
    const logSinceIso =
      openForPsid && String(openForPsid.transfer_at) < sinceIso ? String(openForPsid.transfer_at) : sinceIso;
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
    const transferAt = classified.transferAt || (openForPsid ? String(openForPsid.transfer_at) : null);
    if (!transferAt) continue;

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

    const matchedOrder = findMatchingOrderForChat({
      customerId,
      customerName,
      phones,
      staffOrderNos,
      sinceMs: new Date(transferAt).getTime(),
      windowMs: MAX_ORDER_LOOKBACK_MS,
      recentOrders: (recentOrders ?? []) as unknown as OrderMatchRow[],
    });

    const { data: existing } = await supabase
      .from('chat_handover_watch')
      .select('id, status, transfer_reason, first_human_reply_at, owner_alerted_at, agent_alerted_at')
      .eq('psid', psid)
      .eq('transfer_at', transferAt)
      .maybeSingle();

    if (existing?.status === 'dismissed') continue;

    const scannedFirstReply = findFirstHumanReplyAfter(classified.cleanTranscript, transferAt);
    const existingReply = existing?.first_human_reply_at ? String(existing.first_human_reply_at) : null;
    const existingReplyValid = Boolean(existingReply && new Date(existingReply).getTime() > new Date(transferAt).getTime());
    const firstHumanReplyAt =
      existingReplyValid && (!scannedFirstReply || new Date(existingReply!).getTime() <= new Date(scannedFirstReply).getTime())
        ? existingReply
        : scannedFirstReply;

    const transferReason = classified.transferReason || (existing?.transfer_reason ? String(existing.transfer_reason) : null);
    const orderId = matchedOrder?.id ? String(matchedOrder.id) : null;
    const nextStatus = orderId ? 'ordered' : firstHumanReplyAt ? 'replied_no_order' : 'watching';

    const { ownerAlert, agentAlert } = activeHandoverAlerts(
      { status: nextStatus, transferAt, transferReason, firstHumanReplyAt, orderId },
      nowIso
    );

    const patch: Record<string, unknown> = {
      psid,
      customer_id: customerId,
      customer_name: customerName,
      transfer_at: transferAt,
      transfer_reason: transferReason,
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
    .select('handover_watch_popups_enabled')
    .eq('id', 1)
    .maybeSingle();
  const popupsEnabled = Boolean(s?.handover_watch_popups_enabled);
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

  for (const r of (rows ?? []) as Array<Record<string, unknown>>) {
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
      nowIso
    );

    const agentId = r.assigned_agent_id ? String(r.assigned_agent_id) : null;
    const isAgentsRow = caller.isSales && (!agentId || agentId === caller.id);
    const kind = caller.isManagement ? ownerAlert ?? agentAlert : isAgentsRow ? agentAlert : null;
    if (!kind) continue;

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
