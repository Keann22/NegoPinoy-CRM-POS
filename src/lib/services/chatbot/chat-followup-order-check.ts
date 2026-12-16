import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * True when the chat's customer ordered since `sinceIso`: a POS order, or a /shop web cart
 * order from this Messenger chat (still waiting for CONFIRM or approval counts too).
 * A customer who just submitted a web order must never get "interested pa po ba?" follow-ups.
 */
export async function customerOrderedSince(
  supabase: SupabaseClient,
  psid: string,
  sinceIso: string
): Promise<boolean> {
  const { data: webOrders } = await supabase
    .from('messenger_shop_orders')
    .select('id')
    .eq('psid', psid)
    .neq('status', 'cancelled')
    .gte('created_at', sinceIso)
    .limit(1);
  if ((webOrders ?? []).length > 0) return true;

  const { data: cust } = await supabase.from('customers').select('id').eq('psid', psid).limit(1);
  if (!cust?.length) return false;
  const { data: orders } = await supabase
    .from('orders')
    .select('id, status')
    .eq('customer_id', cust[0].id)
    .gte('created_at', sinceIso)
    .limit(5);
  return (orders ?? []).some((o) => !/cancel/i.test(String(o.status || '')));
}
