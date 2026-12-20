import type { SupabaseClient } from '@supabase/supabase-js';
import { classifyTrackingCode } from '@/lib/pdd-tracking-classifier';

/**
 * Forgiving China-box number matching for Scan-to-Unbox.
 *
 * Phone cameras (html5-qrcode) often misread long 1D barcodes by a digit, or read
 * extra characters, and OCR of the outer J&T sticker glues the printed box numbers
 * together ("46582748814065JT5543242498955"). An exact match then fails even though
 * the box is linked to an open PO. These helpers match a scanned / printed code
 * against the box numbers we know, and only accept a match when it is unique.
 */

const OPEN_PO_EXCLUDED = ['received', 'cancelled', 'staff_draft', 'STAFF_DRAFT'];
const MIN_FUZZY_LEN = 10;

export const normalizeBoxCode = (raw: string) => (raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

function isBoxLike(code: string): boolean {
  const kind = classifyTrackingCode(code).kind;
  return kind !== 'pdd_order' && kind !== 'shopee_order' && kind !== 'ph_waybill';
}

/** Edit distance between a and b, stopping early once it is above `max`. */
function editDistanceAtMost(a: string, b: string, max: number): boolean {
  if (Math.abs(a.length - b.length) > max) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > max) return false;
    prev = cur;
  }
  return prev[b.length] <= max;
}

export type BoxMatchHow = 'exact' | 'contains' | 'one_off';

/** Match one scanned code against known box numbers. Null unless exactly one fits. */
export function matchScannedCode(
  scanned: string,
  candidates: string[]
): { code: string; how: BoxMatchHow } | null {
  const s = normalizeBoxCode(scanned);
  if (s.length < 6) return null;
  const byNorm = new Map<string, string>();
  for (const c of candidates) {
    const n = normalizeBoxCode(c);
    if (n && !byNorm.has(n)) byNorm.set(n, c);
  }
  const exact = byNorm.get(s);
  if (exact) return { code: exact, how: 'exact' };
  if (s.length < MIN_FUZZY_LEN) return null;

  const pick = (test: (n: string) => boolean) => {
    const hits = Array.from(byNorm.keys()).filter((n) => n.length >= MIN_FUZZY_LEN && test(n));
    return hits.length === 1 ? byNorm.get(hits[0])! : hits.length > 1 ? 'ambiguous' : null;
  };

  const contained = pick((n) => s.includes(n) || n.includes(s));
  if (contained === 'ambiguous') return null;
  if (contained) return { code: contained, how: 'contains' };

  const oneOff = pick((n) => editDistanceAtMost(s, n, 1));
  if (oneOff && oneOff !== 'ambiguous') return { code: oneOff, how: 'one_off' };
  return null;
}

/**
 * Known box numbers printed somewhere in OCR text, even when glued to the
 * neighbouring number or off by one character. A slip is accepted only when no
 * other known number fits the same spot.
 */
export function findKnownCodesInText(rawText: string, candidates: string[]): string[] {
  const upper = (rawText || '').toUpperCase();
  const chunks = [
    ...upper.split(/\r?\n/).map(normalizeBoxCode),
    normalizeBoxCode(upper),
  ].filter((c) => c.length >= MIN_FUZZY_LEN);

  const cands = Array.from(new Set(candidates.map(normalizeBoxCode))).filter(
    (n) => n.length >= MIN_FUZZY_LEN
  );
  const original = new Map(candidates.map((c) => [normalizeBoxCode(c), c]));
  const found = new Set<string>();

  for (const n of cands) {
    if (chunks.some((ch) => ch.includes(n))) found.add(n);
  }

  for (const ch of chunks) {
    for (let len = MIN_FUZZY_LEN - 1; len <= Math.min(ch.length, 20); len++) {
      for (let i = 0; i + len <= ch.length; i++) {
        const win = ch.slice(i, i + len);
        const hits = cands.filter(
          (n) => Math.abs(n.length - len) <= 1 && editDistanceAtMost(win, n, 1)
        );
        // Two known numbers fitting the same spot (e.g. sequential boxes of one
        // seller) means we can't tell which was printed: skip.
        if (hits.length === 1) found.add(hits[0]);
      }
    }
  }
  return Array.from(found).map((n) => original.get(n) || n);
}

/** Pure filter that keeps only bindable box numbers (excluding parcels locked in another opened bag). */
export function collectBindableBoxCandidates(
  pos: { id: string; tracking_no: string | null }[],
  parcels: {
    po_id: string | null;
    sample_review_id?: string | null;
    china_tracking_no: string | null;
    package_id: string | null;
    inbound_packages?: { status?: string | null } | { status?: string | null }[] | null;
  }[],
  packageId: string | null
): string[] {
  const openPoIds = new Set(pos.map((p) => p.id));
  const lockedPoCodes = new Set<string>();
  for (const row of parcels) {
    const code = String(row.china_tracking_no || '').trim();
    if (!code) continue;
    const pkg = Array.isArray(row.inbound_packages) ? row.inbound_packages[0] : row.inbound_packages;
    const locked =
      Boolean(row.package_id) &&
      row.package_id !== packageId &&
      !['in_transit', 'delivered'].includes(String(pkg?.status || ''));
    if (locked && row.po_id) {
      lockedPoCodes.add(`${row.po_id}:${normalizeBoxCode(code)}`);
    }
  }

  const out = new Set<string>();
  for (const p of pos) {
    const t = String(p.tracking_no || '').trim();
    if (t && isBoxLike(t) && !lockedPoCodes.has(`${p.id}:${normalizeBoxCode(t)}`)) {
      out.add(t);
    }
  }
  for (const row of parcels) {
    const code = String(row.china_tracking_no || '').trim();
    if (!code || !isBoxLike(code)) continue;
    const pkg = Array.isArray(row.inbound_packages) ? row.inbound_packages[0] : row.inbound_packages;
    const inThisBag = Boolean(packageId && row.package_id === packageId);
    const free = !row.package_id || ['in_transit', 'delivered'].includes(String(pkg?.status || ''));
    if (inThisBag || (free && ((row.po_id && openPoIds.has(row.po_id)) || Boolean(row.sample_review_id)))) {
      out.add(code);
    }
  }
  return Array.from(out);
}

/** Box numbers we know that a scan in this bag may refer to. */
export async function loadBoxCandidates(
  supabase: SupabaseClient,
  packageId: string | null
): Promise<string[]> {
  const [{ data: pos, error: poErr }, { data: parcels, error: parErr }] = await Promise.all([
    supabase
      .from('purchase_orders')
      .select('id, tracking_no, status')
      .in('tracking_route', ['china_import', 'local'])
      .not('status', 'in', `(${OPEN_PO_EXCLUDED.join(',')})`)
      .range(0, 4999),
    supabase
      .from('inbound_parcels')
      .select('po_id, sample_review_id, china_tracking_no, package_id, inbound_packages(status)')
      .not('china_tracking_no', 'is', null)
      .range(0, 9999),
  ]);
  if (poErr) throw poErr;
  if (parErr) throw parErr;

  return collectBindableBoxCandidates(pos || [], parcels || [], packageId);
}

/** One row per inner-box / sticker scan, so "it didn't link" can be checked later. */
export async function logBoxScan(
  supabase: SupabaseClient,
  row: {
    packageId: string | null;
    scannedCode: string;
    matchedCode: string | null;
    outcome: string;
    source: 'inner_scan' | 'sticker';
    staffName: string | null;
  }
): Promise<void> {
  try {
    await supabase.from('pdd_box_scan_log').insert({
      package_id: row.packageId,
      scanned_code: row.scannedCode.slice(0, 120),
      matched_code: row.matchedCode,
      outcome: row.outcome,
      source: row.source,
      staff_name: row.staffName,
    });
  } catch {
    // Logging must never block a scan.
  }
}
