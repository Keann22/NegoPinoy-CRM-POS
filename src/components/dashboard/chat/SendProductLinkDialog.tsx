'use client';

import React, { useEffect, useState } from 'react';
import { Link2, Search, Send, Store } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import type { ShopProductItem } from '@/types';

interface SendProductLinkDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  psid: string | null;
  customerId?: string | null;
  customerName?: string | null;
  onInsertLink: (text: string) => void;
  onSent?: () => void;
}

const peso = (n: number) => `₱${Math.round(n).toLocaleString('en-PH')}`;

export function SendProductLinkDialog({
  open,
  onOpenChange,
  psid,
  customerId,
  customerName,
  onInsertLink,
  onSent,
}: SendProductLinkDialogProps) {
  const { toast } = useToast();
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<ShopProductItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [sendingId, setSendingId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(
          `/api/public/shop/catalog?q=${encodeURIComponent(query)}&limit=24`,
          { signal: ctrl.signal }
        );
        const json = (await res.json().catch(() => ({}))) as { items?: ShopProductItem[] };
        setItems(json.items ?? []);
      } catch {
        // ignore abort
      } finally {
        setLoading(false);
      }
    }, 180);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [open, query]);

  const handleAction = async (
    productId: string | null,
    productName: string | null,
    sendNow: boolean
  ) => {
    const key = productId || 'catalog';
    setSendingId(key);
    try {
      const res = await fetch('/api/shop/links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          psid,
          customerId,
          customerName,
          productId,
          productName,
          sendNow,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        url?: string;
        sent?: boolean;
        error?: string;
      };
      if (!res.ok || !json.url) {
        throw new Error(json.error || 'Failed to generate link');
      }

      if (sendNow) {
        if (!json.sent) {
          throw new Error(json.error || 'Could not send via Messenger');
        }
        toast({ title: 'Product link sent in Messenger!' });
        onSent?.();
        onOpenChange(false);
      } else {
        const msg = productName
          ? `Heto po ang link para sa ${productName} — pwede po kayong pumili ng variant at mag-order dito:\n${json.url}`
          : `Heto po ang aming product catalog link:\n${json.url}`;
        onInsertLink(msg);
        onOpenChange(false);
      }
    } catch (err) {
      toast({
        title: 'Link error',
        description: err instanceof Error ? err.message : 'Failed',
        variant: 'destructive',
      });
    } finally {
      setSendingId(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[85vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Link2 className="h-4 w-4 text-amber-600" />
            <span>Send Messenger Product Link</span>
          </DialogTitle>
        </DialogHeader>

        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search product or variant..."
              className="w-full rounded-xl border border-input bg-background py-2 pl-9 pr-3 text-xs focus:outline-none focus:ring-2 focus:ring-amber-500/30"
            />
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={sendingId !== null}
            onClick={() => handleAction(null, null, Boolean(psid))}
            className="shrink-0 text-xs"
          >
            <Store className="mr-1 h-3.5 w-3.5" />
            Full Catalog
          </Button>
        </div>

        <div className="flex-1 overflow-y-auto space-y-2 pr-1">
          {loading ? (
            <p className="py-6 text-center text-xs text-muted-foreground">Searching catalog...</p>
          ) : items.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">No matching products.</p>
          ) : (
            items.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-border p-2.5 text-xs"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-muted">
                    {item.images[0] ? (
                      <img src={item.images[0]} alt="" className="h-full w-full object-cover" />
                    ) : null}
                  </div>
                  <div className="min-w-0">
                    <div className="truncate font-semibold">{item.name}</div>
                    <div className="text-[11px] text-muted-foreground">
                      {item.minPrice === item.maxPrice
                        ? peso(item.minPrice)
                        : `${peso(item.minPrice)} - ${peso(item.maxPrice)}`}
                      {item.variants.length > 1 ? ` · ${item.variants.length} variants` : ''}
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-[11px]"
                    disabled={sendingId !== null}
                    onClick={() => handleAction(item.id, item.name, false)}
                  >
                    Insert
                  </Button>
                  {psid && (
                    <Button
                      type="button"
                      size="sm"
                      className="h-7 bg-blue-600 hover:bg-blue-700 px-2.5 text-[11px] text-white"
                      disabled={sendingId !== null}
                      onClick={() => handleAction(item.id, item.name, true)}
                    >
                      <Send className="mr-1 h-3 w-3" />
                      {sendingId === item.id ? '...' : 'Send'}
                    </Button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
