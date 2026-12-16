'use client';

import React, { useState } from 'react';
import { RefreshCw, Search, ShoppingBag } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PendingShopOrdersCard } from '@/components/dashboard/shop/PendingShopOrdersCard';

const TABS = [
  { id: 'open', label: 'Open' },
  { id: 'customer_confirmed', label: 'Customer Confirmed' },
  { id: 'pending_confirmation', label: 'Awaiting Confirm' },
  { id: 'needs_attention', label: 'Needs Attention' },
  { id: 'converted', label: 'Converted' },
  { id: 'cancelled', label: 'Cancelled' },
];

export default function MessengerWebOrdersPage() {
  const [status, setStatus] = useState('open');
  const [search, setSearch] = useState('');
  const [refreshNonce, setRefreshNonce] = useState(0);

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight">
            <ShoppingBag className="h-5 w-5 text-amber-600" />
            <span>Messenger Cart Orders</span>
          </h1>
          <p className="text-xs text-muted-foreground">
            Customer web orders submitted via Messenger product links. Confirmations from Wais na Nanay appear here for 1-tap POS approval.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setRefreshNonce((n) => n + 1)}
        >
          <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
          Refresh
        </Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setStatus(t.id)}
              className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${
                status === t.id
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-muted text-muted-foreground hover:text-foreground'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search WEB-code, name, phone..."
            className="w-full rounded-xl border border-input bg-background py-1.5 pl-8 pr-3 text-xs focus:outline-none focus:ring-2 focus:ring-primary/20"
          />
        </div>
      </div>

      <PendingShopOrdersCard
        key={`${status}-${refreshNonce}`}
        statusFilter={status}
        search={search}
        onApproved={() => setRefreshNonce((n) => n + 1)}
      />
    </div>
  );
}
