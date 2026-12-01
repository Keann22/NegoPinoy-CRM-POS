import type { SupabaseClient } from '@supabase/supabase-js';
import { buildActivityDirectory } from '@/lib/services/inventory/staff-activity-people';
import type { SalesAgentScorecardRow, SalesPerformanceReportData } from '@/types';
import {
  computeCurrentSchemeEstimate,
  createEmptyReceivableSummary,
  medianOf,
  mergeReceivableSummaries,
} from './sales-incentive-calc';
import { computeSalesAndReceivablesMetrics } from './sales-receivables-metrics';
import { computeResponsivenessMetrics } from './sales-responsiveness-metrics';

function pct(numerator: number, denominator: number): number | null {
  if (denominator <= 0) return null;
  return Math.round((numerator / denominator) * 100);
}

export async function getSalesPerformanceReport(
  supabase: SupabaseClient,
  range: { from: string; to: string }
): Promise<SalesPerformanceReportData> {
  const fromIso = `${range.from}T00:00:00.000+08:00`;
  const toIso = `${range.to}T23:59:59.999+08:00`;

  const directory = await buildActivityDirectory(supabase);

  // Run sales/receivables first so latestAgentByCustomerId feeds into chat attribution
  const salesRes = await computeSalesAndReceivablesMetrics(supabase, directory, { fromIso, toIso });
  const respRes = await computeResponsivenessMetrics(supabase, directory, {
    fromIso,
    toIso,
    latestAgentByCustomerId: salesRes.latestAgentByCustomerId,
  });

  const allKeys = new Set<string>([
    ...salesRes.agentsByKey.keys(),
    ...respRes.byPersonKey.keys(),
  ]);

  const agents: SalesAgentScorecardRow[] = [];
  const allChatMins: number[] = [];

  for (const key of allKeys) {
    const s = salesRes.agentsByKey.get(key);
    const r = respRes.byPersonKey.get(key);
    const person = directory.findByKey(key);

    const ordersCreated = s?.ordersCreated ?? 0;
    const shippedOrders = s?.shippedOrders ?? 0;
    const shippedSales = s?.shippedSales ?? 0;
    const bigItemsShippedAmount = s?.bigItemsShippedAmount ?? 0;
    const perfumeKitQty = s?.perfumeKitQty ?? 0;
    const unshippedReceivables = s?.unshippedReceivables ?? createEmptyReceivableSummary();
    const deliveredInstallments = s?.deliveredInstallments ?? createEmptyReceivableSummary();

    const transferredChats = r?.transferredChats ?? 0;
    const tasksAssigned = r?.tasksAssigned ?? 0;

    // Skip non-Sales staff who have zero sales/receivables/chat activity
    const isSalesRole = (person?.roles ?? s?.roles ?? []).includes('Sales');
    const hasActivity =
      ordersCreated > 0 ||
      shippedOrders > 0 ||
      unshippedReceivables.totalOrders > 0 ||
      deliveredInstallments.totalOrders > 0 ||
      transferredChats > 0 ||
      (s?.collectionsInPeriod ?? 0) > 0;
    if (!isSalesRole && !hasActivity) continue;

    if (r?.chatReplyMins.length) allChatMins.push(...r.chatReplyMins);

    const uniqueBuyers = s?.buyerIds.size ?? 0;
    const validOrdersInPeriod = Math.max(0, ordersCreated - (s?.cancelOrRtsCount ?? 0));
    const finishedBuyers = s?.finishedLayawayBuyerIds.size ?? 0;
    const finishedReordered = s?.finishedLayawayReorderedIds.size ?? 0;

    agents.push({
      personKey: key,
      name: person?.name ?? s?.name ?? 'Unknown',
      roles: person?.roles ?? s?.roles ?? [],
      ordersCreated,
      shippedOrders,
      shippedSales: Math.round(shippedSales),
      avgOrderValue: shippedOrders > 0 ? Math.round(shippedSales / shippedOrders) : 0,
      bigItemsShippedAmount: Math.round(bigItemsShippedAmount),
      bigItemsQty: s?.bigItemsQty ?? 0,
      perfumeKitQty,
      incentiveEstimate: computeCurrentSchemeEstimate({
        shippedSales,
        bigItemsShippedAmount,
        perfumeKitQty,
      }),
      cancelOrRtsCount: s?.cancelOrRtsCount ?? 0,
      cancelOrRtsRate: pct(s?.cancelOrRtsCount ?? 0, ordersCreated),
      newHuluganCount: s?.newHuluganCount ?? 0,
      newHuluganAmount: Math.round(s?.newHuluganAmount ?? 0),
      unshippedReceivables,
      deliveredInstallments,
      collectionsInPeriod: Math.round(s?.collectionsInPeriod ?? 0),
      layawayCohortCount: s?.layawayCohortCount ?? 0,
      layawayCompletedCount: s?.layawayCompletedCount ?? 0,
      layawayCompletionRate: pct(s?.layawayCompletedCount ?? 0, s?.layawayCohortCount ?? 0),
      uniqueBuyers,
      repeatOrdersCount: s?.repeatOrdersCount ?? 0,
      repeatOrderRate: pct(s?.repeatOrdersCount ?? 0, validOrdersInPeriod),
      finishedLayawayBuyers: finishedBuyers,
      finishedLayawayReordered: finishedReordered,
      postLayawayReorderRate: pct(finishedReordered, finishedBuyers),
      transferredChats,
      unansweredChatsOpen: r?.unansweredChatsOpen ?? 0,
      unansweredChats24h: r?.unansweredChats24h ?? 0,
      medianChatReplyMins: r ? medianOf(r.chatReplyMins) : null,
      tasksAssigned,
      tasksCompleted: r?.tasksCompleted ?? 0,
      tasksLate: r?.tasksLate ?? 0,
      medianTaskDoneHours: r ? medianOf(r.taskDoneHours) : null,
    });
  }

  agents.sort((a, b) => {
    if (b.shippedSales !== a.shippedSales) return b.shippedSales - a.shippedSales;
    return b.unshippedReceivables.totalAmount - a.unshippedReceivables.totalAmount;
  });

  const totalValidOrders = agents.reduce(
    (sum, a) => sum + Math.max(0, a.ordersCreated - a.cancelOrRtsCount),
    0
  );
  const totalRepeatOrders = agents.reduce((sum, a) => sum + a.repeatOrdersCount, 0);
  const totalFinBuyers = agents.reduce((sum, a) => sum + a.finishedLayawayBuyers, 0);
  const totalFinReordered = agents.reduce((sum, a) => sum + a.finishedLayawayReordered, 0);

  return {
    from: range.from,
    to: range.to,
    chatWindowStart: respRes.chatWindowStart.slice(0, 10),
    summary: {
      shippedSales: agents.reduce((s, a) => s + a.shippedSales, 0),
      shippedOrders: agents.reduce((s, a) => s + a.shippedOrders, 0),
      bigItemsShippedAmount: agents.reduce((s, a) => s + a.bigItemsShippedAmount, 0),
      estimatedTotalIncentive: agents.reduce((s, a) => s + a.incentiveEstimate.totalEstimate, 0),
      unshippedReceivables: mergeReceivableSummaries(agents.map((a) => a.unshippedReceivables)),
      deliveredInstallments: mergeReceivableSummaries(agents.map((a) => a.deliveredInstallments)),
      collectionsInPeriod: agents.reduce((s, a) => s + a.collectionsInPeriod, 0),
      repeatOrderRate: pct(totalRepeatOrders, totalValidOrders),
      postLayawayReorderRate: pct(totalFinReordered, totalFinBuyers),
      readyToRepitchCount: salesRes.readyToRepitch.length,
      transferredChats:
        agents.reduce((s, a) => s + a.transferredChats, 0) + respRes.unassignedChats.transferredChats,
      unansweredChatsOpen:
        agents.reduce((s, a) => s + a.unansweredChatsOpen, 0) +
        respRes.unassignedChats.unansweredChatsOpen,
      unansweredChats24h:
        agents.reduce((s, a) => s + a.unansweredChats24h, 0) +
        respRes.unassignedChats.unansweredChats24h,
      medianChatReplyMins: medianOf(allChatMins),
      tasksAssigned: agents.reduce((s, a) => s + a.tasksAssigned, 0),
      tasksCompleted: agents.reduce((s, a) => s + a.tasksCompleted, 0),
      tasksLate: agents.reduce((s, a) => s + a.tasksLate, 0),
    },
    agents,
    unassignedChats: respRes.unassignedChats,
    overdueReceivables: salesRes.overdueReceivables,
    unansweredTransfers: respRes.unansweredTransfers,
    readyToRepitch: salesRes.readyToRepitch,
  };
}
