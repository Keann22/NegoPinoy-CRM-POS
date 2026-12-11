'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Printer, RefreshCw, Search } from 'lucide-react';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/hooks/use-toast';
import { useUserProfile } from '@/hooks/useUserProfile';
import { JAS_EMAILS, LAYER_LABELS, OWNER_LABELS, layerOf, type MissingItem, type PriorityGroup, type PriorityOwner, type PriorityRow } from '@/lib/priority/priority-rules';
import { PriorityRowCard, type RowAction } from '@/components/dashboard/priority/priority-row-card';
import { PriorityPrintList } from '@/components/dashboard/priority/priority-print-list';
import { printOnly } from '@/components/print-portal';
import { PriorityActionDialog, type PriorityAction } from '@/components/dashboard/priority/priority-action-dialog';
import { OsDecisionDialog } from '@/components/dashboard/priority/os-decision-dialog';
import { PriorityNoteDialog } from '@/components/dashboard/priority/priority-note-dialog';
import { CarryOverList } from '@/components/dashboard/priority/carryover-list';
import { ReturnsToActList } from '@/components/dashboard/priority/returns-to-act-list';
import { ShipHoldDialog } from '@/components/dashboard/ship-holds/ship-hold-dialog';
import { SHIP_HOLDS_CHANGED_EVENT, releaseShipHold } from '@/hooks/useShipHolds';

type Tab = PriorityGroup | 'to_follow' | 'returns';
const RETURNS_HINT = 'Customer returns waiting on someone: owners decide, the warehouse checks parcels, replacements and refunds get done. Tap one to open the Returns page.';
const TO_FOLLOW_HINT = 'Items customers are still owed from an earlier order. Add them when the customer orders again (the New Order form reminds you).';

const STATUS_ORDER = [
  'Processing',
  'Pending Payment',
  'Waiting for Stock',
  'Picked',
  'Picked (with issue)',
  'Photo',
  'Packed',
  'For Shipping',
  'On-Hold',
];

const GROUPS: { key: PriorityGroup; label: string; hint: string }[] = [
  { key: 'send_today', label: 'Send today', hint: "Must be booked for the 2 PM pickup (done = moved to For Pick-up by the SPX upload). If one can't go, tap \"Can't send today\" so sales knows why." },
  { key: 'ready', label: 'Ready to pack', hint: 'Paid (or COD / installment) and every item is picked or on the shelf (shared out paid first, then oldest) — pick, pack and book.' },
  { key: 'waiting', label: 'Waiting for items', hint: 'Something is OS or not on the shelf. The owner shows who has to move next: sales decides, the buyer buys, or it is on the way.' },
  { key: 'prep', label: 'Prep now', hint: 'Lay-aways 80%+ paid. Check stock now so nothing is missing when the last payment comes in.' },
  { key: 'stale', label: 'No activity 30d+', hint: 'Nobody has touched these in 30+ days. Sales: confirm with the customer if we still send it, or cancel the order.' },
  { key: 'hold', label: 'On hold', hint: 'Customer asked to wait, the order is On-Hold, or it is packed but sales marked it not for shipping yet (Packed Orders → Waiting to be Shipped, or marked for bus). Dated holds come back on their date; not-for-shipping ones leave when the order is verified for shipping.' },
];

export default function PriorityListPage() {
  const { toast } = useToast();
  const { userProfile } = useUserProfile();
  const roles = (userProfile?.roles || []).map((r) => String(r).toLowerCase());
  const isAdmin = roles.some((r) => ['owner', 'admin'].includes(r));
  const isJas = JAS_EMAILS.includes((userProfile?.email || '').toLowerCase().trim());
  const canMark = isAdmin || isJas || roles.includes('sales');
  const canBlock = isAdmin || roles.includes('inventory');

  const [rows, setRows] = useState<PriorityRow[]>([]);
  const [eventsReady, setEventsReady] = useState(true);
  const [isLoading, setIsLoading] = useState(true);
  const [group, setGroup] = useState<Tab>('ready');
  const [toFollowCount, setToFollowCount] = useState<number | null>(null);
  const [returnsCount, setReturnsCount] = useState<{ total: number; late: number } | null>(null);
  const onReturnsCount = useCallback((total: number, late: number) => setReturnsCount({ total, late }), []);
  const [decide, setDecide] = useState<{ row: PriorityRow; item: MissingItem } | null>(null);
  const [noteRow, setNoteRow] = useState<PriorityRow | null>(null);
  const [owner, setOwner] = useState<'all' | PriorityOwner>('all');
  const [salesPerson, setSalesPerson] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [printFilter, setPrintFilter] = useState<'all' | 'printed' | 'unprinted'>('all');
  const [lateOnly, setLateOnly] = useState(false);
  const [urgentOnly, setUrgentOnly] = useState(false);
  const [okOnly, setOkOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [dialog, setDialog] = useState<{ row: PriorityRow; action: PriorityAction } | null>(null);
  const [shipHoldOrderId, setShipHoldOrderId] = useState<string | null>(null);
  const loadedOnce = useRef(false);

  const load = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetch('/api/priority', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load');
      setRows(data.rows);
      setEventsReady(data.eventsReady);
      if (!loadedOnce.current) {
        loadedOnce.current = true;
        if (data.rows.some((r: PriorityRow) => r.group === 'send_today')) setGroup('send_today');
      }
    } catch (error: any) {
      toast({ variant: 'destructive', title: 'Could not load the priority list', description: error.message });
    } finally {
      setIsLoading(false);
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);
  // A hold answered from the pop-up changes this list too.
  useEffect(() => {
    window.addEventListener(SHIP_HOLDS_CHANGED_EVENT, load);
    return () => window.removeEventListener(SHIP_HOLDS_CHANGED_EVENT, load);
  }, [load]);

  const releaseHold = async (row: PriorityRow) => {
    const holdId = row.shipHold?.detail?.id;
    if (!holdId) return;
    try {
      const { orderIds } = await releaseShipHold(holdId);
      toast({ title: 'Ready to ship', description: `${orderIds.length > 1 ? `${orderIds.length} orders are` : 'It is'} back on Packed Orders → Ready.` });
    } catch (e) {
      toast({ variant: 'destructive', title: 'Could not save', description: e instanceof Error ? e.message : String(e) });
    }
  };

  // One-tap actions (no dialog): remove a hold, remove a send-today mark.
  const quickEvent = async (row: PriorityRow, kind: 'hold_cleared' | 'send_today_cancelled' | 'urgent_cleared' | 'reserve_cleared', done: string) => {
    const res = await fetch('/api/priority/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: row.id, kind, note: done }),
    });
    const data = await res.json();
    if (!res.ok) return toast({ variant: 'destructive', title: 'Could not save', description: data.error });
    toast({ title: done });
    load();
  };

  const onAction = (row: PriorityRow, action: RowAction) => {
    if (action === 'clear_hold') return quickEvent(row, 'hold_cleared', 'Hold removed');
    if (action === 'unmark') return quickEvent(row, 'send_today_cancelled', 'Removed from send today');
    if (action === 'unurgent') return quickEvent(row, 'urgent_cleared', 'No longer urgent');
    if (action === 'unreserve') return quickEvent(row, 'reserve_cleared', 'Reservation removed');
    if (action === 'note') return setNoteRow(row);
    if (action === 'ship_hold') return setShipHoldOrderId(row.id);
    if (action === 'ship_release') return releaseHold(row);
    setDialog({ row, action });
  };

  // Rank is the order's place in its whole group, so everyone means the same
  // order when they say "#3", whatever filter they have on.
  const ranked = useMemo(() => {
    const byGroup = new Map<PriorityGroup, { row: PriorityRow; rank: number }[]>();
    GROUPS.forEach((g) => byGroup.set(g.key, []));
    rows.forEach((row) => {
      const list = byGroup.get(row.group)!;
      list.push({ row, rank: list.length + 1 });
    });
    return byGroup;
  }, [rows]);

  const tabRows = useMemo(
    () => (group === 'to_follow' || group === 'returns' ? [] : ranked.get(group) || []),
    [ranked, group]
  );

  const statusCounts = useMemo(() => {
    const counts = new Map<string, number>();
    tabRows.forEach(({ row }) => {
      if (row.status) counts.set(row.status, (counts.get(row.status) || 0) + 1);
    });
    return counts;
  }, [tabRows]);

  const availableStatuses = useMemo(() => {
    const set = new Set<string>(statusCounts.keys());
    if (statusFilter !== 'all') set.add(statusFilter);
    return Array.from(set).sort((a, b) => {
      const ia = STATUS_ORDER.indexOf(a);
      const ib = STATUS_ORDER.indexOf(b);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.localeCompare(b);
    });
  }, [statusCounts, statusFilter]);

  const printCounts = useMemo(() => {
    let printed = 0;
    let unprinted = 0;
    tabRows.forEach(({ row }) => {
      if (row.isPrinted) printed += 1;
      else unprinted += 1;
    });
    return { printed, unprinted };
  }, [tabRows]);

  const salesPeople = useMemo(
    () => Array.from(new Set(rows.map((r) => r.salesPersonName).filter(Boolean) as string[])).sort(),
    [rows]
  );

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase().replace(/^#/, '');
    if (group === 'to_follow' || group === 'returns') return [];
    return tabRows.filter(({ row }) =>
      (owner === 'all' || row.owner === owner) &&
      (salesPerson === 'all' || row.salesPersonName === salesPerson) &&
      (statusFilter === 'all' || row.status === statusFilter) &&
      (printFilter === 'all' || (printFilter === 'printed' ? !!row.isPrinted : !row.isPrinted)) &&
      (!lateOnly || row.daysLate > 0) &&
      (!urgentOnly || !!row.urgent) &&
      (!okOnly || !!row.okToShip) &&
      (!q || row.id.toLowerCase().startsWith(q) || (row.customerName || '').toLowerCase().includes(q))
    );
  }, [tabRows, group, owner, salesPerson, statusFilter, printFilter, lateOnly, urgentOnly, okOnly, search]);

  const lateCount = (g: PriorityGroup) => (ranked.get(g) || []).filter(({ row }) => row.daysLate > 0).length;
  const hint = group === 'to_follow' ? TO_FOLLOW_HINT : group === 'returns' ? RETURNS_HINT : GROUPS.find((g) => g.key === group)!.hint;
  const isSideTab = group === 'to_follow' || group === 'returns';

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <CardTitle>Priority List</CardTitle>
            <CardDescription>
              Orders we owe customers, ranked. Each one shows who has to act next and when it is due.
            </CardDescription>
          </div>
          <Button variant="outline" size="sm" onClick={load} disabled={isLoading}>
            <RefreshCw className={`mr-2 h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} />Refresh
          </Button>
        </CardHeader>
      </Card>

      {!eventsReady && (
        <Alert>
          <AlertDescription>
            Follow-ups and holds are not set up yet. Run <code>scripts/migrations/add_order_priority_events.sql</code> in the Supabase SQL editor to turn them on. The ranking works without it.
          </AlertDescription>
        </Alert>
      )}

      <Tabs value={group} onValueChange={(v) => setGroup(v as Tab)}>
        <TabsList className="h-auto w-full flex-wrap justify-start">
          {GROUPS.map((g) => {
            const total = ranked.get(g.key)?.length || 0;
            const late = lateCount(g.key);
            return (
              <TabsTrigger key={g.key} value={g.key} className="gap-1.5">
                {g.label} <span className="tabular-nums text-muted-foreground">{total}</span>
                {late > 0 && <span className="rounded bg-red-600 px-1.5 text-[11px] font-semibold text-white tabular-nums">{late} late</span>}
              </TabsTrigger>
            );
          })}
          <TabsTrigger value="to_follow" className="gap-1.5">
            To follow {toFollowCount != null && <span className="tabular-nums text-muted-foreground">{toFollowCount}</span>}
          </TabsTrigger>
          <TabsTrigger value="returns" className="gap-1.5">
            Returns {returnsCount != null && <span className="tabular-nums text-muted-foreground">{returnsCount.total}</span>}
            {!!returnsCount?.late && <span className="rounded bg-red-600 px-1.5 text-[11px] font-semibold text-white tabular-nums">{returnsCount.late} late</span>}
          </TabsTrigger>
        </TabsList>
      </Tabs>
      <p className="text-sm text-muted-foreground">{hint}</p>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-64">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input className="pl-8" placeholder={isSideTab ? 'Customer or item' : 'Order # or customer'} value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {!isSideTab && (<>
        <Select value={owner} onValueChange={(v) => setOwner(v as any)}>
          <SelectTrigger className="w-[150px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All owners</SelectItem>
            {(Object.keys(OWNER_LABELS) as PriorityOwner[]).map((o) => <SelectItem key={o} value={o}>{OWNER_LABELS[o]}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={salesPerson} onValueChange={setSalesPerson}>
          <SelectTrigger className="w-[180px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All sales</SelectItem>
            {salesPeople.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-[195px]"><SelectValue placeholder="All order statuses" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All order statuses</SelectItem>
            {availableStatuses.map((s) => (
              <SelectItem key={s} value={s}>{s} ({statusCounts.get(s) || 0})</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={printFilter} onValueChange={(v) => setPrintFilter(v as 'all' | 'printed' | 'unprinted')}>
          <SelectTrigger className="w-[165px]"><SelectValue placeholder="All print status" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All print status</SelectItem>
            <SelectItem value="printed">Printed ({printCounts.printed})</SelectItem>
            <SelectItem value="unprinted">Not printed ({printCounts.unprinted})</SelectItem>
          </SelectContent>
        </Select>
        <div className="flex items-center gap-2 px-1">
          <Switch id="late-only" checked={lateOnly} onCheckedChange={setLateOnly} />
          <Label htmlFor="late-only">Late only</Label>
        </div>
        <div className="flex items-center gap-2 px-1">
          <Switch id="urgent-only" checked={urgentOnly} onCheckedChange={setUrgentOnly} />
          <Label htmlFor="urgent-only">Urgent only</Label>
        </div>
        <div className="flex items-center gap-2 px-1">
          <Switch id="ok-only" checked={okOnly} onCheckedChange={setOkOnly} />
          <Label htmlFor="ok-only" className="whitespace-nowrap">OK to ship only <span className="tabular-nums text-muted-foreground">({tabRows.filter(({ row }) => row.okToShip).length})</span></Label>
        </div>
        <Button variant="outline" size="sm" className="print:hidden" onClick={printOnly} disabled={visible.length === 0}>
          <Printer className="mr-2 h-4 w-4" />Print list
        </Button>
        </>)}
      </div>
      {!isSideTab && (
        <PriorityPrintList
          items={visible}
          title={GROUPS.find((g) => g.key === group)?.label || ''}
          filters={[
            okOnly && 'OK to ship only',
            urgentOnly && 'Urgent only',
            lateOnly && 'Late only',
            salesPerson !== 'all' && `Sales: ${salesPerson}`,
            owner !== 'all' && `Owner: ${OWNER_LABELS[owner]}`,
            statusFilter !== 'all' && `Status: ${statusFilter}`,
            printFilter !== 'all' && (printFilter === 'printed' ? 'Printed only' : 'Not printed only'),
            search.trim() && `Search: ${search.trim()}`,
          ].filter(Boolean) as string[]}
        />
      )}

      {/* Always mounted (hidden) so the Returns tab shows its count before it is opened. */}
      <div className={group === 'returns' ? '' : 'hidden'}>
        <ReturnsToActList search={group === 'returns' ? search : ''} onCount={onReturnsCount} />
      </div>
      {group === 'returns' ? null : group === 'to_follow' ? (
        <CarryOverList canCancel={canMark} search={search} onCount={setToFollowCount} />
      ) : isLoading && rows.length === 0 ? (
        <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-32 w-full" />)}</div>
      ) : visible.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">Nothing here with these filters.</div>
      ) : (
        <div className="space-y-2">
          {visible.map(({ row, rank }, i) => (
            <React.Fragment key={row.id}>
            {(i === 0 || layerOf(visible[i - 1].row) !== layerOf(row)) && (
              <h3 className={`pt-2 text-sm font-semibold ${layerOf(row) === 0 ? 'text-red-700 dark:text-red-300' : layerOf(row) === 1 ? 'text-green-700 dark:text-green-300' : 'text-muted-foreground'}`}>
                {layerOf(row) === 0 ? '🔥 ' : layerOf(row) === 1 ? '✅ ' : ''}{LAYER_LABELS[layerOf(row)]}
              </h3>
            )}
            <PriorityRowCard
              key={row.id}
              row={row}
              rank={rank}
              perms={{ canEdit: canMark && eventsReady, canMark: canMark && eventsReady, canBlock: canBlock && eventsReady }}
              onAction={onAction}
              onDecide={(r, item) => setDecide({ row: r, item })}
            />
            </React.Fragment>
          ))}
        </div>
      )}

      <PriorityActionDialog row={dialog?.row || null} action={dialog?.action || null} canOverride={isAdmin || isJas} onClose={() => setDialog(null)} onSaved={load} />
      <PriorityNoteDialog row={noteRow} onClose={() => setNoteRow(null)} onSaved={load} />
      <ShipHoldDialog orderId={shipHoldOrderId} open={!!shipHoldOrderId} onOpenChange={(o) => { if (!o) setShipHoldOrderId(null); }} />
      <OsDecisionDialog row={decide?.row || null} item={decide?.item || null} onClose={() => setDecide(null)} onSaved={load} />
    </div>
  );
}
