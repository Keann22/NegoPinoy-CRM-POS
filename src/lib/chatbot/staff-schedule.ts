import type { ChatbotSettings, StaffNonWorkingDay } from '@/types';

const PHT_OFFSET_MS = 8 * 3_600_000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const MAX_CUSTOM_DATES = 120;
const MAX_SCAN_DAYS = 60;
const UPCOMING_WINDOW_DAYS = 14;

const TAGLISH_DAYS = ['Linggo', 'Lunes', 'Martes', 'Miyerkules', 'Huwebes', 'Biyernes', 'Sabado'] as const;
const ENGLISH_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

export interface StaffScheduleConfig {
  offSundays: boolean;
  customDates: StaffNonWorkingDay[];
  offDayEscalationMessage?: string;
}

export interface UpcomingOffDayInfo {
  date: string;
  label: string;
  isHalfDay: boolean;
  hoursLabel: string | null;
  openFrom?: string;
  openUntil?: string;
  resumeDate: string;
  resumeLabelTaglish: string;
  resumeLabelEnglish: string;
}

export interface StaffDayStatus {
  todayPht: string;
  isOffToday: boolean;
  todayReason: string | null;
  isHalfDayToday: boolean;
  todayHoursLabel: string | null;
  todayHalfDayLabel: string | null;
  nextWorkingDate: string;
  nextWorkingLabelTaglish: string;
  nextWorkingLabelEnglish: string;
  upcomingOffDays: UpcomingOffDayInfo[];
}

function isValidRealDate(dateStr: string): boolean {
  if (!DATE_RE.test(dateStr)) return false;
  const parsed = new Date(`${dateStr}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === dateStr;
}

export function parseHmToMinutes(hm: unknown): number | null {
  if (typeof hm !== 'string') return null;
  const m = HM_RE.exec(hm.trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export function formatHm12h(hm: string): string {
  const mins = parseHmToMinutes(hm);
  if (mins === null) return hm;
  const h24 = Math.floor(mins / 60);
  const mm = mins % 60;
  const period = h24 >= 12 ? 'pm' : 'am';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return mm === 0 ? `${h12}${period}` : `${h12}:${String(mm).padStart(2, '0')}${period}`;
}

export function formatHoursRange(openFrom: string, openUntil: string): string {
  return `${formatHm12h(openFrom)}-${formatHm12h(openUntil)}`;
}

export function getPhtMinutesOfDay(nowMs = Date.now()): number {
  const d = new Date(nowMs + PHT_OFFSET_MS);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

export function normalizeStaffNonWorkingDays(raw: unknown): StaffNonWorkingDay[] {
  if (!Array.isArray(raw)) return [];
  const byDate = new Map<string, StaffNonWorkingDay>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const date = typeof r.date === 'string' ? r.date.trim() : '';
    if (!isValidRealDate(date)) continue;
    const label = typeof r.label === 'string' ? r.label.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
    const openFromRaw = typeof r.openFrom === 'string' ? r.openFrom.trim() : '';
    const openUntilRaw = typeof r.openUntil === 'string' ? r.openUntil.trim() : '';
    const fromMin = parseHmToMinutes(openFromRaw);
    const untilMin = parseHmToMinutes(openUntilRaw);
    const entry: StaffNonWorkingDay =
      fromMin !== null && untilMin !== null && fromMin < untilMin
        ? { date, label, openFrom: openFromRaw, openUntil: openUntilRaw }
        : { date, label };
    byDate.set(date, entry);
  }
  return Array.from(byDate.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, MAX_CUSTOM_DATES);
}

export function getStaffScheduleFromSettings(
  settings?: Pick<ChatbotSettings, 'staffOffSundays' | 'staffNonWorkingDays' | 'offDayEscalationMessage'> | null
): StaffScheduleConfig {
  // Backward-compatible guard: unit tests / mocks that omit schedule fields stay deterministic on Sundays.
  if (!settings || (settings.staffOffSundays === undefined && settings.staffNonWorkingDays === undefined)) {
    return { offSundays: false, customDates: [], offDayEscalationMessage: '' };
  }
  return {
    offSundays: Boolean(settings.staffOffSundays),
    customDates: normalizeStaffNonWorkingDays(settings.staffNonWorkingDays),
    offDayEscalationMessage:
      typeof settings.offDayEscalationMessage === 'string' ? settings.offDayEscalationMessage.trim() : '',
  };
}

export function getPhtDateString(nowMs = Date.now()): string {
  return new Date(nowMs + PHT_OFFSET_MS).toISOString().slice(0, 10);
}

export function getPhtDayOfWeek(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function addPhtCalendarDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export function formatDateTaglish(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return `${TAGLISH_DAYS[dt.getUTCDay()]}, ${SHORT_MONTHS[dt.getUTCMonth()]} ${dt.getUTCDate()}`;
}

export function formatDateEnglish(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return `${ENGLISH_DAYS[dt.getUTCDay()]}, ${SHORT_MONTHS[dt.getUTCMonth()]} ${dt.getUTCDate()}`;
}

export function getHalfDayEntry(dateStr: string, schedule: StaffScheduleConfig): StaffNonWorkingDay | null {
  const custom = schedule.customDates.find((entry) => entry.date === dateStr);
  if (!custom?.openFrom || !custom?.openUntil) return null;
  const fromMin = parseHmToMinutes(custom.openFrom);
  const untilMin = parseHmToMinutes(custom.openUntil);
  return fromMin !== null && untilMin !== null && fromMin < untilMin ? custom : null;
}

export function getOffDayReason(dateStr: string, schedule: StaffScheduleConfig): string | null {
  const custom = schedule.customDates.find((entry) => entry.date === dateStr);
  const isSunday = getPhtDayOfWeek(dateStr) === 0;
  if (custom) {
    if (getHalfDayEntry(dateStr, schedule)) return null;
    return custom.label || (isSunday ? 'Sunday' : 'Holiday / No Work');
  }
  if (schedule.offSundays && isSunday) return 'Sunday';
  return null;
}

export function isStaffOffDate(dateStr: string, schedule: StaffScheduleConfig): boolean {
  return getOffDayReason(dateStr, schedule) !== null;
}

export function isStaffOffAt(nowMs: number, schedule: StaffScheduleConfig): boolean {
  const todayPht = getPhtDateString(nowMs);
  if (isStaffOffDate(todayPht, schedule)) return true;
  const halfDay = getHalfDayEntry(todayPht, schedule);
  if (!halfDay?.openUntil) return false;
  const untilMin = parseHmToMinutes(halfDay.openUntil);
  return untilMin !== null && getPhtMinutesOfDay(nowMs) >= untilMin;
}

export function findNextWorkingDate(
  fromDateStr: string,
  schedule: StaffScheduleConfig,
  opts?: { strictAfter?: boolean }
): string {
  let cursor = opts?.strictAfter ? addPhtCalendarDays(fromDateStr, 1) : fromDateStr;
  for (let i = 0; i < MAX_SCAN_DAYS; i++) {
    if (!isStaffOffDate(cursor, schedule)) return cursor;
    cursor = addPhtCalendarDays(cursor, 1);
  }
  return cursor;
}

export function resolveStaffDayStatus(schedule: StaffScheduleConfig, nowMs = Date.now()): StaffDayStatus {
  const todayPht = getPhtDateString(nowMs);
  const fullOffReason = getOffDayReason(todayPht, schedule);
  const halfDay = fullOffReason ? null : getHalfDayEntry(todayPht, schedule);
  const isHalfDayToday = Boolean(halfDay);
  const todayHoursLabel = halfDay ? formatHoursRange(halfDay.openFrom!, halfDay.openUntil!) : null;
  const todayHalfDayLabel = halfDay ? halfDay.label || null : null;
  const afterHalfDayCutoff = Boolean(halfDay && getPhtMinutesOfDay(nowMs) >= parseHmToMinutes(halfDay.openUntil!)!);

  const isOffToday = Boolean(fullOffReason) || afterHalfDayCutoff;
  const todayReason = fullOffReason ?? (afterHalfDayCutoff ? halfDay!.label || 'Half-Day' : null);
  const nextWorkingDate = isOffToday ? findNextWorkingDate(todayPht, schedule, { strictAfter: true }) : todayPht;
  const windowEnd = addPhtCalendarDays(todayPht, UPCOMING_WINDOW_DAYS);

  const upcomingOffDays: UpcomingOffDayInfo[] = schedule.customDates
    .filter((entry) => entry.date >= todayPht && entry.date <= windowEnd)
    .map((entry) => {
      const entryHalf = getHalfDayEntry(entry.date, schedule);
      const resumeDate = findNextWorkingDate(entry.date, schedule, { strictAfter: true });
      return {
        date: entry.date,
        label: entry.label || (entryHalf ? 'Half-Day' : 'Holiday / No Work'),
        isHalfDay: Boolean(entryHalf),
        hoursLabel: entryHalf ? formatHoursRange(entryHalf.openFrom!, entryHalf.openUntil!) : null,
        ...(entryHalf ? { openFrom: entryHalf.openFrom, openUntil: entryHalf.openUntil } : {}),
        resumeDate,
        resumeLabelTaglish: formatDateTaglish(resumeDate),
        resumeLabelEnglish: formatDateEnglish(resumeDate),
      };
    });

  return {
    todayPht,
    isOffToday,
    todayReason,
    isHalfDayToday,
    todayHoursLabel,
    todayHalfDayLabel,
    nextWorkingDate,
    nextWorkingLabelTaglish: formatDateTaglish(nextWorkingDate),
    nextWorkingLabelEnglish: formatDateEnglish(nextWorkingDate),
    upcomingOffDays,
  };
}

function buildReturnPhrase(status: StaffDayStatus): string {
  const isTomorrow = status.nextWorkingDate === addPhtCalendarDays(status.todayPht, 1);
  return isTomorrow
    ? `bukas, ${status.nextWorkingLabelTaglish} (8am-5pm)`
    : `pagbalik namin sa ${status.nextWorkingLabelTaglish} (8am-5pm)`;
}

function halfDayLabelPart(status: StaffDayStatus): string {
  return status.todayHalfDayLabel
    ? `${status.todayHalfDayLabel}, ${status.todayHoursLabel}`
    : status.todayHoursLabel || 'half-day';
}

function reasonLabelTaglish(status: StaffDayStatus): string {
  if (status.isHalfDayToday) {
    return status.todayHalfDayLabel
      ? `${status.todayHalfDayLabel}, half-day ${status.todayHoursLabel}`
      : `half-day ${status.todayHoursLabel}`;
  }
  if (!status.todayReason || status.todayReason === 'Holiday / No Work') return 'non-working day';
  return status.todayReason === 'Sunday' ? 'Linggo' : status.todayReason;
}

function formatUpcomingItem(d: UpcomingOffDayInfo): string {
  return d.isHalfDay
    ? `${d.date} (${formatDateEnglish(d.date)}: ${d.label}, HALF-DAY ${d.hoursLabel} only, resumes ${d.resumeLabelEnglish})`
    : `${d.date} (${formatDateEnglish(d.date)}: ${d.label}, CLOSED, resumes ${d.resumeLabelEnglish})`;
}

export function buildOffDayEscalationHoldingMessage(
  schedule: StaffScheduleConfig,
  nowMs = Date.now()
): string | null {
  const status = resolveStaffDayStatus(schedule, nowMs);
  if (!status.isOffToday) return null;

  const customTemplate = (schedule.offDayEscalationMessage || '').trim();
  if (customTemplate) {
    return customTemplate
      .replace(/\{resume_date\}/gi, status.nextWorkingLabelTaglish)
      .replace(/\{reason\}/gi, reasonLabelTaglish(status));
  }

  const returnPhrase = buildReturnPhrase(status);
  if (status.isHalfDayToday) {
    return `Hello po! Half-day lang po kami ngayon (${halfDayLabelPart(status)}) at sarado na po ang aming office at warehouse. Ipinasa ko na po ang inyong message sa aming sales team at babalikan po kayo ${returnPhrase}. Salamat po sa pasensya!`;
  }
  if (status.todayReason === 'Sunday') {
    return `Hello po! Sarado po ang aming office at warehouse tuwing Linggo. Ipinasa ko na po ang inyong message sa aming sales team at babalikan po kayo ${returnPhrase}. Salamat po sa pasensya!`;
  }
  if (status.todayReason && status.todayReason !== 'Holiday / No Work') {
    return `Hello po! Sarado po ang aming office at warehouse ngayon (${status.todayReason}). Ipinasa ko na po ang inyong message sa aming sales team at babalikan po kayo ${returnPhrase}. Salamat po sa pasensya!`;
  }
  return `Hello po! Sarado po ang aming office at warehouse ngayon. Ipinasa ko na po ang inyong message sa aming sales team at babalikan po kayo ${returnPhrase}. Salamat po sa pasensya!`;
}

export function buildOffDayReturnSuffix(
  schedule: StaffScheduleConfig,
  nowMs = Date.now()
): string | null {
  const status = resolveStaffDayStatus(schedule, nowMs);
  if (!status.isOffToday) return null;
  const returnPhrase = buildReturnPhrase(status);
  if (status.isHalfDayToday) {
    return `Half-day lang po kami ngayon (${halfDayLabelPart(status)}), kaya ${returnPhrase} po ito maaasikaso ng aming team.`;
  }
  return `Sarado po ang office ngayon (${reasonLabelTaglish(status)}), kaya ${returnPhrase} po ito maaasikaso ng aming team.`;
}

export function formatStaffScheduleForPrompt(
  schedule: StaffScheduleConfig,
  nowMs = Date.now()
): string | null {
  const status = resolveStaffDayStatus(schedule, nowMs);
  const upcomingOutsideToday = status.upcomingOffDays.filter((d) => d.date > status.todayPht);

  if (status.isOffToday) {
    const statusLine = status.isHalfDayToday
      ? `- Today (${status.todayPht}, ${formatDateEnglish(status.todayPht)}): CLOSED for the rest of the day after half-day hours (${halfDayLabelPart(status)}).`
      : `- Today (${status.todayPht}, ${formatDateEnglish(status.todayPht)}): CLOSED / NON-WORKING DAY (${status.todayReason}).`;
    const lines = [
      '=== OFFICE & STAFF SCHEDULE (IMPORTANT) ===',
      statusLine,
      '- No live sales agents, no walk-in/Lalamove pick-up, and no packing/ship-out for the rest of today.',
      `- Office & warehouse resume on: ${status.nextWorkingLabelEnglish} (${status.nextWorkingLabelTaglish}), 8am-5pm.`,
    ];
    if (upcomingOutsideToday.length > 0) {
      lines.push(`- Additional upcoming schedule changes: ${upcomingOutsideToday.map(formatUpcomingItem).join('; ')}.`);
    }
    lines.push(
      '- Keep answering product prices, specs, FAQs, recommendations, and order-intake warmly as usual (no need to force a closure note on simple price/product replies).',
      `- Whenever the customer asks about office hours, calls/video calls, walk-in/Lalamove pick-up, shipping/processing timing, places/confirms an order, or needs the sales team to check/confirm something, mention that the office/warehouse is closed today and resumes on ${status.nextWorkingLabelTaglish} (8am-5pm). Never say "Sandali lang po" or imply staff will reply or ship today.`
    );
    return lines.join('\n');
  }

  if (status.isHalfDayToday) {
    const todayEntry = getHalfDayEntry(status.todayPht, schedule)!;
    const closeTimeLabel = formatHm12h(todayEntry.openUntil!);
    const resumeAfterHalfDay = findNextWorkingDate(status.todayPht, schedule, { strictAfter: true });
    const lines = [
      '=== OFFICE & STAFF SCHEDULE (IMPORTANT) ===',
      `- Today (${status.todayPht}, ${formatDateEnglish(status.todayPht)}): HALF-DAY ONLY (${status.todayHoursLabel}${status.todayHalfDayLabel ? ` — ${status.todayHalfDayLabel}` : ''}).`,
      `- Office, warehouse, walk-in/Lalamove pick-up, and live sales team close at ${closeTimeLabel} today.`,
      `- After closing, operations resume on ${formatDateEnglish(resumeAfterHalfDay)} (${formatDateTaglish(resumeAfterHalfDay)}), 8am-5pm.`,
    ];
    if (upcomingOutsideToday.length > 0) {
      lines.push(`- Upcoming schedule changes: ${upcomingOutsideToday.map(formatUpcomingItem).join('; ')}.`);
    }
    lines.push(
      `- Mention today's half-day hours (${status.todayHoursLabel}) and next resume date (${formatDateTaglish(resumeAfterHalfDay)}) whenever the customer asks about office hours, calls, walk-in/Lalamove pick-up, or shipping/processing timing.`
    );
    return lines.join('\n');
  }

  if (status.upcomingOffDays.length > 0) {
    return [
      '=== OFFICE & STAFF SCHEDULE ===',
      `- Today (${status.todayPht}, ${formatDateEnglish(status.todayPht)}): OPEN (regular Mon-Sat 8am-5pm).`,
      `- Upcoming closed / half-day dates: ${status.upcomingOffDays.map(formatUpcomingItem).join('; ')}.`,
      '- Mention these dates if the customer asks about walk-in/Lalamove pick-up, calls, or shipping/processing timing around those dates.',
    ].join('\n');
  }

  return null;
}

export function formatStaffScheduleForChecker(
  schedule: StaffScheduleConfig,
  nowMs = Date.now()
): string | null {
  const status = resolveStaffDayStatus(schedule, nowMs);
  if (!status.isOffToday && !status.isHalfDayToday && status.upcomingOffDays.length === 0) return null;

  const parts: string[] = [];
  if (status.isOffToday) {
    parts.push(
      status.isHalfDayToday
        ? `Today ${status.todayPht} (${formatDateEnglish(status.todayPht)}) is CLOSED after half-day (${halfDayLabelPart(status)}); office/warehouse resume ${status.nextWorkingLabelEnglish} (${status.nextWorkingLabelTaglish}) 8am-5pm.`
        : `Today ${status.todayPht} (${formatDateEnglish(status.todayPht)}) is CLOSED (${status.todayReason}); office/warehouse resume ${status.nextWorkingLabelEnglish} (${status.nextWorkingLabelTaglish}) 8am-5pm.`
    );
  } else if (status.isHalfDayToday) {
    const resumeAfter = findNextWorkingDate(status.todayPht, schedule, { strictAfter: true });
    parts.push(
      `Today ${status.todayPht} (${formatDateEnglish(status.todayPht)}) is HALF-DAY ONLY (${halfDayLabelPart(status)}); resumes ${formatDateEnglish(resumeAfter)} (${formatDateTaglish(resumeAfter)}) 8am-5pm.`
    );
  } else {
    parts.push(`Today ${status.todayPht} (${formatDateEnglish(status.todayPht)}) is OPEN (8am-5pm).`);
  }

  const upcoming = status.upcomingOffDays.filter((d) => d.date > status.todayPht);
  if (upcoming.length > 0) {
    parts.push(
      `Upcoming schedule changes: ${upcoming.map((d) => (d.isHalfDay ? `${d.date} (${d.label}, HALF-DAY ${d.hoursLabel}, resumes ${d.resumeLabelEnglish})` : `${d.date} (${d.label}, CLOSED, resumes ${d.resumeLabelEnglish})`)).join('; ')}.`
    );
  }
  return parts.join(' ');
}
