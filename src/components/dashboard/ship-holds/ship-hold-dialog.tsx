'use client';

import { useMemo, useState } from 'react';
import { Bus, CheckCircle2, PauseCircle, Truck } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { notifyMessengerAiChanged } from '@/hooks/useMessengerAiActions';
import { releaseShipHold, saveShipHold, useShipHoldForm } from '@/hooks/useShipHolds';
import {
  DEFAULT_CHECK_DAYS, NOT_PICKED_STATUSES, PICK_LEAD_DAYS, addDaysPht, paidEnough, pickStartsOn, shortPhtDate,
} from '@/lib/shipping/ship-hold-rules';
import { cn } from '@/lib/utils';
import {
  SHIP_HOLD_KINDS, SHIP_HOLD_KIND_ORDER, type ShipHoldFormData, type ShipHoldKind, type ShipVia,
} from '@/types/ship-holds.types';

const peso = (n: number) => {
  const cents = Math.round(n * 100) % 100 !== 0;
  return `₱${n.toLocaleString('en-PH', { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: 2 })}`;
};
const chip = (active: boolean) => cn(
  'rounded-full border px-3 py-1.5 text-sm transition-colors',
  active ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted'
);

export interface ShipHoldPrefill {
  kind?: ShipHoldKind;
  shipVia?: ShipVia;
  checkOn?: string;
  withOrderIds?: string[];
  note?: string;
  copilotActionId?: string;
}

interface Props {
  orderId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: () => void;
  /** Reason picked when the order has no hold yet (the "Don't pick yet" answer opens it on "Ship on a date"). */
  defaultKind?: ShipHoldKind;
  prefill?: ShipHoldPrefill | null;
  /** Task this dialog was opened from, so it can be marked Done together with saving the hold. */
  task?: { id: string; message: string; assigneeName?: string } | null;
}

/**
 * "Not for shipping yet" (owner, 2026-11-24, phase 2): why it waits, when sales
 * is asked again, and which of the customer's orders ship with it. Replaces the
 * free-text Delay box on Packed Orders.
 */
export function ShipHoldDialog({ orderId, open, onOpenChange, onSaved, defaultKind, prefill, task }: Props) {
  const { form, error, loading } = useShipHoldForm(open ? orderId : null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><PauseCircle className="h-5 w-5" /> Don&apos;t ship yet</DialogTitle>
          <DialogDescription>
            {form ? `${form.shortId} · ${form.customerName} · ${form.status}` : 'Why this order waits, and when to ask again.'}
          </DialogDescription>
        </DialogHeader>
        {loading && <p className="text-sm text-muted-foreground">Loading the order…</p>}
        {error && <p className="text-sm text-destructive">{error}</p>}
        {form && <HoldForm key={`${form.orderId}:${task?.id || ''}:${prefill?.copilotActionId || ''}`} form={form} defaultKind={defaultKind} prefill={prefill} task={task} onCancel={() => onOpenChange(false)} onSaved={() => { onSaved?.(); onOpenChange(false); }} />}
      </DialogContent>
    </Dialog>
  );
}

function HoldForm({ form, defaultKind, prefill, task, onCancel, onSaved }: {
  form: ShipHoldFormData;
  defaultKind?: ShipHoldKind;
  prefill?: ShipHoldPrefill | null;
  task?: { id: string; message: string; assigneeName?: string } | null;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const { toast } = useToast();
  const h = form.hold;
  const busHint = /bus/i.test(form.holdText || '');
  const notPicked = NOT_PICKED_STATUSES.includes(form.status);
  // When prefill is supplied (from a Copilot card), it takes precedence over any existing hold.
  const firstKind = prefill?.kind || h?.kind || defaultKind || (notPicked ? 'date' : null);
  const [kind, setKind] = useState<ShipHoldKind | null>(firstKind);
  const [note, setNote] = useState(prefill?.note || h?.note || (!h && form.holdText ? form.holdText : ''));
  const [checkOn, setCheckOn] = useState(prefill?.checkOn || h?.checkOn || (firstKind === 'date' ? '' : addDaysPht(DEFAULT_CHECK_DAYS)));
  const [shipVia, setShipVia] = useState<ShipVia>(prefill?.shipVia || h?.shipVia || (busHint ? 'bus' : 'courier'));
  const [withIds, setWithIds] = useState<string[]>(
    prefill?.withOrderIds?.length
      ? prefill.withOrderIds
      : h?.groupId
        ? h.orders.map((o) => o.id).filter((id) => id !== form.orderId)
        : form.others.map((o) => o.id),
  );
  const linkableTasks = useMemo(() => {
    const map = new Map<string, { id: string; message: string; assigneeName?: string }>();
    if (task) map.set(task.id, task);
    (form.openTasks || []).forEach((t) => {
      if (!map.has(t.id)) map.set(t.id, t);
    });
    return Array.from(map.values());
  }, [task, form.openTasks]);
  // Start ticked: the task this was opened from and the caller's own tasks. Someone
  // else's task (an owner holding from the order page) is listed but left unticked.
  const [closeTaskIds, setCloseTaskIds] = useState<string[]>(() => [
    ...(task ? [task.id] : []),
    ...(form.openTasks || []).filter((t) => t.mine && t.id !== task?.id).map((t) => t.id),
  ]);
  const [saving, setSaving] = useState(false);

  const pickKind = (k: ShipHoldKind) => {
    setKind(k);
    if (k === 'date' && !h) setCheckOn('');
    else if (!checkOn) setCheckOn(addDaysPht(DEFAULT_CHECK_DAYS));
  };

  const tomorrow = addDaysPht(1);
  const shipLater = notPicked && kind === 'date' && !!checkOn && checkOn >= tomorrow;
  const needsOrders = kind === 'with_orders' && withIds.length === 0;
  const canSave = !!kind && !!checkOn && checkOn >= tomorrow && !needsOrders && (kind !== 'other' || note.trim().length > 0);
  const unpaidByBus = kind === 'with_orders' && shipVia === 'bus'
    ? form.others.filter((o) => withIds.includes(o.id) && !paidEnough(o, 'bus'))
    : [];

  const save = async () => {
    if (!canSave || !kind) return;
    setSaving(true);
    try {
      const res = await saveShipHold({
        orderId: form.orderId,
        kind,
        note,
        checkOn,
        shipVia,
        withOrderIds: kind === 'with_orders' ? withIds : [],
        closeTaskIds,
      });
      const closedCount = res.closedTaskIds?.length || 0;
      const taskNote = closedCount > 0 ? ` ${closedCount === 1 ? 'Task' : `${closedCount} tasks`} marked Done.` : '';
      if (prefill?.copilotActionId) {
        await fetch('/api/messenger-ai/review', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            actionId: prefill.copilotActionId,
            verdict: 'correct',
            appliedVia: 'form',
            finalPayload: {
              kind: 'order_hold_or_reschedule',
              orderId: form.orderId,
              holdKind: kind,
              shipVia,
              checkOn,
              withOrderIds: kind === 'with_orders' ? withIds : [],
              note,
            },
            formResult: { orderId: form.orderId, summary: `Hold set (${kind}, ${checkOn}) via form` },
          }),
        }).catch(() => undefined);
        notifyMessengerAiChanged();
      }
      toast({
        title: 'On hold',
        description: (shipLater
          ? `Not picked until ${shortPhtDate(pickStartsOn(checkOn))}, ships ${shortPhtDate(checkOn)}.`
          : `We'll ask again on ${shortPhtDate(checkOn)}${kind === 'with_orders' ? ', or as soon as every order is packed and paid' : kind === 'payment' ? ', or as soon as it is paid' : ''}.`) + taskNote,
      });
      onSaved();
    } catch (e) {
      toast({ variant: 'destructive', title: 'Not saved', description: e instanceof Error ? e.message : String(e) });
    } finally {
      setSaving(false);
    }
  };

  const release = async () => {
    if (!h) return;
    setSaving(true);
    try {
      const res = await releaseShipHold(h.id, closeTaskIds);
      const closedCount = res.closedTaskIds?.length || 0;
      const taskNote = closedCount > 0 ? ` ${closedCount === 1 ? 'Task' : `${closedCount} tasks`} marked Done.` : '';
      if (prefill?.copilotActionId) {
        await fetch('/api/messenger-ai/review', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            actionId: prefill.copilotActionId,
            handledReason: 'done_myself',
          }),
        }).catch(() => undefined);
        notifyMessengerAiChanged();
      }
      toast({ title: 'Hold released', description: `Order is back to Ready to ship.${taskNote}` });
      onSaved();
    } catch (e) {
      toast({ variant: 'destructive', title: 'Not released', description: e instanceof Error ? e.message : String(e) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="space-y-4">
        {h && prefill && (
          <p className="rounded-md border border-blue-500/30 bg-blue-500/5 px-2.5 py-1.5 text-xs text-blue-900 dark:text-blue-200">
            Existing hold: <b>{SHIP_HOLD_KINDS[h.kind].label}</b> (check {shortPhtDate(h.checkOn)}). Pre-filled below with the customer&apos;s new request.
          </p>
        )}
        {!h && form.holdText && (
          <p className="rounded-md bg-muted px-2 py-1.5 text-xs">Written before: &ldquo;{form.holdText}&rdquo;</p>
        )}

        <div className="space-y-2">
          <Label>Why not yet?</Label>
          <div className="flex flex-wrap gap-2">
            {SHIP_HOLD_KIND_ORDER.map((k) => (
              <button key={k} type="button" aria-pressed={kind === k} className={chip(kind === k)} onClick={() => pickKind(k)} title={SHIP_HOLD_KINDS[k].hint}>
                {SHIP_HOLD_KINDS[k].label}
              </button>
            ))}
          </div>
        </div>

        {kind === 'with_orders' && (
          <div className="space-y-2">
            <Label>Ships together with these orders</Label>
            {form.others.length === 0 && <p className="text-sm text-muted-foreground">This customer has no other open orders.</p>}
            <ul className="space-y-1">
              {form.others.map((o) => (
                <li key={o.id}>
                  <label className="flex cursor-pointer items-center gap-2 rounded-md border px-2 py-1.5 text-sm">
                    <Checkbox
                      checked={withIds.includes(o.id)}
                      onCheckedChange={(v) => setWithIds((ids) => (v ? [...ids, o.id] : ids.filter((x) => x !== o.id)))}
                    />
                    <span className="font-mono font-semibold">{o.shortId}</span>
                    <span className="text-muted-foreground">{o.status}</span>
                    <span className={cn('ml-auto text-xs', o.balanceDue >= 1 ? 'text-red-700 dark:text-red-300' : 'text-emerald-700 dark:text-emerald-400')}>
                      {o.balanceDue >= 1 ? `${peso(o.balanceDue)} balance${o.paymentMethod === 'COD' ? ' (COD)' : ''}` : 'paid'}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <Label className="pt-1">How will it ship?</Label>
            <div className="flex flex-wrap gap-2">
              <button type="button" aria-pressed={shipVia === 'courier'} className={chip(shipVia === 'courier')} onClick={() => setShipVia('courier')}>
                <Truck className="mr-1 inline h-4 w-4" />Courier (SPX)
              </button>
              <button type="button" aria-pressed={shipVia === 'bus'} className={chip(shipVia === 'bus')} onClick={() => setShipVia('bus')}>
                <Bus className="mr-1 inline h-4 w-4" />Bus
              </button>
            </div>
            {unpaidByBus.length > 0 && (
              <p className="text-xs text-amber-800 dark:text-amber-300">
                The bus doesn&apos;t collect COD: {unpaidByBus.map((o) => `${o.shortId} (${peso(o.balanceDue)})`).join(', ')} must be paid before they go.
              </p>
            )}
          </div>
        )}

        <div className="space-y-2">
          <Label htmlFor="hold-note">Note {kind === 'other' ? '' : <span className="font-normal text-muted-foreground">(optional)</span>}</Label>
          <Textarea id="hold-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. on her payday, she said Nov 30" />
        </div>

        <div className="space-y-2">
          <Label htmlFor="hold-check">{kind === 'date' ? 'Ship on' : 'Ask again on'}</Label>
          <Input id="hold-check" type="date" min={tomorrow} value={checkOn} onChange={(e) => setCheckOn(e.target.value)} className="w-48" />
          {checkOn && checkOn < tomorrow && <p className="text-xs font-medium text-amber-800 dark:text-amber-300">Pick a date after today.</p>}
          {notPicked && kind === 'date' && (
            <p className="rounded-md bg-sky-50 px-2 py-1.5 text-xs text-sky-900 dark:bg-sky-950/40 dark:text-sky-200">
              It isn&apos;t picked yet, so it won&apos;t be picked for now.{' '}
              {shipLater
                ? `Back on the pick list on ${shortPhtDate(pickStartsOn(checkOn))} (${PICK_LEAD_DAYS} days before).`
                : `Back on the pick list ${PICK_LEAD_DAYS} days before the date.`}{' '}
              Until then, other orders can use the shelf stock, and it is bought close to the date.
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            The sales agent gets a pop-up that day (&ldquo;Ready to ship?&rdquo;). Owners see it if there&apos;s no answer after 3 days.
          </p>
        </div>

        {linkableTasks.length > 0 && (
          <div className="space-y-2 rounded-md border border-emerald-300 bg-emerald-50/60 p-3 dark:border-emerald-900 dark:bg-emerald-950/30">
            <div className="flex items-center gap-1.5 text-sm font-medium text-emerald-900 dark:text-emerald-200">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              Also mark {linkableTasks.length === 1 ? 'open task' : 'open tasks'} Done when saved
            </div>
            <ul className="space-y-1.5">
              {linkableTasks.map((t) => (
                <li key={t.id}>
                  <label className="flex cursor-pointer items-start gap-2 text-xs">
                    <Checkbox
                      checked={closeTaskIds.includes(t.id)}
                      onCheckedChange={(v) => setCloseTaskIds((ids) => (v ? [...ids, t.id] : ids.filter((x) => x !== t.id)))}
                      className="mt-0.5"
                    />
                    <span className="min-w-0">
                      <span className="line-clamp-2 text-foreground">{t.message}</span>
                      {t.assigneeName && <span className="text-muted-foreground">For {t.assigneeName}</span>}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <p className="text-[11px] text-muted-foreground">
              The hold reason and check-again date are saved as the Done note.
            </p>
          </div>
        )}
      </div>

      <DialogFooter className="gap-2 sm:gap-0">
        {h && (
          <Button
            type="button"
            variant="outline"
            onClick={release}
            disabled={saving}
            className="border-emerald-300 text-emerald-700 hover:bg-emerald-50 hover:text-emerald-800 dark:border-emerald-800 dark:text-emerald-300"
          >
            Ready: ship it
          </Button>
        )}
        <Button variant="outline" onClick={onCancel} disabled={saving}>Cancel</Button>
        <Button onClick={save} disabled={!canSave || saving}>{saving ? 'Saving…' : h ? 'Save changes' : 'Hold it'}</Button>
      </DialogFooter>
    </>
  );
}
