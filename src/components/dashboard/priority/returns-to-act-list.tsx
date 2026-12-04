'use client';

import Link from 'next/link';
import { useEffect, useMemo } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { useCustomerReturns } from '@/hooks/useCustomerReturns';
import { crItemLabel } from '@/components/dashboard/customer-returns/customer-return-items';
import { CR_OUTCOME_TODO, CR_STAGE_LABELS, type CustomerReturn } from '@/types/customer-returns.types';

/** Who has to move next on a case, and what they do. Null = nothing to act on yet. */
function nextStep(r: CustomerReturn): { who: string; what: string } | null {
  const rtsUndecided = r.source === 'rts' && !r.decidedAt;
  const waiting = r.waitingCustomerAt
    ? ` (waiting for the customer since ${new Date(r.waitingCustomerAt).toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })})`
    : '';
  switch (r.stage) {
    case 'needs_sales':
      return { who: r.salesPersonName ? `Sales (${r.salesPersonName})` : 'Sales', what: `Resend or cancel?${waiting}` };
    case 'needs_owner':
      if (rtsUndecided) return { who: 'Owners', what: `No answer for 3 days: resend or cancel?${waiting}` };
      return r.damagedPending
        ? { who: 'Owners', what: 'Damaged pieces: throw away or sell 2nd-hand' }
        : { who: 'Owners', what: 'Decide what the customer gets' };
    case 'to_check':
      return { who: 'Warehouse', what: rtsUndecided ? 'Open the parcel and check every piece · Sales: resend or cancel?' : 'Open the parcel and check every piece' };
    case 'to_do': {
      if (r.partial && r.outcome === 'reship' && !r.outcomeDoneAt) {
        return { who: 'Warehouse / agent', what: `Create the re-send order for ${r.boxNames || 'the returned box'}` };
      }
      const todo = r.outcome && !r.outcomeDoneAt ? CR_OUTCOME_TODO[r.outcome] : null;
      if (todo) return { who: todo.ownerOnly ? 'Owners' : 'Warehouse / agent', what: todo.label };
      if (r.needsShelving && r.partial) return { who: 'Warehouse', what: `Take ${r.boxNames || 'the box'} off the order and put the OK pieces back` };
      return r.needsShelving ? { who: 'Warehouse', what: 'Put the OK pieces back on the shelf, then tap "Put back on shelf: done"' } : null;
    }
    case 'waiting_parcel':
      return r.isOverdue ? { who: 'Agent', what: `Parcel still not back after ${r.daysOpen} days: follow up` } : null;
    default:
      return null;
  }
}

interface Props {
  search: string;
  onCount: (total: number, late: number) => void;
}

/** Priority List tab: customer return cases waiting on someone. Work happens on the Returns page. */
export function ReturnsToActList({ search, onCount }: Props) {
  const { data, isLoading, error } = useCustomerReturns();

  const rows = useMemo(() => {
    const list = (data?.returns || [])
      .filter((r) => r.status === 'open')
      .map((r) => ({ r, step: nextStep(r) }))
      .filter((x): x is { r: CustomerReturn; step: { who: string; what: string } } => !!x.step);
    return list.sort((a, b) => Number(b.r.isOverdue) - Number(a.r.isOverdue) || b.r.daysOpen - a.r.daysOpen);
  }, [data]);

  useEffect(() => {
    if (data) onCount(rows.length, rows.filter((x) => x.r.isOverdue).length);
  }, [data, rows, onCount]);

  const q = search.trim().toLowerCase();
  const visible = q
    ? rows.filter(({ r }) => [r.customerName, r.orderId.slice(0, 7), String(r.caseNo), ...r.items.map((i) => crItemLabel(i))]
        .some((t) => t.toLowerCase().includes(q)))
    : rows;

  if (isLoading) return <div className="space-y-2">{[0, 1].map((i) => <Skeleton key={i} className="h-16 w-full" />)}</div>;
  if (error) return <p className="text-sm text-destructive">{error}</p>;
  if (visible.length === 0) {
    return <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">No customer returns waiting on anyone.</div>;
  }

  return (
    <div className="space-y-2">
      {visible.map(({ r, step }) => (
        <Link key={r.id} href="/dashboard/inventory/returns"
          className={`block rounded-lg border p-3 hover:bg-muted/50 ${r.isOverdue ? 'border-red-300 bg-red-50/50 dark:bg-red-950/20' : 'bg-card'}`}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="font-medium leading-tight break-words">
                Return #{r.caseNo} · {r.customerName}{' '}
                <span className="font-mono text-xs text-muted-foreground">order #{r.orderId.slice(0, 7).toUpperCase()}</span>
              </p>
              <p className="text-xs text-muted-foreground break-words">
                {r.items.map((i) => `${i.qty}× ${crItemLabel(i)}`).join(', ')} · {r.reason}
              </p>
            </div>
            <span className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold ${r.isOverdue ? 'bg-red-600 text-white' : 'bg-muted'}`}>
              {CR_STAGE_LABELS[r.stage]} · {r.daysOpen}d{r.isOverdue ? ' · late' : ''}
            </span>
          </div>
          <p className="mt-1 text-sm"><span className="font-semibold">{step.who}:</span> {step.what}</p>
        </Link>
      ))}
    </div>
  );
}
