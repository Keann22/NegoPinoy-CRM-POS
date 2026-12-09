'use client';

import React, { useEffect, useState } from 'react';
import { ExternalLink, Search } from 'lucide-react';
import { Input } from '@/components/ui/input';
import type { CopilotOpenOrderOption } from '@/types';

/**
 * Find any order by order # or customer name, for payment cards whose chat isn't linked to the
 * customer record that has the orders (found 2026-11-30: 10 of 13 payment cards).
 */
export function MessengerAiOrderSearch({
  excludeIds,
  copilotActionId,
  actionQueryParam = 'copilotAction',
  onPick,
}: {
  excludeIds: string[];
  copilotActionId?: string;
  actionQueryParam?: 'copilotAction' | 'copilotHold' | 'copilotCancel' | 'copilotEdit';
  onPick: (order: CopilotOpenOrderOption) => void;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<CopilotOpenOrderOption[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return;
    const t = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(`/api/messenger-ai?view=orders&q=${encodeURIComponent(q)}`);
        if (res.ok) {
          const data = (await res.json()) as { orders?: CopilotOpenOrderOption[] };
          setResults(data.orders || []);
        }
      } finally {
        setSearching(false);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [query]);

  const shown = query.trim().length >= 2 ? results.filter((o) => !excludeIds.includes(o.id)) : [];

  return (
    <div className="space-y-1.5">
      <div className="relative">
        <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Find another order: order # or customer name"
          className="h-8 text-xs pl-8"
        />
      </div>
      {searching && <div className="text-[10px] text-muted-foreground">Searching…</div>}
      {shown.map((o) => (
        <div
          key={o.id}
          className="w-full min-w-0 overflow-hidden border border-border rounded-lg p-2 hover:bg-muted/60 flex items-center justify-between gap-2"
        >
          <button
            type="button"
            onClick={() => {
              onPick(o);
              setQuery('');
              setResults([]);
            }}
            className="min-w-0 flex-1 text-left"
          >
            <div className="font-semibold">
              {o.shortId} • {o.customerName || 'Customer'} • {o.status} • Bal ₱{o.balanceDue.toLocaleString()}
            </div>
            <div className="text-[10px] text-muted-foreground line-clamp-2 break-words">
              {o.orderDate} • {o.paymentMethod} • {o.itemsSummary}
            </div>
          </button>
          {copilotActionId && (
            <a
              href={`/dashboard/orders/${o.id}?${actionQueryParam}=${encodeURIComponent(copilotActionId)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="shrink-0 inline-flex items-center gap-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white px-2 py-1 text-[11px] font-semibold"
            >
              <span>View order ↗</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>
      ))}
      {!searching && query.trim().length >= 2 && shown.length === 0 && (
        <div className="text-[10px] text-muted-foreground">No orders found.</div>
      )}
    </div>
  );
}
