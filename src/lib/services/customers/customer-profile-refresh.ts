import type { SupabaseClient } from '@supabase/supabase-js';
import { loadSharedCatalogSnapshot } from './customer-profile-context';
import { generateCustomerProfile } from './customer-profile-service';

export interface RefreshProfilesResult {
  dirtyCount: number;
  unprofiledCount: number;
  refreshed: number;
  newlyBuilt: number;
  failed: number;
  stoppedEarly?: boolean;
}

/**
 * Continuously keeps customer personas up to date:
 * 1. Reserves capacity for newly ordered customers without a profile yet.
 * 2. Re-analyzes profiles flagged `needs_refresh = true` by DB triggers (orders, payments, chats).
 * 3. Fills any remaining unprofiled order customers, then heals `heuristic-fallback` rows.
 * 4. Re-checks overdue lay-away follow-up profiles older than 7 days.
 */
export async function refreshStaleCustomerProfiles(
  supabase: SupabaseClient,
  opts: { limit?: number; concurrency?: number; dryRun?: boolean; timeBudgetMs?: number } = {}
): Promise<RefreshProfilesResult> {
  const limit = Math.min(100, Math.max(1, Math.round(opts.limit ?? 15)));
  const concurrency = Math.min(8, Math.max(1, Math.round(opts.concurrency ?? 3)));

  const [dirtyCountRes, dirtyRowsRes, unprofiledRes] = await Promise.all([
    supabase
      .from('customer_profiles')
      .select('customer_id', { count: 'exact', head: true })
      .eq('needs_refresh', true),
    supabase
      .from('customer_profiles')
      .select('customer_id')
      .eq('needs_refresh', true)
      .order('needs_refresh_at', { ascending: true, nullsFirst: true })
      .limit(limit),
    supabase.rpc('get_unprofiled_order_customers', { p_limit: Math.max(limit, 100) }),
  ]);

  if (dirtyCountRes.error) throw dirtyCountRes.error;
  if (dirtyRowsRes.error) throw dirtyRowsRes.error;
  if (unprofiledRes.error) throw unprofiledRes.error;

  const dirtyCount = dirtyCountRes.count ?? 0;
  const unprofiledRows = (unprofiledRes.data ?? []) as Array<{ customer_id: string }>;
  const unprofiledCount = unprofiledRows.length;

  if (opts.dryRun) {
    return { dirtyCount, unprofiledCount, refreshed: 0, newlyBuilt: 0, failed: 0 };
  }

  const queue: Array<{ customerId: string; isNew: boolean }> = [];
  const seen = new Set<string>();
  const enqueue = (id: string, isNew: boolean, cap = limit) => {
    if (!id || seen.has(id) || queue.length >= cap) return false;
    seen.add(id);
    queue.push({ customerId: id, isNew });
    return true;
  };

  // 1. Reserve slots for new order customers so dirty profiles never starve them.
  const unprofiledReserve = Math.min(unprofiledRows.length, Math.max(5, Math.ceil(limit * 0.4)));
  for (let i = 0; i < unprofiledRows.length && queue.length < unprofiledReserve; i++) {
    enqueue(String(unprofiledRows[i].customer_id), true, unprofiledReserve);
  }

  // 2. Oldest dirty profiles flagged by DB triggers.
  for (const r of dirtyRowsRes.data ?? []) {
    if (!enqueue(String(r.customer_id), false) && queue.length >= limit) break;
  }

  // 3. Any remaining unprofiled order customers.
  for (const r of unprofiledRows) {
    if (queue.length >= limit) break;
    enqueue(String(r.customer_id), true);
  }

  // 4. Auto-heal any heuristic-fallback profiles from transient Gemini outages.
  if (queue.length < limit) {
    const { data: fallbackRows } = await supabase
      .from('customer_profiles')
      .select('customer_id')
      .eq('model_used', 'heuristic-fallback')
      .order('source_order_count', { ascending: false })
      .limit(limit - queue.length);
    for (const r of fallbackRows ?? []) {
      if (queue.length >= limit) break;
      enqueue(String(r.customer_id), false);
    }
  }

  // 5. Overdue lay-away follow-up profiles older than 7 days.
  if (queue.length < limit) {
    const sevenDaysAgo = new Date(Date.now() - 7 * 86400000).toISOString();
    const { data: overdueRows } = await supabase
      .from('customer_profiles')
      .select('customer_id')
      .eq('next_action_type', 'payment_followup')
      .lt('generated_at', sevenDaysAgo)
      .order('generated_at', { ascending: true })
      .limit(limit - queue.length);
    for (const r of overdueRows ?? []) {
      if (queue.length >= limit) break;
      enqueue(String(r.customer_id), false);
    }
  }

  if (queue.length === 0) {
    return { dirtyCount, unprofiledCount, refreshed: 0, newlyBuilt: 0, failed: 0 };
  }

  const sharedCatalog = await loadSharedCatalogSnapshot(supabase);
  const deadline = opts.timeBudgetMs ? Date.now() + opts.timeBudgetMs : null;
  let cursor = 0;
  let refreshed = 0;
  let newlyBuilt = 0;
  let failed = 0;
  let stoppedEarly = false;

  const worker = async () => {
    while (cursor < queue.length) {
      if (deadline && Date.now() >= deadline) {
        stoppedEarly = true;
        break;
      }
      const idx = cursor++;
      const item = queue[idx];
      try {
        await generateCustomerProfile(supabase, { customerId: item.customerId }, sharedCatalog);
        if (item.isNew) newlyBuilt++;
        else refreshed++;
      } catch (err) {
        failed++;
        console.warn(`Auto-refresh persona skipped ${item.customerId}:`, err);
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, queue.length) }, () => worker())
  );

  return { dirtyCount, unprofiledCount, refreshed, newlyBuilt, failed, ...(stoppedEarly ? { stoppedEarly: true } : {}) };
}
