/**
 * Pure (zero-DB) clock & reply rules for Phase 3 Unanswered Handover Watch.
 * Shift hours: 8:00 AM - 9:00 PM PHT (UTC+8).
 * - No human reply AFTER transferAt within 2 shift hours -> owner alert (all handover types).
 * - Human reply, no order (ONLY for `ready_to_buy`) -> agent alert at 6:00 PM same day
 *   (or 12:00 PM next day if reply >= 4:00 PM PHT), then owner alert next morning (8:30 AM PHT).
 */

import {
  findNextWorkingDate,
  getHalfDayEntry,
  isStaffOffAt,
  isStaffOffDate,
  parseHmToMinutes,
  type StaffScheduleConfig,
} from './staff-schedule';

export const SHIFT_START_HOUR = 8;
export const SHIFT_END_HOUR = 21;
const PHT_OFFSET_MS = 8 * 3_600_000;
const DAY_MS = 86_400_000;

export const META_HANDOFF_REPLY_RE =
  /(connected you with|i'?ve connected|i have connected|na-?connect na (po )?kita|naikonekta|ikinonekta|transferred you|someone from our team|our team will|team will (help|assist|get back|reply)|isang (team member|agent)|sasagutin (po )?kayo ng|ipapasa ko)/i;

function phtParts(ms: number): { dateStr: string; hour: number; dayStartUtcMs: number } {
  const shifted = new Date(ms + PHT_OFFSET_MS);
  const dateStr = shifted.toISOString().slice(0, 10);
  const hour = shifted.getUTCHours();
  const dayStartUtcMs = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - PHT_OFFSET_MS;
  return { dateStr, hour, dayStartUtcMs };
}

function addPhtDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

/** Earliest real human agent reply strictly AFTER `transferAtIso` (ignores Meta handoff lines). */
export function findFirstHumanReplyAfter(
  cleanTranscript: Array<{ sender: string; text: string; createdAt: string }>,
  transferAtIso: string
): string | null {
  const transferMs = new Date(transferAtIso).getTime();
  if (!Number.isFinite(transferMs)) return null;
  let earliestMs = Infinity;
  let earliestIso: string | null = null;
  for (const m of cleanTranscript) {
    if (m.sender !== 'agent') continue;
    if (META_HANDOFF_REPLY_RE.test(String(m.text || ''))) continue;
    const msgMs = new Date(m.createdAt).getTime();
    if (Number.isFinite(msgMs) && msgMs > transferMs && msgMs < earliestMs) {
      earliestMs = msgMs;
      earliestIso = m.createdAt;
    }
  }
  return earliestIso;
}

/** Total shift minutes (08:00 - 21:00 PHT) elapsed between `startIso` and `endIso`. */
export function shiftMinutesBetween(
  startIso: string,
  endIso: string,
  schedule?: StaffScheduleConfig
): number {
  const startMs = new Date(startIso).getTime();
  const endMs = new Date(endIso).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return 0;

  let cursorDayStart = phtParts(startMs).dayStartUtcMs;
  let totalMs = 0;
  while (cursorDayStart < endMs) {
    const dayDateStr = phtParts(cursorDayStart).dateStr;
    if (!schedule || !isStaffOffDate(dayDateStr, schedule)) {
      const halfDay = schedule ? getHalfDayEntry(dayDateStr, schedule) : null;
      const openMin = halfDay ? parseHmToMinutes(halfDay.openFrom)! : SHIFT_START_HOUR * 60;
      const closeMin = halfDay ? parseHmToMinutes(halfDay.openUntil)! : SHIFT_END_HOUR * 60;
      const shiftOpen = cursorDayStart + openMin * 60_000;
      const shiftClose = cursorDayStart + closeMin * 60_000;
      const overlapStart = Math.max(startMs, shiftOpen);
      const overlapEnd = Math.min(endMs, shiftClose);
      if (overlapEnd > overlapStart) totalMs += overlapEnd - overlapStart;
    }
    cursorDayStart += DAY_MS;
  }
  return Math.floor(totalMs / 60_000);
}

/** Agent nudge due time: 6:00 PM same day if reply < 4:00 PM PHT on a working day, else 12:00 PM next working day PHT. */
export function computeNoOrderAgentDueAt(replyAtIso: string, schedule?: StaffScheduleConfig): string {
  const ms = new Date(replyAtIso).getTime();
  const { dateStr, hour } = phtParts(ms);
  if (schedule) {
    const halfDay = getHalfDayEntry(dateStr, schedule);
    const closesBefore6pm = Boolean(halfDay && parseHmToMinutes(halfDay.openUntil)! < 18 * 60);
    if (isStaffOffDate(dateStr, schedule) || hour >= 16 || closesBefore6pm) {
      return `${findNextWorkingDate(dateStr, schedule, { strictAfter: true })}T12:00:00+08:00`;
    }
    return `${dateStr}T18:00:00+08:00`;
  }
  if (hour < 16) return `${dateStr}T18:00:00+08:00`;
  return `${addPhtDays(dateStr, 1)}T12:00:00+08:00`;
}

/** Owner escalation time: 8:30 AM PHT the next working morning after the agent nudge date. */
export function computeNoOrderOwnerDueAt(agentDueAtIso: string, schedule?: StaffScheduleConfig): string {
  const ms = new Date(agentDueAtIso).getTime();
  const { dateStr } = phtParts(ms);
  const nextDate = schedule ? findNextWorkingDate(dateStr, schedule, { strictAfter: true }) : addPhtDays(dateStr, 1);
  return `${nextDate}T08:30:00+08:00`;
}

export type HandoverAlertKind = 'none' | 'owner_no_reply' | 'agent_no_order' | 'owner_no_order';

/** Independent due alerts for owner and agent (so owner escalation is never shadowed by agent nudge). */
export function activeHandoverAlerts(
  row: {
    status: string;
    transferAt: string;
    transferReason?: string | null;
    firstHumanReplyAt: string | null;
    orderId: string | null;
  },
  nowIso: string,
  schedule?: StaffScheduleConfig
): { ownerAlert: 'owner_no_reply' | 'owner_no_order' | null; agentAlert: 'agent_no_order' | null } {
  if (row.orderId || row.status === 'ordered' || row.status === 'dismissed') {
    return { ownerAlert: null, agentAlert: null };
  }

  const nowMs = new Date(nowIso).getTime();
  if (schedule && isStaffOffAt(nowMs, schedule)) {
    return { ownerAlert: null, agentAlert: null };
  }

  if (!row.firstHumanReplyAt) {
    return {
      ownerAlert: shiftMinutesBetween(row.transferAt, nowIso, schedule) >= 120 ? 'owner_no_reply' : null,
      agentAlert: null,
    };
  }

  // "No order yet" alerts only apply to `ready_to_buy` handovers.
  if (row.transferReason && row.transferReason !== 'ready_to_buy') {
    return { ownerAlert: null, agentAlert: null };
  }

  const agentDueMs = new Date(computeNoOrderAgentDueAt(row.firstHumanReplyAt, schedule)).getTime();
  const ownerDueMs = new Date(computeNoOrderOwnerDueAt(new Date(agentDueMs).toISOString(), schedule)).getTime();

  return {
    ownerAlert: nowMs >= ownerDueMs ? 'owner_no_order' : null,
    agentAlert: nowMs >= agentDueMs ? 'agent_no_order' : null,
  };
}

export function evaluateHandoverWatchAlert(
  row: {
    status: string;
    transferAt: string;
    transferReason?: string | null;
    firstHumanReplyAt: string | null;
    orderId: string | null;
    ownerAlertedAt: string | null;
    agentAlertedAt: string | null;
  },
  nowIso: string,
  schedule?: StaffScheduleConfig
): HandoverAlertKind {
  const { ownerAlert, agentAlert } = activeHandoverAlerts(row, nowIso, schedule);
  if (ownerAlert && !row.ownerAlertedAt) return ownerAlert;
  if (agentAlert && !row.agentAlertedAt) return agentAlert;
  return 'none';
}
