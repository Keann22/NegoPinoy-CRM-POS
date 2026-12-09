import { digitsOnly } from '@/lib/messenger-ai/card-guard-rules';

export type OrderMatchRow = Record<string, unknown>;

const str = (v: unknown) => (v == null ? '' : String(v));
const ms = (iso: string) => new Date(iso).getTime();

export function nameTokens(name: string | null): { first: string; last: string } | null {
  const words = str(name)
    .split('/')[0]
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2);
  if (words.length < 2) return null;
  return { first: words[0], last: words[words.length - 1] };
}

/**
 * Shared order matcher used by Card Guard (Phase 2) and Handover Watch (Phase 3):
 * matches by customer_id, order # posted in chat, 10-digit phone, or first+last name.
 */
export function findMatchingOrderForChat(params: {
  customerId: string | null;
  customerName: string | null;
  phones: Set<string>;
  staffOrderNos: Set<string>;
  sinceMs: number;
  windowMs?: number;
  recentOrders: OrderMatchRow[];
}): OrderMatchRow | null {
  const windowMs = params.windowMs ?? 3 * 86_400_000;
  const tokens = nameTokens(params.customerName);
  for (const o of params.recentOrders) {
    const created = ms(str(o.created_at));
    if (created < params.sinceMs - 30 * 60_000 || created > params.sinceMs + windowMs) continue;
    const cust = (Array.isArray(o.customers) ? o.customers[0] : o.customers) as OrderMatchRow | null;
    if (params.customerId && str(o.customer_id) === params.customerId) return o;
    if (params.staffOrderNos.has(str(o.id).slice(0, 7))) return o;
    const orderPhones = [digitsOnly(o.shipping_phone), digitsOnly(cust?.mobile_number)]
      .map((p) => p.slice(-10))
      .filter((p) => p.length === 10);
    if (orderPhones.some((p) => params.phones.has(p))) return o;
    if (tokens) {
      const hay = `${str(o.shipping_name)} ${str(cust?.full_name)}`.toLowerCase();
      if (hay.includes(tokens.first) && hay.includes(tokens.last)) return o;
    }
  }
  return null;
}
