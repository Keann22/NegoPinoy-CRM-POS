import type { ChatFollowupReason, ChatFollowupStage } from '@/types/chat-followups.types';

/**
 * When and for whom a follow-up is due (owner decisions, 2026-12-01):
 * - Facebook allows promo messages only within 24 h of the customer's LAST message.
 * - Two follow-ups after the customer goes quiet: ~3 h (gentle check-in) and ~21 h
 *   (last nudge before the window closes). Never between 9 PM and 8 AM (PHT).
 * - Only customers who showed buying interest; never complaints. No urgency in drafts.
 */

export const WINDOW_MS = 24 * 3600_000;
const STAGE_DELAY_MS: Record<ChatFollowupStage, number> = { 1: 3 * 3600_000, 2: 21 * 3600_000 };
/** A follow-up later than this before the window closes may not get sent in time. */
const MIN_LEFT_MS = 45 * 60_000;
const DAY_START_H = 8;
const DAY_END_H = 21;
const EVENING_SLOT_MIN = 20 * 60 + 30; // 8:30 PM: an early-morning last nudge moves back here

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

/**
 * When the stage is due, moved out of the night; null when it can't fit in the window.
 * Stage 1 moves forward to 8 AM. Stage 2 moves back to 8:30 PM the evening before
 * (if it's still well after stage 1), else forward to 8 AM.
 */
export function followupDueAt(stage: ChatFollowupStage, customerLastMs: number): number | null {
  const closes = customerLastMs + WINDOW_MS;
  let due = customerLastMs + STAGE_DELAY_MS[stage];
  if (isNight(due)) {
    const morning = phtMinutesOfDay(due) < DAY_START_H * 60 ? phtTimeOnDay(due, DAY_START_H * 60) : phtTimeOnDay(due, DAY_START_H * 60, 1);
    if (stage === 1) {
      due = morning;
    } else {
      const eveningBefore = phtMinutesOfDay(due) >= DAY_END_H * 60
        ? phtTimeOnDay(due, EVENING_SLOT_MIN)
        : phtTimeOnDay(due, EVENING_SLOT_MIN, -1);
      const stage1 = followupDueAt(1, customerLastMs);
      due = stage1 != null && eveningBefore >= stage1 + 4 * 3600_000 ? eveningBefore : morning;
    }
  }
  return closes - due >= MIN_LEFT_MS ? due : null;
}

const COMPLAINT_RE = /\b(sira|nasira|basag|damaged?|defect|refund|ibalik|isauli|reklamo|complain|kulang|mali (ang|yung) (item|dumating|binigay)|wrong item|hindi gumagana|di gumagana|scam|niloko)\b/i;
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
 * is already ordering / has ordered (sent their details, asks about delivery, or our page
 * confirmed the order).
 */
export function followupReason(customerMessages: string[], pageMessages: string[] = []): ChatFollowupReason | null {
  const text = customerMessages.join('\n');
  if (!text.trim() || COMPLAINT_RE.test(text)) return null;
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
  'jhey em': 'jan marie sabado', // owner, 2026-12-01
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
