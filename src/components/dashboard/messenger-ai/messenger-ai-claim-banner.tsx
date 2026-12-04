'use client';

import React, { useEffect, useState } from 'react';
import { Loader2, Search, UserCheck, UserPlus, UserX } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { notifyMessengerAiChanged } from '@/hooks/useMessengerAiActions';
import type { ClaimCustomerOption, ClaimOptions, ClaimResult, MessengerAiAction } from '@/types';

const NEW_CUSTOMER = '__new__';

async function api<T>(init?: RequestInit, query = ''): Promise<T> {
  const res = await fetch(`/api/messenger-ai/claim${query}`, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || 'Something went wrong.');
  return data as T;
}

/**
 * "Is this your customer?" on a Messenger check whose customer has no sales agent yet (owner, 2026-12-04).
 * Yes → link the chat to the customer's profile, then the customer is assigned to this agent (only if
 * nobody owns it yet). No → the card is hidden for this agent only.
 */
export function MessengerAiClaimBanner({ action }: { action: MessengerAiAction }) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [hiding, setHiding] = useState(false);

  const notMine = async () => {
    setHiding(true);
    try {
      await api({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'not_mine', actionId: action.id }) });
      toast({ title: 'Hidden for you', description: 'Other sales agents still see this check.' });
      notifyMessengerAiChanged();
    } catch (e) {
      toast({ title: 'Could not hide it', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    } finally {
      setHiding(false);
    }
  };

  return (
    <div className="min-w-0 rounded-xl border border-amber-500/40 bg-amber-500/10 p-2.5 space-y-2">
      <div className="text-[11px] font-semibold text-amber-800 dark:text-amber-300 break-words">
        No sales agent yet. Is this your customer?
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <Button size="sm" className="h-8 text-xs bg-emerald-600 hover:bg-emerald-700 text-white" onClick={() => setOpen(true)}>
          <UserCheck className="w-3.5 h-3.5 mr-1" /> Yes, my customer
        </Button>
        <Button size="sm" variant="outline" className="h-8 text-xs" disabled={hiding} onClick={notMine}>
          {hiding ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <UserX className="w-3.5 h-3.5 mr-1" />} No, not mine
        </Button>
      </div>
      {open && <ClaimDialog action={action} onClose={() => setOpen(false)} />}
    </div>
  );
}

function ClaimDialog({ action, onClose }: { action: MessengerAiAction; onClose: () => void }) {
  const { toast } = useToast();
  const [options, setOptions] = useState<ClaimOptions | null>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ClaimCustomerOption[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [mergeText, setMergeText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<ClaimOptions>(undefined, `?actionId=${encodeURIComponent(action.id)}`)
      .then((o) => {
        setOptions(o);
        const sure = o.candidates.filter((c) => c.matchReason === 'Same phone and name' && !c.linkedToOtherChat);
        setSelected(sure.length === 1 ? sure[0].id : o.chatRecord && o.chatRecord.orderCount > 0 ? o.chatRecord.id : null);
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [action.id]);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return;
    const timer = setTimeout(() => {
      api<{ customers: ClaimCustomerOption[] }>(undefined, `?actionId=${encodeURIComponent(action.id)}&q=${encodeURIComponent(q)}`)
        .then((r) => setResults(r.customers))
        .catch(() => setResults([]));
    }, 350);
    return () => clearTimeout(timer);
  }, [query, action.id]);

  const submit = async (mergeAccounts = false) => {
    if (!selected) return;
    setBusy(true);
    setError(null);
    try {
      const customerId = selected === NEW_CUSTOMER || selected === options?.chatRecord?.id ? null : selected;
      const result = await api<ClaimResult>({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'claim', actionId: action.id, customerId, mergeAccounts }),
      });
      if (result.status === 'needs_merge') {
        setMergeText(result.mergeText);
        return;
      }
      const who = result.customerName || 'This customer';
      if (result.status === 'owned_by_other') {
        toast({ title: `${who} belongs to ${result.ownerName}`, description: `The chat is linked. The check moved to ${result.ownerName}; it was not assigned to you.` });
      } else {
        toast({ title: result.status === 'claimed' ? `${who} is now your customer` : `${who} is already yours`, description: 'The chat is linked and this check is yours.' });
      }
      notifyMessengerAiChanged();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const searching = query.trim().length >= 2 && results !== null;
  const list = searching && results ? results : options?.candidates ?? [];
  const chatRecord = options?.chatRecord;
  const showChatRecordAsProfile = Boolean(chatRecord && chatRecord.orderCount > 0);

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="w-[calc(100vw-1.5rem)] max-w-lg max-h-[85dvh] overflow-y-auto overflow-x-hidden p-3.5 sm:p-5 rounded-xl gap-3">
        <DialogHeader className="min-w-0 pr-7 text-left space-y-1">
          <DialogTitle className="text-base">Link this chat to the customer&apos;s profile</DialogTitle>
          <DialogDescription className="text-xs break-words">
            Chat: <b>{options?.chatName || action.customerName || 'Messenger customer'}</b>. Pick their profile so the chat and
            orders are together. If nobody owns the customer yet, they are assigned to you.
          </DialogDescription>
        </DialogHeader>

        {!options && !error && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="w-4 h-4 animate-spin" /> Looking for matching profiles…</div>
        )}

        {options && (
          <div className="grid grid-cols-1 gap-2 min-w-0">
            {showChatRecordAsProfile && chatRecord && (
              <OptionRow option={chatRecord} selected={selected === chatRecord.id} onSelect={() => setSelected(chatRecord.id)} note="Already linked to this chat" />
            )}
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name or phone" className="h-9 pl-8 text-xs" />
            </div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              {searching ? 'Search results' : 'Suggested (same phone or name)'}
            </div>
            {list.filter((c) => c.id !== chatRecord?.id || !showChatRecordAsProfile).map((c) => (
              <OptionRow key={c.id} option={c} selected={selected === c.id} onSelect={() => setSelected(c.id)} />
            ))}
            {list.length === 0 && <div className="text-xs text-muted-foreground">No matching profile found.</div>}
            {!showChatRecordAsProfile && (
              <button
                type="button"
                onClick={() => setSelected(NEW_CUSTOMER)}
                className={`min-w-0 w-full text-left rounded-xl border px-3 py-2 text-xs ${selected === NEW_CUSTOMER ? 'border-emerald-500 bg-emerald-500/10' : 'border-dashed border-border hover:bg-muted/50'}`}
              >
                <div className="flex items-center gap-1.5 font-semibold"><UserPlus className="w-3.5 h-3.5" /> New customer: no profile yet</div>
                <div className="text-[11px] text-muted-foreground break-words">Assign this chat to you now. Their profile is made when you create their first order.</div>
              </button>
            )}
          </div>
        )}

        {mergeText && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-2.5 text-[11px] whitespace-pre-line break-words space-y-2">
            <div>{mergeText}</div>
            <Button size="sm" className="h-8 w-full text-xs bg-amber-600 hover:bg-amber-700 text-white" disabled={busy} onClick={() => submit(true)}>
              Yes, same person: merge and continue
            </Button>
          </div>
        )}
        {error && <div className="rounded-lg bg-rose-500/10 text-rose-700 dark:text-rose-300 px-2.5 py-2 text-xs break-words">{error}</div>}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button className="bg-emerald-600 hover:bg-emerald-700 text-white" disabled={!selected || busy || Boolean(mergeText)} onClick={() => submit(false)}>
            {busy && <Loader2 className="w-4 h-4 mr-1 animate-spin" />} Link &amp; assign to me
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function OptionRow({ option, selected, onSelect, note }: { option: ClaimCustomerOption; selected: boolean; onSelect: () => void; note?: string }) {
  const blocked = option.linkedToOtherChat;
  return (
    <button
      type="button"
      disabled={blocked}
      onClick={onSelect}
      className={`min-w-0 w-full text-left rounded-xl border px-3 py-2 text-xs ${
        blocked ? 'opacity-60 cursor-not-allowed border-border' : selected ? 'border-emerald-500 bg-emerald-500/10' : 'border-border hover:bg-muted/50'
      }`}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-semibold break-words">{option.name}</span>
        <span className="text-[10px] text-muted-foreground">{option.orderCount} order{option.orderCount === 1 ? '' : 's'}</span>
        {option.matchReason && <span className="text-[10px] px-1.5 rounded-full bg-blue-500/10 text-blue-700 dark:text-blue-300">{option.matchReason}</span>}
      </div>
      <div className="text-[11px] text-muted-foreground break-words">
        {[option.phone, option.city].filter(Boolean).join(' · ') || 'No phone or city on file'}
      </div>
      {note && <div className="text-[10px] text-emerald-700 dark:text-emerald-400">{note}</div>}
      {option.ownerName && (
        <div className="text-[10px] font-semibold text-amber-700 dark:text-amber-400">Owned by {option.ownerName}: linking moves the check to them</div>
      )}
      {blocked && <div className="text-[10px] text-rose-600">Linked to another Messenger chat (disconnect it in Live Chat first)</div>}
    </button>
  );
}
