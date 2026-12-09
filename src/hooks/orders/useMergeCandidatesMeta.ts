'use client';

import { useEffect, useState } from 'react';
import { useSupabase } from '@/lib/supabase/hooks';

export interface MergeCandidateMeta {
  itemCount: number;
  hasPackedItems: boolean;
  hasPartiallyPackedItems: boolean;
  hasOpenIssues: boolean;
}

interface ItemMetaRow {
  order_id: string;
  quantity: number | null;
  is_packed: boolean | null;
}

interface IssueMetaRow {
  order_id: string;
}

interface PickMetaRow {
  order_id: string;
  picked_qty: number | null;
}

/**
 * Fetches live item counts, packed-item flags, and open order_issues for merge candidates
 * when the Merge Orders dialog is open.
 */
export function useMergeCandidatesMeta(open: boolean, orderIds: string[]) {
  const supabase = useSupabase();
  const [metaMap, setMetaMap] = useState<Map<string, MergeCandidateMeta>>(new Map());
  const idsKey = orderIds.join(',');

  useEffect(() => {
    if (!open) {
      setMetaMap(new Map());
      return;
    }
    const ids = idsKey ? idsKey.split(',').filter(Boolean) : [];
    if (!supabase || ids.length === 0) return;
    let cancelled = false;

    const load = async () => {
      const [itemsRes, issuesRes, picksRes] = await Promise.all([
        supabase
          .from('order_items')
          .select('order_id, quantity, is_packed')
          .in('order_id', ids),
        supabase
          .from('order_issues')
          .select('order_id')
          .in('order_id', ids)
          .eq('status', 'open'),
        supabase
          .from('shelf_stock_order_picks')
          .select('order_id, picked_qty')
          .in('order_id', ids),
      ]);

      if (cancelled) return;
      if (itemsRes.error || issuesRes.error || picksRes.error) {
        console.error('useMergeCandidatesMeta load error:', itemsRes.error || issuesRes.error || picksRes.error);
        return;
      }

      const itemsByOrder = new Map<string, ItemMetaRow[]>();
      for (const row of (itemsRes.data || []) as ItemMetaRow[]) {
        const list = itemsByOrder.get(row.order_id) || [];
        list.push(row);
        itemsByOrder.set(row.order_id, list);
      }

      const openIssueIds = new Set(((issuesRes.data || []) as IssueMetaRow[]).map((r) => r.order_id));
      const pickIds = new Set(
        ((picksRes.data || []) as PickMetaRow[])
          .filter((r) => Number(r.picked_qty || 0) > 0)
          .map((r) => r.order_id)
      );

      const next = new Map<string, MergeCandidateMeta>();
      for (const id of ids) {
        const rows = itemsByOrder.get(id) || [];
        const totalLines = rows.length;
        const packedLines = rows.filter((r) => Boolean(r.is_packed)).length;
        const hasPick = packedLines > 0 || pickIds.has(id);
        next.set(id, {
          itemCount: rows.reduce((sum, r) => sum + Math.max(0, Number(r.quantity || 0)), 0),
          hasPackedItems: hasPick && totalLines > 0 && packedLines >= totalLines,
          hasPartiallyPackedItems: hasPick && (totalLines === 0 || packedLines < totalLines),
          hasOpenIssues: openIssueIds.has(id),
        });
      }
      setMetaMap(next);
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [open, idsKey, supabase]);

  return metaMap;
}
