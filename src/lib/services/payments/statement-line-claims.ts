import type { SupabaseClient } from '@supabase/supabase-js';
import { cleanNumericRef } from './payment-ref-utils';

/**
 * One GCash statement line = one transfer = money for one payment (or one split
 * transfer). Found 2026-12-05: the date + amount pass offered statement lines that
 * had already verified another customer's payment, so 44 transfers were credited to
 * 2-4 customers (e.g. #E94D100's ₱1,000 GCash also "verified" an AlipayHK and a DBS
 * remittance on two other orders). These helpers say which lines are already taken.
 */

const MIN_REF_LENGTH = 10;

/** Refs written by statement matching: "[Verified via GCash statement (2026-08-18, Ref 5044090187823: ...". */
export function statementRefsInNotes(notes: string | null | undefined): string[] {
  if (!notes) return [];
  const out: string[] = [];
  const re = /Verified via GCash statement \([^,)]*, Ref (\d{8,})/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(notes)) !== null) out.push(m[1]);
  return out;
}

/** Every reference a payment holds: its own ref number and any statement ref in its notes. */
export function refsHeldByPayment(p: { reference_number: string | null; notes: string | null }): string[] {
  const refs = new Set<string>();
  const own = cleanNumericRef(p.reference_number);
  if (own && own.length >= MIN_REF_LENGTH) refs.add(own);
  for (const r of statementRefsInNotes(p.notes)) if (r.length >= MIN_REF_LENGTH) refs.add(r);
  return Array.from(refs);
}

/** ref -> ids of the payments (not rejected) that already hold it. */
export function buildClaimedRefs(
  payments: { id: string; status: string; reference_number: string | null; notes: string | null }[],
): Map<string, string[]> {
  const claimed = new Map<string, string[]>();
  for (const p of payments) {
    if (p.status === 'Rejected') continue;
    for (const ref of refsHeldByPayment(p)) {
      const list = claimed.get(ref) || [];
      list.push(p.id);
      claimed.set(ref, list);
    }
  }
  return claimed;
}

/** Long digit runs on a statement line (its ref and anything that looks like one). */
export function refsOnStatementLine(tx: { refNo: string | null; rawLine: string }): string[] {
  const refs = new Set<string>();
  const own = cleanNumericRef(tx.refNo);
  if (own && own.length >= MIN_REF_LENGTH) refs.add(own);
  // Plain digit runs, and GCash refs printed in groups ("4044 821 385440").
  for (const token of tx.rawLine.match(/\d{10,}/g) || []) refs.add(token);
  for (const token of tx.rawLine.match(/\b\d{4}\s\d{3}\s\d{6}\b/g) || []) refs.add(token.replace(/\s/g, ''));
  return Array.from(refs);
}

/** The id of another payment that already holds this statement line, or null if it is free. */
export function statementLineHolder(
  tx: { refNo: string | null; rawLine: string },
  claimed: Map<string, string[]>,
  forPaymentId: string | ReadonlySet<string>,
): string | null {
  const isOwn = (id: string) =>
    typeof forPaymentId === 'string' ? id === forPaymentId : forPaymentId.has(id);
  for (const ref of refsOnStatementLine(tx)) {
    const other = (claimed.get(ref) || []).find((id) => !isOwn(id));
    if (other) return other;
  }
  return null;
}

/** For each statement ref: the payments (not rejected) that already hold it, read from the database. */
export async function statementRefHolders(
  supabase: SupabaseClient,
  refs: string[],
): Promise<Map<string, { id: string; orderShortId: string }[]>> {
  const out = new Map<string, { id: string; orderShortId: string }[]>();
  const unique = Array.from(new Set(refs.filter((r) => /^\d{10,}$/.test(r))));
  for (let i = 0; i < unique.length; i += 20) {
    const chunk = unique.slice(i, i + 20);
    const filter = chunk.flatMap((r) => [`reference_number.ilike.*${r}*`, `notes.ilike.*${r}*`]).join(',');
    const { data, error } = await supabase
      .from('payments')
      .select('id, order_id, status, reference_number, notes')
      .neq('status', 'Rejected')
      .or(filter);
    if (error) throw error;
    for (const p of (data || []) as {
      id: string;
      order_id: string | null;
      status: string;
      reference_number: string | null;
      notes: string | null;
    }[]) {
      const held = refsHeldByPayment(p);
      for (const r of chunk) {
        if (!held.includes(r)) continue;
        const list = out.get(r) || [];
        list.push({ id: p.id, orderShortId: (p.order_id || '').slice(0, 7).toUpperCase() });
        out.set(r, list);
      }
    }
  }
  return out;
}
