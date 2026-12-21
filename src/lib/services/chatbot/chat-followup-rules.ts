import type { ChatFollowupReason, ChatFollowupStage } from '@/types/chat-followups.types';

/**
 * Option A 3-stage follow-up timing inside Facebook's 24-hour window:
 * - Never between 9 PM and 8 AM (PHT).
 * - Stage 1: ~2h (high-intent) / ~3h (standard) check-in.
 * - Stage 2: ~10h (high-intent) / ~20h (standard) tailored product recommendation.
 * - Stage 3: ~21.5h, HIGH-INTENT ONLY (ready/deciding/budget), >= 6h after Stage 2.
 */

export const WINDOW_MS = 24 * 3600_000;
const MIN_LEFT_MS = 45 * 60_000;
const STAGE2_MIN_GAP_MS = 4 * 3600_000;
const STAGE3_MIN_GAP_MS = 6 * 3600_000;
const DAY_START_H = 8;
const DAY_END_H = 21;
const EVENING_SLOT_MIN = 20 * 60 + 30; // 8:30 PM PHT

export const HIGH_INTENT_REASONS: ReadonlySet<ChatFollowupReason> = new Set(['ready', 'deciding', 'budget']);

export function isHighIntentReason(reason: ChatFollowupReason | null | undefined): boolean {
  return Boolean(reason && HIGH_INTENT_REASONS.has(reason));
}

const PHT_MS = 8 * 3600_000;
const phtMinutesOfDay = (ms: number) => {
  const d = new Date(ms + PHT_MS);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};

/** UTC ms of hh:mm PHT on the PHT calendar day of `ms` (dayOffset days later). */
function phtTimeOnDay(ms: number, minutes: number, dayOffset = 0): number {
  const d = new Date(ms + PHT_MS);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + dayOffset) - PHT_MS + minutes * 60_000;
}

const isNight = (ms: number) => {
  const m = phtMinutesOfDay(ms);
  return m < DAY_START_H * 60 || m >= DAY_END_H * 60;
};

function nextMorningPht(ms: number): number {
  return phtMinutesOfDay(ms) < DAY_START_H * 60
    ? phtTimeOnDay(ms, DAY_START_H * 60)
    : phtTimeOnDay(ms, DAY_START_H * 60, 1);
}

function eveningBeforePht(ms: number): number {
  return phtMinutesOfDay(ms) >= DAY_END_H * 60
    ? phtTimeOnDay(ms, EVENING_SLOT_MIN)
    : phtTimeOnDay(ms, EVENING_SLOT_MIN, -1);
}

function stageDelayMs(stage: ChatFollowupStage, reason?: ChatFollowupReason): number {
  const highIntent = isHighIntentReason(reason);
  if (stage === 1) return (highIntent ? 2 : 3) * 3600_000;
  if (stage === 2) return (highIntent ? 10 : 20) * 3600_000;
  return 21.5 * 3600_000;
}

/**
 * When `stage` is due, shifted out of 9 PM–8 AM PHT; null if it cannot fit safely
 * inside the 24h window or violates minimum spacing after the previous stage.
 */
export function followupDueAt(
  stage: ChatFollowupStage,
  customerLastMs: number,
  opts: { reason?: ChatFollowupReason; prevStageAtMs?: number | null } = {}
): number | null {
  if (stage === 3 && !isHighIntentReason(opts.reason)) return null;

  const closes = customerLastMs + WINDOW_MS;
  let due = customerLastMs + stageDelayMs(stage, opts.reason);

  if (stage === 1) {
    if (isNight(due)) due = nextMorningPht(due);
    return closes - due >= MIN_LEFT_MS ? due : null;
  }

  if (stage === 2) {
    const s1 = opts.prevStageAtMs ?? followupDueAt(1, customerLastMs, { reason: opts.reason });
    const minStage2 = s1 != null ? s1 + STAGE2_MIN_GAP_MS : 0;
    if (isNight(due)) {
      const morning = nextMorningPht(due);
      const evening = eveningBeforePht(due);
      due = evening >= minStage2 ? evening : morning;
    }
    if (due < minStage2) {
      due = isNight(minStage2) ? nextMorningPht(minStage2) : minStage2;
    }
    if (due < minStage2 || isNight(due)) return null;
    return closes - due >= MIN_LEFT_MS ? due : null;
  }

  // Stage 3: high-intent only, >= 6h after Stage 2
  const s2 = opts.prevStageAtMs ?? followupDueAt(2, customerLastMs, { reason: opts.reason });
  if (s2 == null) return null;
  const minStage3 = s2 + STAGE3_MIN_GAP_MS;

  if (isNight(due)) {
    const morning = nextMorningPht(due);
    const evening = eveningBeforePht(due);
    due = evening >= minStage3 ? evening : morning;
  } else if (due < minStage3) {
    if (!isNight(minStage3)) {
      due = minStage3;
    } else {
      due = nextMorningPht(minStage3);
    }
  }

  if (due < minStage3 || isNight(due)) return null;
  return closes - due >= MIN_LEFT_MS ? due : null;
}

const STOPPED_STATUSES = new Set(['sending', 'skipped', 'not_needed', 'ordered', 'replied']);

export function isFollowupSeriesClosed(
  existingStages: Array<{ stage: ChatFollowupStage; status: string }>,
  stage3Enabled: boolean
): boolean {
  if (existingStages.some((r) => STOPPED_STATUSES.has(r.status))) return true;
  if (existingStages.some((r) => r.stage === 3)) return true;
  if (!stage3Enabled && existingStages.some((r) => r.stage === 2)) return true;
  return false;
}

export function nextFollowupStage(
  existingStages: Array<{ stage: ChatFollowupStage; status: string; due_at?: string; sent_at?: string | null }>,
  reason: ChatFollowupReason,
  stage3Enabled: boolean
): { stage: ChatFollowupStage; prevStageAtMs: number | null } | null {
  if (existingStages.some((r) => STOPPED_STATUSES.has(r.status))) return null;
  const s1 = existingStages.find((r) => r.stage === 1);
  if (!s1) return { stage: 1, prevStageAtMs: null };

  const s2 = existingStages.find((r) => r.stage === 2);
  if (!s2) {
    const s1Ref = s1.sent_at || s1.due_at;
    return { stage: 2, prevStageAtMs: s1Ref ? new Date(s1Ref).getTime() : null };
  }

  if (!stage3Enabled || !isHighIntentReason(reason)) return null;
  const s3 = existingStages.find((r) => r.stage === 3);
  if (s3) return null;
  const s2Ref = s2.sent_at || s2.due_at;
  return { stage: 3, prevStageAtMs: s2Ref ? new Date(s2Ref).getTime() : null };
}

const COMPLAINT_RE = /\b(sira|nasira|basag|damaged?|defect|refund|ibalik|isauli|reklamo|complain|kulang|mali (ang|yung) (item|dumating|binigay)|wrong item|hindi gumagana|di gumagana|scam|niloko)\b/i;
const DECLINED_OR_BOUGHT_ELSEWHERE_RE = /\b(naka-?order na|nka ?order na|nakabili na|nkabili na|bumili na (?:po )?(?:ako|kami)|bought (?:one |it )?elsewhere|found one already|pass muna|hindi na muna|di na muna|wag na muna|huwag na muna|cancel na lang|never ?mind|no thanks|hindi na po|di na po kailangan)\b/i;
const READY_RE = /\b(kukunin ko|kunin ko|sige po? (order|kunin)|pa-?mine|mine po|order (ko|na)|paano (mag-?order|umorder)|how (to|do i) order|reserve|ireserve)\b/i;
const BUDGET_RE = /\b(mahal|ipon|mag-?iipon|budget|wala pa (pong |akong )?(pera|pambayad)|sa sahod|pag may pera|sweldo)\b/i;
const THINKING_RE = /\b(pag-?iisipan|isip(in)? ko muna|tanong(in)? ko (muna )?(si |kay |ang |sa )?(asawa|mister|misis|hubby|husband|wife|anak)|paalam (ko )?muna|pm (na )?(lang|lng|nalang|nlang)|balikan|babalikan|next (week|month))\b/i;
const DECIDING_RE = /\b(alin|which|ano (po )?(ang )?(maganda|mas maganda|recommend)|difference|pinagkaiba|compare|or (the|yung))\b/i;
const ASKED_RE = /(\bhm\b|\bhow much\b|magkano|mgkano|mgkno|price|presyo|avail|available|size|sukat|cm\b|kg\b|kilo|liters?|installment|hulog|hulugan|lay-?away|down ?payment|\bdp\b|\bcod\b|stock|meron po|may .+ po ba)/i;

// Already ordering or ordered: sales handle it; a sales follow-up would nag (dry run 2026-12-01).
const ORDER_DETAILS_RE = /((\+?63|0)9\d{2}[\s.-]?\d{3}[\s.-]?\d{4}|\b(brgy|barangay|purok|sitio|subd|blk|street|st\.|city|province)\b|\bcod:)/i;
const AFTER_ORDER_RE = /\b(received|recieve|nareceive|na-?receive|natanggap|dumating na|tracking|kailan (po )?(darating|dating|ipapadala)|update (po )?(sa|ng) order|yung order ko)\b/i;
const PAGE_CONFIRMED_RE = /(\bnoted po\b|invoice|naka-?order|order (is )?confirmed|d e t a i l s|\bcod:|\btotal\b|#\s?[0-9a-f]{6,8}\b|naipadala|shipped|tracking)/i;

/**
 * Why a follow-up fits this chat, or null: no buying interest, a complaint, or the customer
 * is already ordering / has ordered.
 */
export function followupReason(customerMessages: string[], pageMessages: string[] = []): ChatFollowupReason | null {
  const text = customerMessages.join('\n');
  if (!text.trim() || COMPLAINT_RE.test(text)) return null;
  if (DECLINED_OR_BOUGHT_ELSEWHERE_RE.test(text)) return null;
  if (ORDER_DETAILS_RE.test(text) || AFTER_ORDER_RE.test(text) || PAGE_CONFIRMED_RE.test(pageMessages.join('\n'))) return null;
  if (READY_RE.test(text)) return 'ready';
  if (BUDGET_RE.test(text)) return 'budget';
  if (THINKING_RE.test(text)) return 'thinking';
  if (DECIDING_RE.test(text)) return 'deciding';
  if (ASKED_RE.test(text)) return 'asked';
  return null;
}

/** Meta inbox names that don't share a first + last name with the staff account (owner confirmed). */
const META_AGENT_ALIASES: Record<string, string> = {
  'jhey em': 'jan marie sabado',
  '제이엠': 'jan marie sabado',
  'cza ri na': 'czarina suyat',
  'czrn almnd syt': 'czarina suyat',
  'czrn syt': 'czarina suyat',
  'czarina syt': 'czarina suyat',
};

const tokens = (s: string) => s.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter((w) => w.length >= 2);

/**
 * Meta's assignee ("Jessa Dalangin - Vergara") -> the staff person whose first AND last name
 * both appear in it ("Jessa Vergara"). No match -> null (the follow-up goes to every sales agent).
 */
export function matchMetaAgent<T extends { name: string }>(metaName: string | null, people: T[]): T | null {
  if (!metaName) return null;
  const alias = META_AGENT_ALIASES[metaName.trim().toLowerCase()];
  if (alias) {
    const hit = people.filter((p) => p.name.trim().toLowerCase() === alias);
    if (hit.length === 1) return hit[0];
  }
  const meta = new Set(tokens(metaName));
  const hits = people.filter((p) => {
    const t = tokens(p.name);
    return t.length >= 2 && meta.has(t[0]) && meta.has(t[t.length - 1]);
  });
  return hits.length === 1 ? hits[0] : null;
}
