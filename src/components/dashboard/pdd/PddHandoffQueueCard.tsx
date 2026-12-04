'use client';

import { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ArrowRight, CheckCircle2, Loader2, Truck } from 'lucide-react';
import type { InboundPackageSummary } from '@/types';

interface PddHandoffQueueCardProps {
  packages?: InboundPackageSummary[];
  busy?: boolean;
  onTransfer?: (packageId: string) => Promise<unknown>;
  onTransferred?: () => void;
}

export function PddHandoffQueueCard({
  packages: propPackages,
  busy: propBusy = false,
  onTransfer,
  onTransferred,
}: PddHandoffQueueCardProps) {
  const [selfPackages, setSelfPackages] = useState<InboundPackageSummary[]>([]);
  const [transferringId, setTransferringId] = useState<string | null>(null);
  const [doneMsg, setDoneMsg] = useState<string | null>(null);

  const isControlled = Array.isArray(propPackages);

  const fetchQueue = useCallback(async () => {
    if (isControlled) return;
    try {
      const res = await fetch('/api/inventory/pdd/unbox', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      setSelfPackages(data.packages || []);
    } catch {
      // non-fatal on Receiving page
    }
  }, [isControlled]);

  useEffect(() => {
    fetchQueue();
  }, [fetchQueue]);

  const allPackages = isControlled ? propPackages : selfPackages;
  const readyBags = (allPackages || []).filter((p) => p.handoffStatus === 'ready_for_3c');

  if (readyBags.length === 0 && !doneMsg) return null;

  const handleConfirm = async (pkg: InboundPackageSummary) => {
    setTransferringId(pkg.id);
    setDoneMsg(null);
    try {
      let result: { total_pieces?: number; bag_pieces?: number } | null = null;
      if (onTransfer) {
        result = (await onTransfer(pkg.id)) as typeof result;
      } else {
        const res = await fetch('/api/inventory/pdd/unbox', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'transfer_to_3c', packageId: pkg.id }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Transfer failed');
        result = data.result || null;
        await fetchQueue();
      }
      const moved = Number(result?.total_pieces ?? pkg.goodPiecesCount);
      const bagPieces = Number(result?.bag_pieces ?? pkg.goodPiecesCount);
      // Picks may already have moved some 4A pieces to 3C; those aren't moved twice.
      const alreadyIn3c = Math.max(0, bagPieces - moved);
      setDoneMsg(
        `Moved ${pkg.phTrackingNo} (${moved} pcs) from 4A → 3C. No recount needed.` +
          (alreadyIn3c > 0 ? ` ${alreadyIn3c} pc(s) were already on 3C's number after picks.` : '')
      );
      onTransferred?.();
    } catch (e: unknown) {
      alert(e instanceof Error ? e.message : 'Failed to transfer bag to 3C');
    } finally {
      setTransferringId(null);
    }
  };

  return (
    <Card className="border-amber-300 bg-amber-50/50">
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex items-center justify-between gap-2">
          <span className="flex items-center gap-2 text-amber-950">
            <Truck className="w-5 h-5 text-amber-700" />
            Ready at 4A — Bring to 3C ({readyBags.length})
          </span>
          <Badge variant="outline" className="border-amber-300 text-amber-900 text-[11px]">
            Already counted — no recount needed
          </Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="p-3 sm:p-4 space-y-2.5">
        {doneMsg && (
          <div className="rounded-md bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-800 font-medium flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            <span>{doneMsg}</span>
          </div>
        )}

        {readyBags.map((pkg) => {
          const isWorking = propBusy || transferringId === pkg.id;
          return (
            <div key={pkg.id} className="rounded-lg border bg-white p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-sm">{pkg.phTrackingNo}</span>
                    <Badge variant="secondary" className="text-[11px]">
                      {pkg.goodPiecesCount} pcs
                    </Badge>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Unboxed at 4A{pkg.unboxedByName ? ` by ${pkg.unboxedByName}` : ''}
                  </p>
                </div>
                <Button
                  type="button"
                  disabled={isWorking}
                  onClick={() => handleConfirm(pkg)}
                  className="h-10 bg-emerald-600 hover:bg-emerald-700 font-semibold"
                >
                  {isWorking ? (
                    <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                  ) : (
                    <ArrowRight className="w-4 h-4 mr-1.5" />
                  )}
                  Delivered to 3C
                </Button>
              </div>

              {pkg.handoffItems.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {pkg.handoffItems.slice(0, 6).map((it, i) => (
                    <Badge key={i} variant="outline" className="text-[11px] font-normal">
                      {it.productName}
                      {it.variantName ? ` [${it.variantName}]` : ''} ×{it.qty}
                    </Badge>
                  ))}
                  {pkg.handoffItems.length > 6 && (
                    <Badge variant="outline" className="text-[11px]">
                      +{pkg.handoffItems.length - 6} more
                    </Badge>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
