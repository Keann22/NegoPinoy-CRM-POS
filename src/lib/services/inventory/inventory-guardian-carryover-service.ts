import { SupabaseClient } from '@supabase/supabase-js';
import type { GuardianDailyProgress, CompletedDailyAuditItem } from '@/types';
import { scoreShelfCount } from './count-match';
import { fetchAllPages } from '../procurement-demand-service';

const BASE_DAILY_TARGET = 5;
const MAX_CARRYOVER = 15; // Cap carry-over so the daily queue never exceeds 20 items
const INDIVIDUAL_TRACKING_START_DATE = '2026-09-18'; // Individual 5-item quotas launched Sept 18, 2026
const TEAM_TRACKING_START_DATE = '2026-09-11';

export interface StaffIdentifier {
  email?: string;
  name?: string;
  userId?: string;
}

function isAlIdentifier(rawName: string, rawEmail: string): boolean {
  return (
    /\bal\b/i.test(rawName) ||
    rawEmail.includes('alpinakacute') ||
    rawEmail.includes('al_')
  );
}

export function isAssignedAuditor(matcher?: StaffIdentifier): boolean {
  if (!matcher) return false;
  const rawName = (matcher.name || '').toLowerCase().trim();
  const rawEmail = (matcher.email || '').toLowerCase().trim();

  // Exclude admin/owner accounts
  if (
    rawEmail.includes('keneth') ||
    rawEmail.includes('ornos') ||
    rawName.includes('keneth') ||
    rawName.includes('ornos') ||
    rawEmail.includes('cedric')
  ) {
    return false;
  }

  return (
    rawName.includes('jas') || rawEmail.includes('jas') ||
    isAlIdentifier(rawName, rawEmail) ||
    rawName.includes('tess') || rawEmail.includes('tess')
  );
}

export function resolveStaffDisplayName(matcher?: StaffIdentifier): string | undefined {
  if (!matcher) return undefined;
  const rawName = (matcher.name || '').toLowerCase().trim();
  const rawEmail = (matcher.email || '').toLowerCase().trim();

  if (
    rawEmail.includes('keneth') ||
    rawEmail.includes('ornos') ||
    rawName.includes('keneth') ||
    rawName.includes('ornos')
  ) {
    return undefined;
  }

  if (rawName.includes('jas') || rawEmail.includes('jas')) return 'Jasmin';
  if (isAlIdentifier(rawName, rawEmail)) return 'Al';
  if (rawName.includes('tess') || rawEmail.includes('tess')) return 'Tess';

  return undefined;
}

export function matchesStaff(
  actorName?: string | null,
  actorId?: string | null,
  matcher?: StaffIdentifier
): boolean {
  if (!matcher || (!matcher.name && !matcher.email && !matcher.userId)) {
    return true; // No filter specified, match all
  }

  if (matcher.userId && actorId && matcher.userId === actorId) {
    return true;
  }

  const rawActor = (actorName || '').toLowerCase().trim();
  const rawName = (matcher.name || '').toLowerCase().trim();
  const rawEmail = (matcher.email || '').toLowerCase().trim();

  if (!rawActor || rawActor === 'system') return false;

  const isJasmin = rawName.includes('jas') || rawEmail.includes('jas');
  if (isJasmin) return rawActor.includes('jas');

  const isAl = isAlIdentifier(rawName, rawEmail);
  if (isAl) return /\bal\b/i.test(rawActor);

  const isTess = rawName.includes('tess') || rawEmail.includes('tess');
  if (isTess) return rawActor.includes('tess');

  const isRey = rawName.includes('rey') || rawEmail.includes('rey');
  if (isRey) return rawActor.includes('rey');

  if (rawName && rawActor.includes(rawName)) return true;
  if (rawName && rawName.includes(rawActor)) return true;

  return false;
}

/**
 * Pure carryover calculation across working days from startDate up to yesterday (< phTodayStr).
 * Skips Sundays and, when skipClosedDays is true, days where no assigned auditor recorded any activity
 * (e.g. warehouse closed / holidays).
 */
export function computeCarryOverFromAuditDates(
  startDate: string,
  phTodayStr: string,
  staffAuditsByDate: Map<string, Set<string>>,
  teamActiveDates: Set<string>,
  skipClosedDays: boolean
): number {
  let carryOver = 0;
  if (phTodayStr <= startDate) return 0;

  const startMs = new Date(`${startDate}T00:00:00+08:00`).getTime();
  const endMs = new Date(`${phTodayStr}T00:00:00+08:00`).getTime();
  const ONE_DAY_MS = 24 * 60 * 60 * 1000;

  for (let cursorMs = startMs; cursorMs < endMs; cursorMs += ONE_DAY_MS) {
    const cursorPhDate = new Date(cursorMs + 8 * 60 * 60 * 1000);
    const dayOfWeek = cursorPhDate.getUTCDay();

    // Skip Sundays (rest day, no quota)
    if (dayOfWeek === 0) continue;

    const dateStr = cursorPhDate.toISOString().slice(0, 10);

    // Skip holidays / closed days where zero assigned auditors recorded any audit/picker count
    if (skipClosedDays && !teamActiveDates.has(dateStr)) continue;

    const dayTarget = BASE_DAILY_TARGET + carryOver;
    const completedCount = staffAuditsByDate.get(dateStr)?.size || 0;
    const shortfall = Math.max(0, dayTarget - completedCount);

    carryOver = Math.min(MAX_CARRYOVER, shortfall);
  }

  return carryOver;
}

/**
 * Computes the historical carry-over of unfinished audit items from previous working days.
 * - Daily base target: 5 items per assigned staff.
 * - Sunday is a rest day (not a working day, zero quota, no audits expected).
 * - Any unfinished quota from a working day carries over to the next working day.
 */
export async function computeGuardianDailyTarget(
  supabase: SupabaseClient,
  phTodayStr: string,
  isSunday: boolean,
  staffMatcher?: StaffIdentifier
): Promise<{ baseTarget: number; carryOver: number; target: number }> {
  if (isSunday || (staffMatcher && !isAssignedAuditor(staffMatcher))) {
    return {
      baseTarget: staffMatcher && !isAssignedAuditor(staffMatcher) ? 0 : BASE_DAILY_TARGET,
      carryOver: 0,
      target: 0
    };
  }

  let carryOver = 0;
  const startDate = staffMatcher ? INDIVIDUAL_TRACKING_START_DATE : TEAM_TRACKING_START_DATE;

  try {
    const todayMidnightUtc = new Date(`${phTodayStr}T00:00:00+08:00`).toISOString();
    const trackingStartUtc = new Date(`${startDate}T00:00:00+08:00`).toISOString();

    // Only query past days if today is after tracking start date
    if (phTodayStr > startDate) {
      const pastMemories = await fetchAllPages<any>((from, to) =>
        supabase
          .from('inventory_guardian_memory')
          .select('id, product_id, created_at, actor_name, actor_id')
          .in('action_type', ['physical_count_audit', 'purchase_backfill'])
          .gte('created_at', trackingStartUtc)
          .lt('created_at', todayMidnightUtc)
          .order('created_at', { ascending: true })
          .order('id', { ascending: true })
          .range(from, to)
      );

      // Group unique products audited by Philippine date string
      const uniqueAuditsByDate = new Map<string, Set<string>>();
      const teamActiveDates = new Set<string>();

      for (const m of (pastMemories || []) as any[]) {
        if (!m.product_id || !m.created_at) continue;

        const auditPhDate = new Date(new Date(m.created_at).getTime() + 8 * 60 * 60 * 1000)
          .toISOString()
          .slice(0, 10);

        if (isAssignedAuditor({ name: m.actor_name })) {
          teamActiveDates.add(auditPhDate);
        }

        if (staffMatcher && !matchesStaff(m.actor_name, m.actor_id, staffMatcher)) continue;

        if (!uniqueAuditsByDate.has(auditPhDate)) {
          uniqueAuditsByDate.set(auditPhDate, new Set());
        }
        uniqueAuditsByDate.get(auditPhDate)!.add(m.product_id);
      }

      carryOver = computeCarryOverFromAuditDates(
        startDate,
        phTodayStr,
        uniqueAuditsByDate,
        teamActiveDates,
        Boolean(staffMatcher)
      );
    }
  } catch (err) {
    console.error('Error computing guardian carryover:', err);
  }

  return {
    baseTarget: BASE_DAILY_TARGET,
    carryOver,
    target: BASE_DAILY_TARGET + carryOver
  };
}

/**
 * Computes today's progress towards the physical audit goal for a specific staff member
 * or overall team, incorporating carry-over from previous working days.
 */
export async function getGuardianDailyProgress(
  supabase: SupabaseClient,
  totalBacklogCount: number,
  userIdentifier?: StaffIdentifier
): Promise<GuardianDailyProgress> {
  const now = new Date();
  const phNow = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  const phDateStr = phNow.toISOString().slice(0, 10);
  const dayOfWeek = phNow.getUTCDay(); // 0 = Sunday
  const isSunday = dayOfWeek === 0;

  const isAssigned = isAssignedAuditor(userIdentifier);
  const assignedStaffName = resolveStaffDisplayName(userIdentifier);
  let baseTarget = isAssigned ? BASE_DAILY_TARGET : 0;
  let carryOver = 0;
  let target = baseTarget;

  try {
    const todayMidnightUtc = new Date(`${phDateStr}T00:00:00+08:00`).toISOString();

    const { data: todayMemories, error } = await supabase
      .from('inventory_guardian_memory')
      .select('id, product_id, action_type, physical_count, system_stock_before, system_stock_after, discrepancy, actor_name, actor_id, created_at, products(name)')
      .in('action_type', ['physical_count_audit', 'purchase_backfill'])
      .gte('created_at', todayMidnightUtc)
      .order('created_at', { ascending: false });

    // All products checked today across the entire team (to prevent redundant assignments)
    const allAuditedProductIdsToday = Array.from(
      new Set((todayMemories || []).map((m: any) => m.product_id).filter(Boolean))
    );
    const teamCompletedToday = allAuditedProductIdsToday.length;

    if (userIdentifier && !isAssigned) {
      return {
        baseTarget: 0,
        carryOver: 0,
        target: 0,
        completedToday: 0,
        remainingToday: 0,
        isGoalMet: true,
        isRestDay: isSunday,
        completedItems: [],
        totalBacklogCount,
        assignedStaffName: undefined,
        teamCompletedToday,
        allAuditedProductIdsToday
      };
    }

    const targetInfo = await computeGuardianDailyTarget(
      supabase,
      phDateStr,
      isSunday,
      userIdentifier
    );
    baseTarget = targetInfo.baseTarget;
    carryOver = targetInfo.carryOver;
    target = targetInfo.target;

    if (error || !todayMemories) {
      return {
        baseTarget,
        carryOver,
        target,
        completedToday: 0,
        remainingToday: target,
        isGoalMet: isSunday,
        isRestDay: isSunday,
        completedItems: [],
        totalBacklogCount,
        assignedStaffName,
        teamCompletedToday: 0,
        allAuditedProductIdsToday: []
      };
    }

    // Filter memories belonging to this specific user (or all if unassigned)
    const userMemories = userIdentifier
      ? (todayMemories as any[]).filter(m => matchesStaff(m.actor_name, m.actor_id, userIdentifier))
      : (todayMemories as any[]);

    // Deduplicate by product_id so multiple audits of the same product count as 1
    const seenProductIds = new Set<string>();
    const completedItems: CompletedDailyAuditItem[] = [];

    for (const m of userMemories) {
      if (!m.product_id || seenProductIds.has(m.product_id)) continue;
      seenProductIds.add(m.product_id);
      // Counts are scored against the shelf number staff saw; a recorded purchase isn't a count.
      const isCount = m.action_type === 'physical_count_audit';
      completedItems.push({
        id: m.id,
        productId: m.product_id,
        productName: m.products?.name || 'Unknown Product',
        actorName: m.actor_name || 'Staff',
        actionType: m.action_type,
        physicalCount: m.physical_count,
        systemStockBefore: m.system_stock_before,
        systemStockAfter: m.system_stock_after,
        discrepancy: isCount ? scoreShelfCount(m).shelfDiff : null,
        timestamp: m.created_at
      });
    }

    const completedToday = completedItems.length;
    const remainingToday = Math.max(0, target - completedToday);
    const countedToday = completedItems.filter((i) => i.actionType === 'physical_count_audit').length;
    const matchedToday = completedItems.filter((i) => i.discrepancy === 0).length;
    const accuracyRateToday = countedToday > 0 ? Math.round((matchedToday / countedToday) * 100) : 0;

    return {
      baseTarget,
      carryOver,
      target,
      completedToday,
      remainingToday,
      isGoalMet: isSunday || completedToday >= target,
      isRestDay: isSunday,
      completedItems,
      totalBacklogCount,
      assignedStaffName,
      teamCompletedToday,
      allAuditedProductIdsToday,
      countedToday,
      matchedToday,
      accuracyRateToday,
    };
  } catch (err) {
    console.error('Error fetching guardian daily progress:', err);
    return {
      baseTarget,
      carryOver,
      target,
      completedToday: 0,
      remainingToday: target,
      isGoalMet: isSunday,
      isRestDay: isSunday,
      completedItems: [],
      totalBacklogCount,
      assignedStaffName,
      teamCompletedToday: 0,
      allAuditedProductIdsToday: []
    };
  }
}
