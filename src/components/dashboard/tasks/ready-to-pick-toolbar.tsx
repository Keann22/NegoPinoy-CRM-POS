'use client';

import { Loader2, Printer, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';

export type ReadyToPickTabKey = 'pwi' | 'proc';
export type ReadyToPickPrintFilter = 'all' | 'printed' | 'unprinted';

interface FilterBarProps {
  tab: ReadyToPickTabKey;
  onSwitchTab: (next: ReadyToPickTabKey) => void;
  pwiFullCount: number;
  pwiPartialCount: number;
  procCount: number;
  query: string;
  onQueryChange: (v: string) => void;
  salesFilter: string;
  onSalesFilterChange: (v: string) => void;
  salesOptions: string[];
  printFilter: ReadyToPickPrintFilter;
  onPrintFilterChange: (v: ReadyToPickPrintFilter) => void;
  printCounts: { printed: number; unprinted: number };
  priorityOnly: boolean;
  onPriorityOnlyChange: (v: boolean) => void;
  priorityCount: number;
}

const tabBtn = (active: boolean) =>
  cn(
    'rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors',
    active ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-muted'
  );

export function ReadyToPickFilterBar(p: FilterBarProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap gap-2">
        <button type="button" className={tabBtn(p.tab === 'pwi')} onClick={() => p.onSwitchTab('pwi')}>
          Picked (with issue) ({p.pwiFullCount}{p.pwiPartialCount > 0 ? ` + ${p.pwiPartialCount} part` : ''})
        </button>
        <button type="button" className={tabBtn(p.tab === 'proc')} onClick={() => p.onSwitchTab('proc')}>
          Processing — New ({p.procCount})
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-56">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            value={p.query}
            onChange={(e) => p.onQueryChange(e.target.value)}
            placeholder="Search order #, customer, item…"
            className="pl-8"
          />
        </div>
        <Select value={p.salesFilter} onValueChange={p.onSalesFilterChange}>
          <SelectTrigger className="w-[155px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All sales</SelectItem>
            {p.salesOptions.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={p.printFilter} onValueChange={(v) => p.onPrintFilterChange(v as ReadyToPickPrintFilter)}>
          <SelectTrigger className="w-[155px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All print status</SelectItem>
            <SelectItem value="printed">Printed ({p.printCounts.printed})</SelectItem>
            <SelectItem value="unprinted">Not printed ({p.printCounts.unprinted})</SelectItem>
          </SelectContent>
        </Select>
        <div className="flex items-center gap-2 px-1">
          <Switch id="rtp-priority-only" checked={p.priorityOnly} onCheckedChange={p.onPriorityOnlyChange} />
          <Label htmlFor="rtp-priority-only" className="whitespace-nowrap text-xs">
            Priority only <span className="tabular-nums text-muted-foreground">({p.priorityCount})</span>
          </Label>
        </div>
      </div>
    </div>
  );
}

interface BatchBarProps {
  filteredCount: number;
  allFilteredSelected: boolean;
  onToggleSelectAll: () => void;
  selectedFilteredCount: number;
  onClearFilteredSelection: () => void;
  onPrintChecklist: () => void;
  printingBatch: boolean;
  compactPrint: boolean;
  onCompactPrintChange: (v: boolean) => void;
  onBatchReprint: () => void;
}

export function ReadyToPickBatchBar(p: BatchBarProps) {
  if (p.filteredCount === 0) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex cursor-pointer items-center gap-2 font-medium">
          <Checkbox checked={p.allFilteredSelected} onCheckedChange={p.onToggleSelectAll} />
          <span>Select all ({p.filteredCount})</span>
        </label>
        {p.selectedFilteredCount > 0 && (
          <button
            type="button"
            className="text-xs text-muted-foreground underline hover:text-foreground"
            onClick={p.onClearFilteredSelection}
          >
            Clear ({p.selectedFilteredCount})
          </button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        <Button
          size="sm"
          className="print:hidden bg-emerald-600 text-white hover:bg-emerald-700"
          onClick={p.onPrintChecklist}
          disabled={p.filteredCount === 0 || p.printingBatch}
          title={
            p.selectedFilteredCount > 0
              ? 'Print a checklist of the selected orders (not full order forms)'
              : 'Print a checklist of all orders shown below (not full order forms)'
          }
        >
          <Printer className="mr-1.5 h-4 w-4" />
          {p.selectedFilteredCount > 0
            ? `Print List (${p.selectedFilteredCount})`
            : `Print List (All ${p.filteredCount})`}
        </Button>
        <span className="hidden h-5 w-px bg-border sm:inline-block" aria-hidden="true" />
        <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
          <Checkbox checked={p.compactPrint} onCheckedChange={(v) => p.onCompactPrintChange(Boolean(v))} />
          <span>Compact (combine on same paper)</span>
        </label>
        <Button
          size="sm"
          variant={p.selectedFilteredCount > 0 ? 'default' : 'outline'}
          disabled={p.selectedFilteredCount === 0 || p.printingBatch}
          onClick={p.onBatchReprint}
        >
          {p.printingBatch ? (
            <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
          ) : (
            <Printer className="mr-1.5 h-4 w-4" />
          )}
          Reprint Order Forms ({p.selectedFilteredCount})
        </Button>
      </div>
    </div>
  );
}
