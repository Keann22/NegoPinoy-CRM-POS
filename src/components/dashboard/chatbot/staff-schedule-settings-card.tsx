'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { CalendarOff, Plus, Save, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/hooks/use-toast';
import {
  addPhtCalendarDays,
  buildOffDayEscalationHoldingMessage,
  formatDateEnglish,
  formatHoursRange,
  getStaffScheduleFromSettings,
  normalizeStaffNonWorkingDays,
  parseHmToMinutes,
  resolveStaffDayStatus,
} from '@/lib/chatbot/staff-schedule';
import type { ChatbotSettings, StaffNonWorkingDay } from '@/types';

const MAX_RANGE_DAYS = 14;

interface Props {
  settings: ChatbotSettings;
  busyId: string | null;
  onSaveSettings: (patch: Partial<ChatbotSettings>) => Promise<void>;
}

export function StaffScheduleSettingsCard({ settings, busyId, onSaveSettings }: Props) {
  const { toast } = useToast();
  const [entryType, setEntryType] = useState<'full_off' | 'half_day'>('full_off');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [openFrom, setOpenFrom] = useState('09:00');
  const [openUntil, setOpenUntil] = useState('13:00');
  const [label, setLabel] = useState('');
  const [customMsg, setCustomMsg] = useState(settings.offDayEscalationMessage || '');
  const [savingDates, setSavingDates] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- syncs textarea when saved settings reload
    setCustomMsg(settings.offDayEscalationMessage || '');
  }, [settings.offDayEscalationMessage]);

  const schedule = useMemo(() => getStaffScheduleFromSettings(settings), [settings]);
  const dayStatus = useMemo(() => resolveStaffDayStatus(schedule), [schedule]);
  const customDates = useMemo(
    () => normalizeStaffNonWorkingDays(settings.staffNonWorkingDays),
    [settings.staffNonWorkingDays]
  );

  const upcomingDates = useMemo(
    () => customDates.filter((d) => d.date >= dayStatus.todayPht),
    [customDates, dayStatus.todayPht]
  );
  const pastCount = customDates.length - upcomingDates.length;

  const previewMsg = useMemo(() => {
    const sampleDate = dayStatus.isOffToday
      ? dayStatus.todayPht
      : upcomingDates.find((d) => !d.openFrom)?.date || addPhtCalendarDays(dayStatus.todayPht, 1);
    const sampleMs = new Date(`${sampleDate}T14:00:00+08:00`).getTime();
    const previewSchedule = {
      offSundays: schedule.offSundays,
      customDates: customDates.some((d) => d.date === sampleDate)
        ? customDates
        : [...customDates, { date: sampleDate, label: 'Holiday' }],
      offDayEscalationMessage: customMsg.trim(),
    };
    return buildOffDayEscalationHoldingMessage(previewSchedule, sampleMs);
  }, [customDates, customMsg, dayStatus.isOffToday, dayStatus.todayPht, schedule.offSundays, upcomingDates]);

  const saveDates = async (nextDates: StaffNonWorkingDay[], successTitle: string) => {
    setSavingDates(true);
    try {
      await onSaveSettings({ staffNonWorkingDays: normalizeStaffNonWorkingDays(nextDates) });
      toast({ title: successTitle });
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Save failed',
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSavingDates(false);
    }
  };

  const handleAddDates = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!startDate) return;

    const isHalf = entryType === 'half_day';
    if (isHalf) {
      const fromMin = parseHmToMinutes(openFrom);
      const untilMin = parseHmToMinutes(openUntil);
      if (fromMin === null || untilMin === null || fromMin >= untilMin) {
        toast({
          variant: 'destructive',
          title: 'Invalid half-day hours',
          description: 'End time must be later than start time.',
        });
        return;
      }
    }

    const finalEnd = !isHalf && endDate && endDate >= startDate ? endDate : startDate;
    const toAdd: StaffNonWorkingDay[] = [];
    const cleanLabel = label.trim().slice(0, 80);

    let cursor = startDate;
    for (let i = 0; i < MAX_RANGE_DAYS; i++) {
      toAdd.push(isHalf ? { date: cursor, label: cleanLabel, openFrom, openUntil } : { date: cursor, label: cleanLabel });
      if (cursor >= finalEnd) break;
      cursor = addPhtCalendarDays(cursor, 1);
    }
    if (cursor < finalEnd) {
      toast({
        variant: 'destructive',
        title: `Range capped at ${MAX_RANGE_DAYS} days`,
        description: 'Add longer breaks in two batches.',
      });
    }

    await saveDates(
      [...customDates, ...toAdd],
      isHalf
        ? `Added half-day (${formatHoursRange(openFrom, openUntil)})`
        : toAdd.length > 1
          ? `Added ${toAdd.length} non-working days`
          : 'Added non-working day'
    );
    setStartDate('');
    setEndDate('');
    setLabel('');
  };

  const handleRemoveDate = async (dateToRemove: string) => {
    await saveDates(
      customDates.filter((d) => d.date !== dateToRemove),
      `Removed ${formatDateEnglish(dateToRemove)}`
    );
  };

  const handleClearPast = async () => {
    await saveDates(upcomingDates, 'Cleared past schedule entries');
  };

  const handleSaveMessage = async () => {
    try {
      await onSaveSettings({ offDayEscalationMessage: customMsg });
      toast({ title: 'Off-day holding message saved' });
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Save failed',
        description: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const isBusy = busyId === 'settings' || savingDates;

  const badgeVariant = dayStatus.isOffToday ? 'destructive' : dayStatus.isHalfDayToday ? 'outline' : 'secondary';
  const badgeText = dayStatus.isOffToday
    ? `Staff Off Today (${dayStatus.todayReason}) · Resumes ${dayStatus.nextWorkingLabelTaglish}`
    : dayStatus.isHalfDayToday
      ? `Half-Day Today (${dayStatus.todayHoursLabel})`
      : 'Staff Working Today';

  return (
    <Card className="p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border">
        <div className="space-y-0.5">
          <div className="font-bold text-sm flex flex-wrap items-center gap-2">
            <CalendarOff className="w-4 h-4 text-rose-600" />
            <span>Staff Non-Working Days &amp; Holidays</span>
            <Badge variant={badgeVariant} className="text-[10px]">
              {badgeText}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            The chatbot stays active 24/7. On non-working days (or after a half-day cutoff), it tells customers when
            staff return on escalations, orders, shipping, and pick-up questions, and pauses Handover Watch &amp; stuck-card SLA timers.
          </p>
        </div>
        <Button size="sm" onClick={() => void handleSaveMessage()} disabled={isBusy}>
          <Save className="w-3.5 h-3.5 mr-1.5" /> Save Message
        </Button>
      </div>

      <div className="p-3 rounded-xl border border-border flex items-center justify-between gap-3">
        <div>
          <div className="text-xs font-semibold">Closed on Sundays (Recurring)</div>
          <div className="text-[11px] text-muted-foreground">
            Automatically treat every Sunday (PHT) as a staff non-working day
          </div>
        </div>
        <Switch
          checked={Boolean(settings.staffOffSundays)}
          disabled={isBusy}
          onCheckedChange={(v) => void onSaveSettings({ staffOffSundays: v })}
        />
      </div>

      <form onSubmit={(e) => void handleAddDates(e)} className="space-y-2">
        <div className="grid gap-2 sm:grid-cols-[1.1fr_1fr_1fr_1.3fr_auto] items-end">
          <label className="text-xs space-y-1">
            <span className="font-semibold">Type</span>
            <select
              value={entryType}
              onChange={(e) => setEntryType(e.target.value as 'full_off' | 'half_day')}
              className="w-full px-2.5 py-1.5 rounded-lg border border-input bg-background"
            >
              <option value="full_off">Full Day Off</option>
              <option value="half_day">Half-Day / Custom Hours</option>
            </select>
          </label>
          <label className="text-xs space-y-1">
            <span className="font-semibold">{entryType === 'half_day' ? 'Date' : 'Start Date'}</span>
            <input
              type="date"
              required
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-input bg-background"
            />
          </label>
          {entryType === 'full_off' ? (
            <label className="text-xs space-y-1">
              <span className="font-semibold">End Date (optional)</span>
              <input
                type="date"
                min={startDate || undefined}
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-input bg-background"
              />
            </label>
          ) : (
            <div className="grid grid-cols-2 gap-1.5">
              <label className="text-xs space-y-1">
                <span className="font-semibold">From</span>
                <input
                  type="time"
                  required
                  value={openFrom}
                  onChange={(e) => setOpenFrom(e.target.value)}
                  className="w-full px-2 py-1.5 rounded-lg border border-input bg-background"
                />
              </label>
              <label className="text-xs space-y-1">
                <span className="font-semibold">Until</span>
                <input
                  type="time"
                  required
                  value={openUntil}
                  onChange={(e) => setOpenUntil(e.target.value)}
                  className="w-full px-2 py-1.5 rounded-lg border border-input bg-background"
                />
              </label>
            </div>
          )}
          <label className="text-xs space-y-1">
            <span className="font-semibold">Label (optional)</span>
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={entryType === 'half_day' ? "e.g. New Year's Eve" : 'e.g. New Year'}
              maxLength={80}
              className="w-full px-2.5 py-1.5 rounded-lg border border-input bg-background"
            />
          </label>
          <Button type="submit" size="sm" variant="outline" disabled={isBusy || !startDate}>
            <Plus className="w-3.5 h-3.5 mr-1" /> Add
          </Button>
        </div>
      </form>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold">Scheduled Changes ({upcomingDates.length} upcoming)</span>
          {pastCount > 0 && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleClearPast()}
              className="text-[11px] font-semibold text-muted-foreground hover:text-foreground underline"
            >
              Clear {pastCount} past
            </button>
          )}
        </div>
        {upcomingDates.length === 0 ? (
          <p className="text-xs text-muted-foreground rounded-lg border border-dashed p-2.5">
            No custom holiday or half-day dates scheduled yet.
          </p>
        ) : (
          <div className="grid gap-1.5 sm:grid-cols-2 max-h-48 overflow-y-auto">
            {upcomingDates.map((d) => {
              const isHalf = Boolean(d.openFrom && d.openUntil);
              return (
                <div
                  key={d.date}
                  className="flex items-center justify-between gap-2 rounded-lg border bg-muted/20 px-2.5 py-1.5 text-xs"
                >
                  <div className="min-w-0 flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold">{formatDateEnglish(d.date)}</span>
                    <span className="text-muted-foreground">({d.date})</span>
                    {isHalf ? (
                      <Badge
                        variant="outline"
                        className="text-[10px] border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                      >
                        Half-day {formatHoursRange(d.openFrom!, d.openUntil!)}
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="text-[10px]">
                        Closed
                      </Badge>
                    )}
                    {d.label && (
                      <Badge variant="secondary" className="text-[10px]">
                        {d.label}
                      </Badge>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleRemoveDate(d.date)}
                    aria-label={`Remove ${d.date}`}
                    className="text-muted-foreground hover:text-destructive shrink-0 p-0.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <label className="block text-xs space-y-1 pt-1">
        <span className="font-semibold">Custom Off-Day Holding Reply (Optional)</span>
        <textarea
          value={customMsg}
          onChange={(e) => setCustomMsg(e.target.value)}
          rows={2}
          placeholder="Leave blank to use the smart auto-generated Taglish message. Supports {resume_date} and {reason}."
          className="w-full px-3 py-2 rounded-xl border border-input bg-background"
        />
        <span className="block text-[11px] text-muted-foreground">
          Supports placeholders <code>{'{resume_date}'}</code> and <code>{'{reason}'}</code>.
          {previewMsg ? (
            <>
              {' '}Preview: <span className="italic text-foreground/80">&ldquo;{previewMsg}&rdquo;</span>
            </>
          ) : null}
        </span>
      </label>
    </Card>
  );
}
