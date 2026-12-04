'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { FileUpload } from '@/components/ui/file-upload';
import { Loader2 } from 'lucide-react';
import type { CashBoxWalkInPayment } from '@/types/cash-box.types';

const EXPENSE_CATEGORIES = [
  'Staff Cash Advance (Vale)',
  'Office / Packing Supplies',
  'Customer Cash Refund / Change',
  'Staff Meal / Allowance',
  'Other',
];

const TURNOVER_DESTINATIONS = [
  'Handed to Keneth',
  'Handed to Danna',
  'Handed to Owner (Other)',
];

const peso = (n: number) => `₱${n.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function CashExpenseDialog({
  open,
  onOpenChange,
  isMutating,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  isMutating: boolean;
  onSubmit: (v: { amount: number; category: string; description: string; file: File | null }) => Promise<void>;
}) {
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState(EXPENSE_CATEGORIES[0]);
  const [description, setDescription] = useState('');
  const [files, setFiles] = useState<File[]>([]);

  useEffect(() => {
    if (open) {
      setAmount('');
      setCategory(EXPENSE_CATEGORIES[0]);
      setDescription('');
      setFiles([]);
    }
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={(o) => !isMutating && onOpenChange(o)}>
      <DialogContent className="sm:max-w-[425px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Record Office Cash Out</DialogTitle>
          <DialogDescription>Deducts from Cash on Hand. Owners can post it to Expenses in 1 tap.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label>Amount (₱)</Label>
            <Input type="number" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" />
          </div>
          <div>
            <Label>Category</Label>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {EXPENSE_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>{category === 'Staff Cash Advance (Vale)' ? 'Staff Name & Details' : 'Description'}</Label>
            <Textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={
                category === 'Staff Cash Advance (Vale)'
                  ? 'e.g. Al — cash advance'
                  : 'e.g. Packing tape or change for #A12B34C'
              }
            />
            {category === 'Staff Cash Advance (Vale)' && (
              <p className="text-[11px] text-muted-foreground mt-1">
                Tracked in Cash Box for salary deduction (not posted to Expenses).
              </p>
            )}
          </div>
          <div>
            <Label>Receipt Photo (Optional)</Label>
            <FileUpload value={files} onChange={setFiles} multiple={false} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isMutating}>Cancel</Button>
          <Button
            disabled={isMutating || !(Number(amount) > 0) || !description.trim()}
            onClick={() => onSubmit({ amount: Number(amount), category, description, file: files[0] || null })}
          >
            {isMutating && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
            Save Cash Out
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function CashTurnoverDialog({
  open,
  onOpenChange,
  cashOnHand,
  heldPayments,
  isMutating,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  cashOnHand: number;
  heldPayments: CashBoxWalkInPayment[];
  isMutating: boolean;
  onSubmit: (v: {
    amount: number;
    destination: string;
    notes: string;
    coveredPaymentIds: string[];
    file: File | null;
  }) => Promise<void>;
}) {
  const [amount, setAmount] = useState('');
  const [destination, setDestination] = useState(TURNOVER_DESTINATIONS[0]);
  const [notes, setNotes] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [files, setFiles] = useState<File[]>([]);

  useEffect(() => {
    if (open) {
      setAmount(cashOnHand > 0 ? cashOnHand.toFixed(2) : '');
      setDestination(TURNOVER_DESTINATIONS[0]);
      setNotes('');
      setSelectedIds(heldPayments.map((p) => p.id));
      setFiles([]);
    }
  }, [open, cashOnHand, heldPayments]);

  const toggleId = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !isMutating && onOpenChange(o)}>
      <DialogContent className="sm:max-w-[480px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Turn Over Cash to Owner</DialogTitle>
          <DialogDescription>
            Current Cash on Hand: <b>{peso(cashOnHand)}</b>. Once Owner confirms receipt, covered walk-in payments become Verified.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label>Amount Turned Over (₱)</Label>
            <Input type="number" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" />
          </div>
          <div>
            <Label>Handed to</Label>
            <Select value={destination} onValueChange={setDestination}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {TURNOVER_DESTINATIONS.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {heldPayments.length > 0 && (
            <div className="space-y-1.5">
              <Label className="text-xs">Walk-In Cash Payments Covered ({selectedIds.length} of {heldPayments.length})</Label>
              <div className="max-h-36 overflow-y-auto rounded-md border p-2 space-y-1.5 text-xs">
                {heldPayments.map((p) => (
                  <label key={p.id} className="flex items-center justify-between gap-2 cursor-pointer">
                    <span className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        className="h-3.5 w-3.5 accent-primary"
                        checked={selectedIds.includes(p.id)}
                        onChange={() => toggleId(p.id)}
                      />
                      <span className="truncate">#{p.orderShortId} · {p.customerName}</span>
                    </span>
                    <span className="font-semibold shrink-0">{peso(p.amount)}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
          <div>
            <Label>Signed Note / Photo (Optional)</Label>
            <FileUpload value={files} onChange={setFiles} multiple={false} />
          </div>
          <div>
            <Label>Notes (Optional)</Label>
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Handed to Danna" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isMutating}>Cancel</Button>
          <Button
            disabled={isMutating || !(Number(amount) > 0)}
            onClick={() =>
              onSubmit({
                amount: Number(amount),
                destination,
                notes,
                coveredPaymentIds: selectedIds,
                file: files[0] || null,
              })
            }
          >
            {isMutating && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
            Submit Turnover
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function CashCountDialog({
  open,
  onOpenChange,
  expectedBalance,
  isMutating,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  expectedBalance: number;
  isMutating: boolean;
  onSubmit: (v: { actualBalance: number; notes: string }) => Promise<void>;
}) {
  const [actual, setActual] = useState('');
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (open) {
      setActual(expectedBalance.toFixed(2));
      setNotes('');
    }
  }, [open, expectedBalance]);

  const variance = (Number(actual) || 0) - expectedBalance;

  return (
    <Dialog open={open} onOpenChange={(o) => !isMutating && onOpenChange(o)}>
      <DialogContent className="sm:max-w-[400px]">
        <DialogHeader>
          <DialogTitle>Count Cash Drawer</DialogTitle>
          <DialogDescription>Expected Cash on Hand: <b>{peso(expectedBalance)}</b></DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label>Actual Cash Counted (₱)</Label>
            <Input type="number" step="0.01" value={actual} onChange={(e) => setActual(e.target.value)} />
          </div>
          {actual !== '' && (
            <div className={`text-xs font-medium p-2 rounded border ${Math.abs(variance) < 1 ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-amber-50 border-amber-200 text-amber-800'}`}>
              {Math.abs(variance) < 1
                ? 'Exact match ✓'
                : variance < 0
                  ? `Short by ${peso(Math.abs(variance))} (Owners will be notified)`
                  : `Over by ${peso(variance)} (Owners will be notified)`}
            </div>
          )}
          <div>
            <Label>Notes (Optional)</Label>
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. End-of-day drawer count" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isMutating}>Cancel</Button>
          <Button
            disabled={isMutating || actual === '' || Number(actual) < 0}
            onClick={() => onSubmit({ actualBalance: Number(actual), notes })}
          >
            {isMutating && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
            Save Count
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function CashTopUpDialog({
  open,
  onOpenChange,
  isMutating,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  isMutating: boolean;
  onSubmit: (v: { entryType: 'opening_balance' | 'cash_topup'; amount: number; description: string }) => Promise<void>;
}) {
  const [entryType, setEntryType] = useState<'opening_balance' | 'cash_topup'>('opening_balance');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');

  useEffect(() => {
    if (open) {
      setEntryType('opening_balance');
      setAmount('');
      setDescription('');
    }
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={(o) => !isMutating && onOpenChange(o)}>
      <DialogContent className="sm:max-w-[400px]">
        <DialogHeader>
          <DialogTitle>Set Opening Float / Add Top-Up</DialogTitle>
          <DialogDescription>Owners only. Adds cash to Czary&apos;s Office Cash Box.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label>Type</Label>
            <Select value={entryType} onValueChange={(v) => setEntryType(v as 'opening_balance' | 'cash_topup')}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="opening_balance">Opening Cash Balance / Float</SelectItem>
                <SelectItem value="cash_topup">Petty Cash Top-Up</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Amount (₱)</Label>
            <Input type="number" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" />
          </div>
          <div>
            <Label>Note (Optional)</Label>
            <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Starting cash on hand Dec 4" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isMutating}>Cancel</Button>
          <Button
            disabled={isMutating || !(Number(amount) > 0)}
            onClick={() => onSubmit({ entryType, amount: Number(amount), description })}
          >
            {isMutating && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
            Add Cash
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
