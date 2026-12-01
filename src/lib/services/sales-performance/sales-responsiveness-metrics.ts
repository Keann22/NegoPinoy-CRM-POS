import type { SupabaseClient } from '@supabase/supabase-js';
import {
  extractTransferReason,
  isMetaSystemOrNoise,
  isTransferTriggerMessage,
} from '@/lib/services/chatbot/meta-thread-state';
import type { ActivityDirectory } from '@/lib/services/inventory/staff-activity-people';
import { fetchAllPages } from '@/lib/services/report-orders-service';
import type { UnansweredTransferChatItem, UnassignedChatSummary } from '@/types';
import { computeBusinessHoursMinutes, medianOf } from './sales-incentive-calc';

const META_ASSIGNED_RE = /^this chat was assigned to (.+?) through an automation\.?$/i;
const META_AI_CLAIM_RE = /^your ai agent will respond\.?$/i;
const DAY_MS = 86_400_000;

interface RawLogRow {
  id: string;
  customer_psid: string | null;
  customer_name: string | null;
  sender_type: string;
  message_text: string | null;
  created_at: string;
  metadata: Record<string, unknown> | null;
}

interface RawTaskRow {
  id: string;
  assignee_name: string;
  status: string;
  due_at: string | null;
  created_at: string;
  done_at: string | null;
  kind: string | null;
}

export interface AgentResponsivenessAcc {
  transferredChats: number;
  unansweredChatsOpen: number;
  unansweredChats24h: number;
  chatReplyMins: number[];
  tasksAssigned: number;
  tasksCompleted: number;
  tasksLate: number;
  taskDoneHours: number[];
}

export interface ResponsivenessResult {
  chatWindowStart: string;
  byPersonKey: Map<string, AgentResponsivenessAcc>;
  unassignedChats: UnassignedChatSummary;
  unansweredTransfers: UnansweredTransferChatItem[];
}

function getOrCreateAcc(map: Map<string, AgentResponsivenessAcc>, key: string): AgentResponsivenessAcc {
  let acc = map.get(key);
  if (!acc) {
    acc = {
      transferredChats: 0,
      unansweredChatsOpen: 0,
      unansweredChats24h: 0,
      chatReplyMins: [],
      tasksAssigned: 0,
      tasksCompleted: 0,
      tasksLate: 0,
      taskDoneHours: [],
    };
    map.set(key, acc);
  }
  return acc;
}

function isRealHumanReply(row: RawLogRow): boolean {
  if (row.sender_type !== 'agent') return false;
  if (row.metadata?.sent_by_bot === true) return false;
  return !isMetaSystemOrNoise(row.message_text);
}

export async function computeResponsivenessMetrics(
  supabase: SupabaseClient,
  directory: ActivityDirectory,
  params: {
    fromIso: string;
    toIso: string;
    latestAgentByCustomerId: Map<string, { personKey: string; name: string }>;
  }
): Promise<ResponsivenessResult> {
  const nowMs = Date.now();
  const fromMs = new Date(params.fromIso).getTime();
  const toMs = new Date(params.toIso).getTime();
  const clampedStartMs = Math.max(fromMs, Math.min(toMs, nowMs) - 30 * DAY_MS);
  const chatWindowStart = new Date(clampedStartMs).toISOString();

  // Fetch conversation logs (last <= 30d) & tasks created in range in parallel
  const [logs, tasks] = await Promise.all([
    fetchAllPages<RawLogRow>(() =>
      supabase
        .from('conversation_logs')
        .select('id, customer_psid, customer_name, sender_type, message_text, created_at, metadata')
        .gte('created_at', chatWindowStart)
        .lte('created_at', params.toIso)
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
    ),
    fetchAllPages<RawTaskRow>(() =>
      supabase
        .from('staff_tasks')
        .select('id, assignee_name, status, due_at, created_at, done_at, kind')
        .gte('created_at', params.fromIso)
        .lte('created_at', params.toIso)
        .order('id', { ascending: true })
    ),
  ]);

  const byPersonKey = new Map<string, AgentResponsivenessAcc>();

  // 1. Task turnaround per sales person
  for (const t of tasks) {
    if (t.kind === 'put_back') continue;
    const person = directory.findByActor({ name: t.assignee_name });
    if (!person) continue;
    const acc = getOrCreateAcc(byPersonKey, person.key);
    acc.tasksAssigned += 1;
    const dueMs = t.due_at ? new Date(t.due_at).getTime() : null;
    if (t.status === 'done' && t.done_at) {
      acc.tasksCompleted += 1;
      const createdMs = new Date(t.created_at).getTime();
      const doneMs = new Date(t.done_at).getTime();
      if (!Number.isNaN(createdMs) && !Number.isNaN(doneMs) && doneMs >= createdMs) {
        acc.taskDoneHours.push(Math.round(((doneMs - createdMs) / 3_600_000) * 10) / 10);
      }
      if (dueMs !== null && !Number.isNaN(dueMs) && doneMs > dueMs) {
        acc.tasksLate += 1;
      }
    } else if (t.status === 'open' && dueMs !== null && !Number.isNaN(dueMs) && nowMs > dueMs) {
      acc.tasksLate += 1;
    }
  }

  // 2. Group Messenger logs by PSID and resolve customer link for open-order fallback attribution
  const logsByPsid = new Map<string, RawLogRow[]>();
  for (const row of logs) {
    if (!row.customer_psid) continue;
    const list = logsByPsid.get(row.customer_psid) || [];
    list.push(row);
    logsByPsid.set(row.customer_psid, list);
  }

  const psids = Array.from(logsByPsid.keys());
  const customerByPsid = new Map<string, { id: string; fullName: string }>();
  for (let i = 0; i < psids.length; i += 200) {
    const { data, error } = await supabase
      .from('customers')
      .select('id, psid, full_name')
      .in('psid', psids.slice(i, i + 200));
    if (error) throw error;
    for (const c of data ?? []) {
      if (c.psid) {
        customerByPsid.set(String(c.psid), {
          id: String(c.id),
          fullName: String(c.full_name || 'Messenger Customer'),
        });
      }
    }
  }

  let unassignedTransferred = 0;
  let unassignedOpen = 0;
  let unassigned24h = 0;
  const unassignedMins: number[] = [];
  const unansweredTransfers: UnansweredTransferChatItem[] = [];

  for (const [psid, threadLogs] of logsByPsid.entries()) {
    let assignedAgentName: string | null = null;
    let customerName = customerByPsid.get(psid)?.fullName || '';
    let activeTransfer: { at: string; reason: string; customerSnippet: string } | null = null;
    let lastCustomerSnippet = '';

    for (const row of threadLogs) {
      if (!customerName && row.customer_name) customerName = row.customer_name;
      const text = (row.message_text || '').trim();
      if (!text) continue;

      const assignMatch = text.match(META_ASSIGNED_RE);
      if (assignMatch?.[1]) {
        assignedAgentName = assignMatch[1].trim();
        continue;
      }

      if (META_AI_CLAIM_RE.test(text)) {
        // Meta AI reclaimed the thread — any older transfer is superseded
        activeTransfer = null;
        continue;
      }

      if (isTransferTriggerMessage(text)) {
        activeTransfer = {
          at: row.created_at,
          reason: extractTransferReason(text),
          customerSnippet: lastCustomerSnippet,
        };
        continue;
      }

      if (row.sender_type === 'customer' && !isMetaSystemOrNoise(text)) {
        lastCustomerSnippet = text.slice(0, 140);
        if (activeTransfer && !activeTransfer.customerSnippet) {
          activeTransfer.customerSnippet = lastCustomerSnippet;
        }
        continue;
      }

      if (activeTransfer && isRealHumanReply(row)) {
        const mins = computeBusinessHoursMinutes(activeTransfer.at, row.created_at);
        const matched = assignedAgentName ? directory.findByActor({ name: assignedAgentName }) : null;
        const cust = customerByPsid.get(psid);
        const fallbackAgent = cust ? params.latestAgentByCustomerId.get(cust.id) : undefined;
        const targetKey = matched?.key ?? fallbackAgent?.personKey ?? null;

        if (targetKey) {
          const acc = getOrCreateAcc(byPersonKey, targetKey);
          acc.transferredChats += 1;
          acc.chatReplyMins.push(mins);
        } else {
          unassignedTransferred += 1;
          unassignedMins.push(mins);
        }
        activeTransfer = null;
      }
    }

    // Still awaiting a human reply after Meta AI transferred
    if (activeTransfer) {
      const cust = customerByPsid.get(psid);
      const matched = assignedAgentName ? directory.findByActor({ name: assignedAgentName }) : null;
      const fallbackAgent = cust ? params.latestAgentByCustomerId.get(cust.id) : undefined;
      const targetKey = matched?.key ?? fallbackAgent?.personKey ?? null;
      const targetName = matched?.name ?? fallbackAgent?.name ?? assignedAgentName;
      const waitMs = Math.max(0, nowMs - new Date(activeTransfer.at).getTime());
      const hoursWaiting = Math.round((waitMs / 3_600_000) * 10) / 10;
      const windowExpired24h = waitMs > DAY_MS;

      if (targetKey) {
        const acc = getOrCreateAcc(byPersonKey, targetKey);
        acc.transferredChats += 1;
        if (windowExpired24h) acc.unansweredChats24h += 1;
        else acc.unansweredChatsOpen += 1;
      } else {
        unassignedTransferred += 1;
        if (windowExpired24h) unassigned24h += 1;
        else unassignedOpen += 1;
      }

      unansweredTransfers.push({
        psid,
        customerId: cust?.id ?? null,
        customerName: customerName || 'Messenger User',
        personKey: targetKey,
        assignedAgentName: targetName,
        transferReason: activeTransfer.reason,
        transferAt: activeTransfer.at,
        hoursWaiting,
        windowExpired24h,
        lastCustomerSnippet: activeTransfer.customerSnippet || lastCustomerSnippet || '(No preview)',
      });
    }
  }

  unansweredTransfers.sort((a, b) => {
    if (a.windowExpired24h !== b.windowExpired24h) return a.windowExpired24h ? 1 : -1;
    return b.hoursWaiting - a.hoursWaiting;
  });

  return {
    chatWindowStart,
    byPersonKey,
    unassignedChats: {
      transferredChats: unassignedTransferred,
      unansweredChatsOpen: unassignedOpen,
      unansweredChats24h: unassigned24h,
      medianChatReplyMins: medianOf(unassignedMins),
    },
    unansweredTransfers: unansweredTransfers.slice(0, 120),
  };
}
