import { SupabaseClient } from '@supabase/supabase-js';

/*
 * Short-delivery alerts (`order_issues` with issue_type 'purchase_discrepancy')
 * close by themselves once nothing is still waiting on that purchase for the
 * product: every line of it is fully received, closed short, or deleted.
 */

type PoLine = { po_id?: string; product_id?: string; expected_qty: number | null; received_qty: number | null; status: string | null };

/** A purchase line that still expects more pieces. */
function isLinePending(line: PoLine): boolean {
  return line.status !== 'received' && Number(line.received_qty || 0) < Number(line.expected_qty || 0);
}

/**
 * Of the given open alerts, closes the ones whose purchase no longer has a
 * pending line for their product. Returns the ids it closed.
 */
export async function resolveFixedDiscrepancyIssues(
  supabase: SupabaseClient,
  issues: { id: string; po_id: string | null; product_id: string | null }[]
): Promise<Set<string>> {
  const fixed = new Set<string>();
  const checkable = issues.filter((i) => i.po_id && i.product_id);
  if (checkable.length === 0) return fixed;

  const poIds = [...new Set(checkable.map((i) => i.po_id as string))];
  const { data: lines, error } = await supabase
    .from('purchase_order_items')
    .select('po_id, product_id, expected_qty, received_qty, status')
    .in('po_id', poIds);
  if (error) {
    console.error('Error checking purchase lines for short-delivery alerts:', error);
    return fixed;
  }

  for (const issue of checkable) {
    const stillWaiting = (lines || []).some(
      (l: PoLine) => l.po_id === issue.po_id && l.product_id === issue.product_id && isLinePending(l)
    );
    if (!stillWaiting) fixed.add(issue.id);
  }
  if (fixed.size === 0) return fixed;

  const { error: updErr } = await supabase
    .from('order_issues')
    .update({ status: 'resolved' })
    .in('id', [...fixed])
    .eq('status', 'open');
  if (updErr) {
    console.error('Error auto-resolving short-delivery alerts:', updErr);
    return new Set();
  }
  return fixed;
}

/**
 * After a purchase line changes (received, closed short, corrected, cancelled):
 * closes that purchase's open short-delivery alerts for the product, unless
 * another line for the same product is still waiting.
 */
export async function resolvePurchaseDiscrepancyIssues(
  supabase: SupabaseClient,
  poId: string,
  productId: string
): Promise<void> {
  if (!poId || !productId) return;
  const { data: open, error } = await supabase
    .from('order_issues')
    .select('id, po_id, product_id')
    .eq('issue_type', 'purchase_discrepancy')
    .eq('po_id', poId)
    .eq('product_id', productId)
    .eq('status', 'open');
  if (error) {
    console.error('Error loading short-delivery alerts:', error);
    return;
  }
  if (open && open.length > 0) await resolveFixedDiscrepancyIssues(supabase, open);
}
