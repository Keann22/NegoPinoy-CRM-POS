import type { SupabaseClient } from '@supabase/supabase-js';
import type { BuyerNeedsMemory, CustomerLifeClue, LifeClueKind } from '@/types';
import { phtToday } from '@/lib/shipping/ship-hold-rules';

export const VALID_LIFE_CLUE_KINDS = new Set<LifeClueKind>([
  'negosyo',
  'family',
  'occasion',
  'home',
  'budget',
  'gentle_care',
]);

/**
 * Privacy hard-guard (RA 10173): raw medical diagnoses, hospital stays, marital disputes,
 * or private debt/legal gossip must never be stored verbatim in long-term CRM memory.
 */
export const RAW_SENSITIVE_DETAIL_RE =
  /\b(diabetes|diabetic|cancer|hypertension|high\s*blood|dialysis|chemo|stroke|hospital|na-?ospital|na-?confine|dengue|surgery|operasyon|depression|miscarriage|buntis.*complication|divorce|annul|hiwalay\s+sa\s+asawa|kabit|utang\s+sa|baon\s+sa\s+utang|kaso|blotter|kulong|arrest)\b/i;

const GENTLE_CARE_FALLBACK_CLUE =
  'Shared a recent personal/family matter — keep tone extra warm and patient';
const CHAT_SHARED_EVIDENCE = 'Shared in Messenger chat';

export function isValidIsoDate(s: unknown): s is string {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.trim());
}

export function addDaysPht(yyyyMmDd: string, days: number): string {
  const [y, m, d] = yyyyMmDd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + days));
  return dt.toISOString().slice(0, 10);
}

export function isLifeClueActive(clue: CustomerLifeClue, todayPht = phtToday()): boolean {
  if (!clue.relevantUntil || !isValidIsoDate(clue.relevantUntil)) return true;
  return todayPht <= clue.relevantUntil.trim();
}

export function filterActiveLifeClues(
  clues: CustomerLifeClue[] | null | undefined,
  todayPht = phtToday()
): CustomerLifeClue[] {
  if (!Array.isArray(clues)) return [];
  return clues.filter((c) => Boolean(c?.clue?.trim()) && isLifeClueActive(c, todayPht));
}

function defaultRelevantUntil(kind: LifeClueKind, todayPht: string): string | null {
  if (kind === 'gentle_care') return addDaysPht(todayPht, 30);
  if (kind === 'occasion') return addDaysPht(todayPht, 21);
  return null;
}

export function parseDetectedLifeNotes(
  raw: unknown,
  opts: { todayPht?: string; source?: 'chatbot' | 'persona'; maxItems?: number } = {}
): CustomerLifeClue[] {
  if (!Array.isArray(raw)) return [];
  const todayPht = opts.todayPht ?? phtToday();
  const source = opts.source ?? 'chatbot';
  const maxItems = opts.maxItems ?? (source === 'persona' ? 6 : 3);
  const results: CustomerLifeClue[] = [];

  for (const item of raw) {
    if (results.length >= maxItems) break;
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;

    const rawClue = String(r.clue ?? r.note ?? '').trim().slice(0, 180);
    if (!rawClue) continue;

    const rawKind = String(r.kind ?? '').trim().toLowerCase() as LifeClueKind;
    const kind: LifeClueKind | undefined = VALID_LIFE_CLUE_KINDS.has(rawKind) ? rawKind : undefined;

    let clue = rawClue;
    let evidence = String(r.evidence ?? r.quote ?? '').trim().slice(0, 160) || CHAT_SHARED_EVIDENCE;

    if (RAW_SENSITIVE_DETAIL_RE.test(evidence)) {
      evidence = CHAT_SHARED_EVIDENCE;
    }

    if (RAW_SENSITIVE_DETAIL_RE.test(clue)) {
      if (kind === 'gentle_care') {
        clue = GENTLE_CARE_FALLBACK_CLUE;
        evidence = CHAT_SHARED_EVIDENCE;
      } else {
        continue;
      }
    }

    const rawUntil = r.relevantUntil ?? r.relevant_until;
    let relevantUntil: string | null = null;
    if (isValidIsoDate(rawUntil)) {
      relevantUntil = rawUntil.trim();
    } else if (kind && rawUntil !== null) {
      relevantUntil = defaultRelevantUntil(kind, todayPht);
    }

    const entry: CustomerLifeClue = {
      clue,
      evidence,
      source,
      notedAt: isValidIsoDate(r.notedAt) ? r.notedAt.trim() : todayPht,
      relevantUntil,
    };
    if (kind) entry.kind = kind;

    results.push(entry);
  }

  return results;
}

function normalizeForDedupe(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenSet(text: string): Set<string> {
  return new Set(
    normalizeForDedupe(text)
      .split(' ')
      .filter((w) => w.length >= 3)
  );
}

function isSameOrNearDuplicate(a: string, b: string): boolean {
  const normA = normalizeForDedupe(a);
  const normB = normalizeForDedupe(b);
  if (!normA || !normB) return false;
  if (normA === normB) return true;

  const setA = tokenSet(a);
  const setB = tokenSet(b);
  if (setA.size === 0 || setB.size === 0) return false;

  let intersection = 0;
  for (const w of setA) {
    if (setB.has(w)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union > 0 && intersection / union >= 0.65;
}

/**
 * Merges incoming life clues into existing ones, dropping expired notes,
 * deduplicating near-duplicates (updating metadata when matched), and keeping newest first.
 */
export function mergeLifeClues(
  existing: CustomerLifeClue[],
  incoming: CustomerLifeClue[],
  opts: { todayPht?: string; maxItems?: number } = {}
): CustomerLifeClue[] {
  const todayPht = opts.todayPht ?? phtToday();
  const maxItems = opts.maxItems ?? 6;
  const activeExisting = filterActiveLifeClues(existing, todayPht);
  const activeIncoming = filterActiveLifeClues(incoming, todayPht);

  const merged: CustomerLifeClue[] = [];

  const upsertClue = (candidate: CustomerLifeClue, preferFront: boolean) => {
    const idx = merged.findIndex((m) => isSameOrNearDuplicate(m.clue, candidate.clue));
    if (idx >= 0) {
      const prev = merged[idx];
      const updated: CustomerLifeClue = {
        ...prev,
        ...candidate,
        clue: candidate.clue || prev.clue,
        evidence: candidate.evidence || prev.evidence,
        kind: candidate.kind ?? prev.kind,
        notedAt: candidate.notedAt ?? prev.notedAt,
        relevantUntil:
          candidate.relevantUntil !== undefined ? candidate.relevantUntil : prev.relevantUntil,
      };
      merged.splice(idx, 1);
      if (preferFront) merged.unshift(updated);
      else merged.push(updated);
      return;
    }
    if (preferFront) merged.unshift(candidate);
    else merged.push(candidate);
  };

  for (const item of activeExisting) upsertClue(item, false);
  for (const item of activeIncoming) upsertClue(item, true);

  return merged.slice(0, maxItems);
}

export function formatLifeClueForPrompt(clue: CustomerLifeClue): string {
  const prefix = clue.kind ? `[${clue.kind}] ` : '';
  const suffix = clue.relevantUntil ? ` (until ${clue.relevantUntil})` : '';
  return `${prefix}${clue.clue}${suffix}`;
}

export function mergeBuyerNeeds(
  prev: BuyerNeedsMemory,
  rawUpdate: Record<string, unknown> | null | undefined,
  detectedLifeNotes?: CustomerLifeClue[],
  todayPht = phtToday()
): BuyerNeedsMemory {
  const safeUpdate = rawUpdate && typeof rawUpdate === 'object' ? rawUpdate : {};
  const pickStr = (k: Exclude<keyof BuyerNeedsMemory, 'lifeNotes'>, max = 80) => {
    const v = safeUpdate[k];
    if (typeof v === 'string' && v.trim() && v.trim().toLowerCase() !== 'null') {
      return v.trim().slice(0, max);
    }
    return prev[k] ?? null;
  };

  const prevNotes = Array.isArray(prev.lifeNotes) ? prev.lifeNotes : [];
  const nextNotes =
    detectedLifeNotes && detectedLifeNotes.length > 0
      ? mergeLifeClues(prevNotes, detectedLifeNotes, { todayPht, maxItems: 6 })
      : filterActiveLifeClues(prevNotes, todayPht);

  return {
    useCase: pickStr('useCase'),
    householdSize: pickStr('householdSize'),
    stoveType: pickStr('stoveType'),
    budgetRange: pickStr('budgetRange'),
    paymentPreference: pickStr('paymentPreference'),
    recipientType: pickStr('recipientType'),
    notes: pickStr('notes', 200),
    lifeNotes: nextNotes,
  };
}

export async function persistChatbotLifeNotes(
  supabase: SupabaseClient,
  customerId: string | null,
  detectedNotes: CustomerLifeClue[]
): Promise<void> {
  if (!customerId || detectedNotes.length === 0) return;

  const { data: profileRow, error: fetchErr } = await supabase
    .from('customer_profiles')
    .select('life_clues')
    .eq('customer_id', customerId)
    .maybeSingle();

  if (fetchErr || !profileRow) return;

  const existing = Array.isArray(profileRow.life_clues)
    ? (profileRow.life_clues as CustomerLifeClue[])
    : [];
  const merged = mergeLifeClues(existing, detectedNotes, { maxItems: 8 });
  const nowIso = new Date().toISOString();

  await supabase
    .from('customer_profiles')
    .update({
      life_clues: merged,
      updated_at: nowIso,
      needs_refresh: true,
      needs_refresh_reason: 'chatbot_life_notes',
      needs_refresh_at: nowIso,
    })
    .eq('customer_id', customerId);
}
