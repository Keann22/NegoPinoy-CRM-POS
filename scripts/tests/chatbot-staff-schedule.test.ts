/**
 * Zero-DB, zero-LLM tests for Sales Chatbot Staff Non-Working Days & Holiday Schedule.
 * Run: npx tsx scripts/tests/chatbot-staff-schedule.test.ts
 */
import assert from 'node:assert/strict';
import type { ChatbotSettings, PendingHandoff } from '../../src/types';
import {
  buildOffDayEscalationHoldingMessage,
  buildOffDayReturnSuffix,
  findNextWorkingDate,
  formatDateEnglish,
  formatDateTaglish,
  formatStaffScheduleForChecker,
  formatStaffScheduleForPrompt,
  getHalfDayEntry,
  getOffDayReason,
  getStaffScheduleFromSettings,
  isStaffOffAt,
  isStaffOffDate,
  normalizeStaffNonWorkingDays,
  resolveStaffDayStatus,
  type StaffScheduleConfig,
} from '../../src/lib/chatbot/staff-schedule';
import {
  activeHandoverAlerts,
  computeNoOrderAgentDueAt,
  computeNoOrderOwnerDueAt,
  shiftMinutesBetween,
} from '../../src/lib/chatbot/handover-watch-clock';
import { shouldAlertOwnerForStuckHardCard } from '../../src/lib/services/chatbot/chatbot-tier2-safety';
import {
  assuranceLineForCopilotAction,
  buildPendingReassuranceLine,
  pickHardEscalationMessage,
  pickSoftEscalationMessage,
} from '../../src/lib/services/chatbot/chatbot-assurance-lines';
import { buildChatbotPromptParts } from '../../src/lib/services/chatbot/chatbot-persona-prompt';
import { buildCheckerPromptParts } from '../../src/lib/services/chatbot/chatbot-answer-checker-prompt';
import { runChatbotAnswerRules } from '../../src/lib/services/chatbot/chatbot-answer-rules';
import { DEFAULT_ESCALATION_HANDOFF_MESSAGE } from '../../src/lib/services/chatbot/chatbot-escalation-handoff';

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

function makeSettings(overrides: Partial<ChatbotSettings> = {}): ChatbotSettings {
  return {
    id: 1,
    autoSendEnabled: true,
    shadowScanEnabled: true,
    onlyAfterMetaTransfer: true,
    quietWindowSeconds: 30,
    humanPauseHours: 12,
    maxDailyAiCalls: 1200,
    lastAutoScanAt: null,
    preorderLeadTimeNote: 'Available po! Usually 2-3 days processing bago ma-ship.',
    storePolicyPrompt: 'COD nationwide via SPX Express.',
    personaName: 'Negosyanteng Pinoy',
    defaultHonorific: "Ma'am/Sir",
    personaVoicePrompt: 'Warm, helpful Taglish.',
    probingStyle: 'smart_hybrid',
    maxQuestionsPerTurn: 2,
    probingPlaybooks: [],
    exampleDialogues: [],
    escalationHandoffSendEnabled: true,
    escalationHandoffMessage: DEFAULT_ESCALATION_HANDOFF_MESSAGE,
    escalationTelegramEnabled: false,
    escalateDraftOnlyTopics: false,
    commentAiEnabled: true,
    commentAutoReplyPublic: false,
    commentAutoSendPm: false,
    commentMinConfidence: 0.8,
    followupAutoSendEnabled: false,
    followupStage3Enabled: true,
    followupIncludeProductPhoto: true,
    shopLinksEnabled: true,
    shopAutoCreateSukiCod: false,
    shopBaseUrl: null,
    answerCheckerMode: 'enforce',
    answerCheckerDailyCap: 600,
    staffOffSundays: true,
    staffNonWorkingDays: [
      { date: '2026-12-24', label: 'Christmas Eve' },
      { date: '2026-12-25', label: 'Christmas Day' },
    ],
    offDayEscalationMessage: '',
    updatedAt: '2026-12-23T00:00:00Z',
    updatedByName: 'Owner',
    ...overrides,
  };
}

check('normalizeStaffNonWorkingDays: validates real dates, deduplicates, sorts, and trims labels', () => {
  const normalized = normalizeStaffNonWorkingDays([
    { date: '2026-12-25', label: '  Christmas   Day  ' },
    { date: '2026-02-30', label: 'Impossible Date' },
    { date: 'not-a-date', label: 'Invalid' },
    { date: '2026-12-24', label: 'First Eve' },
    { date: '2026-12-24', label: 'Christmas Eve' },
    null,
  ]);
  assert.deepEqual(normalized, [
    { date: '2026-12-24', label: 'Christmas Eve' },
    { date: '2026-12-25', label: 'Christmas Day' },
  ]);
});

check('getStaffScheduleFromSettings: stays disabled when fields omitted for legacy mock safety', () => {
  const legacy = getStaffScheduleFromSettings({
    staffOffSundays: undefined,
    staffNonWorkingDays: undefined,
  });
  assert.equal(legacy.offSundays, false);
  assert.deepEqual(legacy.customDates, []);
  assert.equal(isStaffOffDate('2026-12-27', legacy), false);
});

check('isStaffOffDate & findNextWorkingDate: handles Sundays, multi-day holidays, and Sat+Sun spans', () => {
  const schedule: StaffScheduleConfig = {
    offSundays: true,
    customDates: [
      { date: '2026-12-24', label: 'Christmas Eve' },
      { date: '2026-12-25', label: 'Christmas Day' },
      { date: '2026-12-26', label: 'Year-End Break' },
    ],
  };

  assert.equal(isStaffOffDate('2026-12-23', schedule), false); // Wed
  assert.equal(isStaffOffDate('2026-12-24', schedule), true); // Thu
  assert.equal(isStaffOffDate('2026-12-27', schedule), true); // Sun (auto)
  assert.equal(getOffDayReason('2026-12-27', schedule), 'Sunday');
  assert.equal(getOffDayReason('2026-12-24', schedule), 'Christmas Eve');

  // Thu Dec 24 -> skips Dec 25, Dec 26, Sun Dec 27 -> Mon Dec 28
  assert.equal(findNextWorkingDate('2026-12-24', schedule, { strictAfter: true }), '2026-12-28');
  assert.equal(formatDateTaglish('2026-12-28'), 'Lunes, Dec 28');
  assert.equal(formatDateEnglish('2026-12-28'), 'Monday, Dec 28');

  // With offSundays=false, Sunday Dec 27 is working
  const noAutoSun: StaffScheduleConfig = { ...schedule, offSundays: false };
  assert.equal(isStaffOffDate('2026-12-27', noAutoSun), false);
  assert.equal(findNextWorkingDate('2026-12-24', noAutoSun, { strictAfter: true }), '2026-12-27');
});

check('resolveStaffDayStatus: surfaces upcoming custom off-days within 14 days', () => {
  const schedule: StaffScheduleConfig = {
    offSundays: true,
    customDates: [
      { date: '2026-12-25', label: 'Christmas Day' },
      { date: '2027-01-20', label: 'Far Future Holiday' },
    ],
  };
  const status = resolveStaffDayStatus(schedule, new Date('2026-12-23T10:00:00+08:00').getTime());
  assert.equal(status.isOffToday, false);
  assert.equal(status.upcomingOffDays.length, 1);
  assert.equal(status.upcomingOffDays[0].date, '2026-12-25');
  assert.equal(status.upcomingOffDays[0].resumeDate, '2026-12-26');
});

check('off-day holding messages & assurance lines: Sunday, holiday, unlabeled, custom template, working day', () => {
  const baseSchedule: StaffScheduleConfig = {
    offSundays: true,
    customDates: [
      { date: '2026-12-24', label: 'Christmas Eve' },
      { date: '2026-12-25', label: 'Christmas Day' },
      { date: '2026-12-29', label: '' },
    ],
  };

  // Working day Wed Dec 23 -> null
  assert.equal(buildOffDayEscalationHoldingMessage(baseSchedule, new Date('2026-12-23T10:00:00+08:00').getTime()), null);
  assert.equal(buildOffDayReturnSuffix(baseSchedule, new Date('2026-12-23T10:00:00+08:00').getTime()), null);

  // Sunday Dec 27 -> Mon Dec 28
  const sunMsg = buildOffDayEscalationHoldingMessage(baseSchedule, new Date('2026-12-27T11:00:00+08:00').getTime());
  assert.ok(sunMsg && sunMsg.includes('tuwing Linggo') && sunMsg.includes('Lunes, Dec 28'));

  // Named holiday Dec 24 -> resumes Sabado, Dec 26
  const xmasMsg = buildOffDayEscalationHoldingMessage(baseSchedule, new Date('2026-12-24T11:00:00+08:00').getTime());
  assert.ok(xmasMsg && xmasMsg.includes('Christmas Eve') && xmasMsg.includes('Sabado, Dec 26'));

  // Unlabeled custom off-day Dec 29
  const unlabMsg = buildOffDayEscalationHoldingMessage(baseSchedule, new Date('2026-12-29T11:00:00+08:00').getTime());
  assert.ok(unlabMsg && unlabMsg.includes('Miyerkules, Dec 30'));

  // Custom template with placeholders
  const customMsg = buildOffDayEscalationHoldingMessage(
    { ...baseSchedule, offDayEscalationMessage: 'Hello po! Off kami ({reason}). Balik kami sa {resume_date}.' },
    new Date('2026-12-25T10:00:00+08:00').getTime()
  );
  assert.equal(customMsg, 'Hello po! Off kami (Christmas Day). Balik kami sa Sabado, Dec 26.');

  // Payment proof assurance line gets off-day suffix
  const payLine = assuranceLineForCopilotAction(
    'payment_proof',
    baseSchedule,
    new Date('2026-12-25T10:00:00+08:00').getTime()
  );
  assert.ok(payLine && payLine.includes('Sabado, Dec 26'));

  // Pending reassurance line gets off-day suffix
  const pending: PendingHandoff = {
    items: [{ question: 'exact thickness', reason: 'not listed', passedAt: '2026-12-24T09:00:00+08:00' }],
    cardId: null,
    holdingSentAt: '2026-12-24T09:00:00+08:00',
    reassuredAt: null,
  };
  const reassure = buildPendingReassuranceLine(
    pending,
    baseSchedule,
    new Date('2026-12-24T14:00:00+08:00').getTime()
  );
  assert.ok(reassure.includes('Sabado, Dec 26'));

  // pickSoftEscalationMessage safety net adds off-day return info even if AI wrote its own handoff line
  const settings = makeSettings();
  const soft = pickSoftEscalationMessage({
    settings,
    ruleMode: 'auto_send',
    ruleMinConfidence: 0.7,
    confidence: 0.9,
    draftReply: 'Ang 25kg po ay ₱1,640. Iche-check po ng aming sales team ang exact size.',
    photoGuarded: false,
    existingPending: null,
    itemLabel: 'exact size',
    nowMs: new Date('2026-12-25T10:00:00+08:00').getTime(),
  });
  assert.ok(soft.text.includes('Sabado, Dec 26'));

  // pickHardEscalationMessage returns off-day holding message
  const hard = pickHardEscalationMessage({
    settings,
    draftReply: '',
    photoGuarded: false,
    nowMs: new Date('2026-12-25T10:00:00+08:00').getTime(),
  });
  assert.ok(hard.text.includes('Christmas Day') && hard.text.includes('Sabado, Dec 26'));
});

check('buildChatbotPromptParts: keeps systemInstruction cache-identical while injecting schedule in userPrompt', () => {
  const settings = makeSettings();
  const common = {
    settings,
    enabledTopics: ['product_inquiry', 'faq_policy'] as const,
    context: {
      customer: null,
      matchedProducts: [],
      matchedFaqs: [],
      pastAnswers: [],
      adReferral: null,
      recentPostComment: null,
      allMatchedCategories: [],
    },
    buyerNeeds: {},
    orderDraft: null,
    transferReason: null,
    transcriptText: '',
    latestCustomerText: 'Anong oras bukas?',
    hasImage: false,
  };

  const workDay = buildChatbotPromptParts({
    ...common,
    enabledTopics: [...common.enabledTopics],
    nowMs: new Date('2026-12-23T10:00:00+08:00').getTime(),
  });
  const holiday = buildChatbotPromptParts({
    ...common,
    enabledTopics: [...common.enabledTopics],
    nowMs: new Date('2026-12-24T10:00:00+08:00').getTime(),
  });

  // Explicit cache safety: systemInstruction MUST remain byte-for-byte identical
  assert.equal(workDay.systemInstruction, holiday.systemInstruction);
  assert.ok(workDay.userPrompt.includes('Upcoming closed / half-day dates'));
  assert.ok(holiday.userPrompt.includes('CLOSED / NON-WORKING DAY (Christmas Eve)'));
  assert.ok(holiday.userPrompt.includes('Sabado, Dec 26'));
});

check('Answer checker prompt & rules accept off-day closure + resume date replies', () => {
  const schedule = getStaffScheduleFromSettings(makeSettings());
  const fact = formatStaffScheduleForChecker(schedule, new Date('2026-12-24T10:00:00+08:00').getTime());
  assert.ok(fact && fact.includes('CLOSED (Christmas Eve)') && fact.includes('Sabado, Dec 26'));

  const checkerPrompt = buildCheckerPromptParts({
    latestCustomerText: 'Pwede ba walk-in pick up today?',
    recentThreadLines: '',
    draftReply: 'Sarado po ang aming office ngayon (Christmas Eve). Babalik po kami sa Sabado, Dec 26 (8am-5pm).',
    matchedProducts: [],
    matchedFaqs: [],
    staffScheduleFact: fact,
  });
  assert.ok(checkerPrompt.userPrompt.includes('Staff & Office Schedule:'));
  assert.ok(checkerPrompt.userPrompt.includes('Christmas Eve'));

  const rules = runChatbotAnswerRules({
    draftReply: 'Sarado po ang aming office ngayon (Christmas Eve). Babalik po kami sa Sabado, Dec 26 (8am-5pm).',
    matchedProducts: [],
    matchedFaqs: [],
  });
  assert.equal(rules.problems.filter((p) => p.severity === 'hold').length, 0);
});

check('Handover watch clock & Tier-2 stuck-card alerts pause across Sundays and multi-day holidays', () => {
  const schedule: StaffScheduleConfig = {
    offSundays: true,
    customDates: [
      { date: '2026-12-24', label: 'Christmas Eve' },
      { date: '2026-12-25', label: 'Christmas Day' },
    ],
  };

  // Wed Dec 23 8:30 PM -> skips Thu Dec 24 & Fri Dec 25 -> Sat Dec 26 8:30 AM = 30m + 30m = 60m
  assert.equal(
    shiftMinutesBetween('2026-12-23T20:30:00+08:00', '2026-12-26T08:30:00+08:00', schedule),
    60
  );

  // Reply at 4:30 PM Wed Dec 23 -> next working day after Dec 23 is Sat Dec 26 noon
  assert.equal(computeNoOrderAgentDueAt('2026-12-23T16:30:00+08:00', schedule), '2026-12-26T12:00:00+08:00');
  // Owner due after Sat Dec 26 -> skips Sun Dec 27 -> Mon Dec 28 8:30 AM
  assert.equal(computeNoOrderOwnerDueAt('2026-12-26T12:00:00+08:00', schedule), '2026-12-28T08:30:00+08:00');

  // While on holiday (Dec 25 2:00 PM), zero handover alerts fire
  const offDayAlerts = activeHandoverAlerts(
    {
      status: 'watching',
      transferAt: '2026-12-23T10:00:00+08:00',
      firstHumanReplyAt: null,
      orderId: null,
    },
    '2026-12-25T14:00:00+08:00',
    schedule
  );
  assert.equal(offDayAlerts.ownerAlert, null);
  assert.equal(offDayAlerts.agentAlert, null);

  // Tier-2 stuck-card alert pauses on Dec 25, stays silent on Sat Dec 26 9:00 AM (only 1 shift hr), fires Sat Dec 26 12:30 PM (4.5 shift hrs)
  const cardCreated = '2026-12-24T10:00:00+08:00';
  assert.equal(
    shouldAlertOwnerForStuckHardCard({
      actionType: 'damage_or_complaint',
      aiReasoning: 'damaged',
      createdAt: cardCreated,
      hasRealHumanReplyAfter: false,
      staffNote: null,
      nowMs: new Date('2026-12-25T16:00:00+08:00').getTime(),
      staffSchedule: schedule,
    }),
    false
  );
  assert.equal(
    shouldAlertOwnerForStuckHardCard({
      actionType: 'damage_or_complaint',
      aiReasoning: 'damaged',
      createdAt: cardCreated,
      hasRealHumanReplyAfter: false,
      staffNote: null,
      nowMs: new Date('2026-12-26T09:00:00+08:00').getTime(),
      staffSchedule: schedule,
    }),
    false
  );
  assert.equal(
    shouldAlertOwnerForStuckHardCard({
      actionType: 'damage_or_complaint',
      aiReasoning: 'damaged',
      createdAt: cardCreated,
      hasRealHumanReplyAfter: false,
      staffNote: null,
      nowMs: new Date('2026-12-26T12:30:00+08:00').getTime(),
      staffSchedule: schedule,
    }),
    true
  );
});

check('half-day normalization & exact Year-End 2026-2027 timeline (Dec 27 Sun, Dec 31 9am-1pm, Jan 1 off, Jan 2 open, Jan 3 Sun)', () => {
  const normalized = normalizeStaffNonWorkingDays([
    { date: '2026-12-31', label: "New Year's Eve", openFrom: '09:00', openUntil: '13:00' },
    { date: '2027-01-01', label: "New Year's Day", openFrom: '13:00', openUntil: '09:00' }, // reversed -> treated as full day off
    { date: '2027-01-02', label: 'Bad Time', openFrom: '25:00', openUntil: '26:00' }, // invalid -> treated as full day off
  ]);
  assert.deepEqual(normalized, [
    { date: '2026-12-31', label: "New Year's Eve", openFrom: '09:00', openUntil: '13:00' },
    { date: '2027-01-01', label: "New Year's Day" },
    { date: '2027-01-02', label: 'Bad Time' },
  ]);

  const yearEndSchedule: StaffScheduleConfig = {
    offSundays: true,
    customDates: [
      { date: '2026-12-31', label: "New Year's Eve", openFrom: '09:00', openUntil: '13:00' },
      { date: '2027-01-01', label: "New Year's Day" },
    ],
  };

  // Dec 31 is a half-day working date (NOT a full closed day)
  assert.equal(isStaffOffDate('2026-12-31', yearEndSchedule), false);
  assert.ok(getHalfDayEntry('2026-12-31', yearEndSchedule));
  assert.equal(isStaffOffDate('2027-01-01', yearEndSchedule), true);
  assert.equal(isStaffOffDate('2027-01-02', yearEndSchedule), false);
  assert.equal(isStaffOffDate('2027-01-03', yearEndSchedule), true);

  // Sunday Dec 27 -> Mon Dec 28
  const dec27Msg = buildOffDayEscalationHoldingMessage(yearEndSchedule, new Date('2026-12-27T10:00:00+08:00').getTime());
  assert.ok(dec27Msg && dec27Msg.includes('tuwing Linggo') && dec27Msg.includes('Lunes, Dec 28'));

  // Dec 31 10:30 AM -> half-day open (holding message is null; prompt & checker know 9am-1pm cutoff)
  const dec31Am = new Date('2026-12-31T10:30:00+08:00').getTime();
  assert.equal(isStaffOffAt(dec31Am, yearEndSchedule), false);
  assert.equal(buildOffDayEscalationHoldingMessage(yearEndSchedule, dec31Am), null);
  const amPrompt = formatStaffScheduleForPrompt(yearEndSchedule, dec31Am)!;
  assert.ok(amPrompt.includes('HALF-DAY ONLY (9am-1pm'));
  assert.ok(amPrompt.includes('Sabado, Jan 2'));
  const amChecker = formatStaffScheduleForChecker(yearEndSchedule, dec31Am)!;
  assert.ok(amChecker.includes('HALF-DAY ONLY') && amChecker.includes("New Year's Day"));

  // Dec 31 1:05 PM -> switched to off-day mode, resumes Sabado, Jan 2
  const dec31Pm = new Date('2026-12-31T13:05:00+08:00').getTime();
  assert.equal(isStaffOffAt(dec31Pm, yearEndSchedule), true);
  const pmMsg = buildOffDayEscalationHoldingMessage(yearEndSchedule, dec31Pm)!;
  assert.ok(pmMsg.includes('Half-day') && pmMsg.includes('9am-1pm') && pmMsg.includes('Sabado, Jan 2'));
  const pmSuffix = buildOffDayReturnSuffix(yearEndSchedule, dec31Pm)!;
  assert.ok(pmSuffix.includes('Half-day') && pmSuffix.includes('Sabado, Jan 2'));

  // Jan 1 -> full day off, resumes bukas, Sabado, Jan 2
  const jan1Msg = buildOffDayEscalationHoldingMessage(yearEndSchedule, new Date('2027-01-01T10:00:00+08:00').getTime())!;
  assert.ok(jan1Msg.includes("New Year's Day") && jan1Msg.includes('bukas, Sabado, Jan 2'));

  // Jan 2 -> normal working day
  const jan2Ms = new Date('2027-01-02T10:00:00+08:00').getTime();
  assert.equal(isStaffOffAt(jan2Ms, yearEndSchedule), false);
  assert.equal(buildOffDayEscalationHoldingMessage(yearEndSchedule, jan2Ms), null);

  // Jan 3 Sunday -> resumes Lunes, Jan 4
  const jan3Msg = buildOffDayEscalationHoldingMessage(yearEndSchedule, new Date('2027-01-03T10:00:00+08:00').getTime())!;
  assert.ok(jan3Msg.includes('Lunes, Jan 4'));

  // Shift minutes on Dec 31 count ONLY 09:00-13:00 (240 mins); Jan 1 adds 0; Jan 2 resumes 08:00
  assert.equal(
    shiftMinutesBetween('2026-12-31T08:00:00+08:00', '2027-01-02T08:30:00+08:00', yearEndSchedule),
    270
  );
  // 4 PM / half-day cutoff rule: reply on Dec 31 morning -> next working day Jan 2 noon
  assert.equal(computeNoOrderAgentDueAt('2026-12-31T10:00:00+08:00', yearEndSchedule), '2027-01-02T12:00:00+08:00');
  // Handover watch & Tier-2 alerts pause starting 1:00 PM Dec 31
  const dec31PmAlerts = activeHandoverAlerts(
    {
      status: 'watching',
      transferAt: '2026-12-31T09:00:00+08:00',
      firstHumanReplyAt: null,
      orderId: null,
    },
    '2026-12-31T13:05:00+08:00',
    yearEndSchedule
  );
  assert.equal(dec31PmAlerts.ownerAlert, null);
  assert.equal(dec31PmAlerts.agentAlert, null);
  assert.equal(
    shouldAlertOwnerForStuckHardCard({
      actionType: 'damage_or_complaint',
      aiReasoning: 'damaged',
      createdAt: '2026-12-30T16:00:00+08:00',
      hasRealHumanReplyAfter: false,
      staffNote: null,
      nowMs: dec31Pm,
      staffSchedule: yearEndSchedule,
    }),
    false
  );

  // Cache safety: systemInstruction stays byte-for-byte identical across regular, half-day AM, half-day PM, and holiday
  const baseSettings = makeSettings({
    staffOffSundays: true,
    staffNonWorkingDays: yearEndSchedule.customDates,
  });
  const commonPrompt = {
    settings: baseSettings,
    enabledTopics: ['product_inquiry', 'faq_policy'],
    context: {
      customer: null,
      matchedProducts: [],
      matchedFaqs: [],
      pastAnswers: [],
      adReferral: null,
      recentPostComment: null,
      allMatchedCategories: [],
    },
    buyerNeeds: {},
    orderDraft: null,
    transferReason: null,
    transcriptText: '',
    latestCustomerText: 'Pwede walk-in?',
    hasImage: false,
  } as Parameters<typeof buildChatbotPromptParts>[0];

  const pReg = buildChatbotPromptParts({ ...commonPrompt, nowMs: new Date('2026-12-28T10:00:00+08:00').getTime() });
  const pHalfAm = buildChatbotPromptParts({ ...commonPrompt, nowMs: dec31Am });
  const pHalfPm = buildChatbotPromptParts({ ...commonPrompt, nowMs: dec31Pm });
  const pHoliday = buildChatbotPromptParts({ ...commonPrompt, nowMs: new Date('2027-01-01T10:00:00+08:00').getTime() });
  assert.equal(pReg.systemInstruction, pHalfAm.systemInstruction);
  assert.equal(pHalfAm.systemInstruction, pHalfPm.systemInstruction);
  assert.equal(pHalfPm.systemInstruction, pHoliday.systemInstruction);
});

console.log(`\n${passed} chatbot staff schedule checks passed.`);
