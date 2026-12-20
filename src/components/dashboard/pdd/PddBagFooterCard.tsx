'use client';

import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ArrowRight, PackageCheck } from 'lucide-react';
import type { UnboxManifest } from '@/types';

interface PddBagFooterCardProps {
  manifest: UnboxManifest;
  busy: boolean;
  pendingParcelsCount: number;
  isClosed: boolean;
  isShopee: boolean;
  onCompleteBag: () => Promise<void>;
  onTransferTo3c: (packageId: string) => Promise<unknown>;
}

export function PddBagFooterCard({
  manifest,
  busy,
  pendingParcelsCount,
  isClosed,
  isShopee,
  onCompleteBag,
  onTransferTo3c,
}: PddBagFooterCardProps) {
  return (
    <Card className="border-slate-300">
      <CardContent className="p-3 sm:p-4 space-y-2">
        {pendingParcelsCount > 0 && (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded p-2">
            <strong>{pendingParcelsCount} parcel(s)</strong> still have unverified items. Completing now will flag a box nobody opened as <strong>Missing from Bag</strong>, and lines nobody counted in an opened box as <strong>Short</strong>, for the 7-day Refund Guard.
          </p>
        )}
        {manifest.package.handoffStatus !== 'transferred_to_3c' && (
          <Button
            type="button"
            disabled={busy}
            onClick={onCompleteBag}
            variant={isClosed ? 'outline' : 'default'}
            className={
              isClosed
                ? 'w-full h-10 text-sm font-semibold'
                : 'w-full h-12 text-base font-bold bg-emerald-600 hover:bg-emerald-700'
            }
          >
            <PackageCheck className="w-5 h-5 mr-2" />
            {isClosed
              ? 'Update Status (after changes)'
              : isShopee
                ? 'Complete Shopee Unbox (Receive into 3C)'
                : 'Complete Bag Unbox'}
          </Button>
        )}
        {manifest.package.handoffStatus === 'ready_for_3c' && (
          <Button
            type="button"
            disabled={busy}
            onClick={() => onTransferTo3c(manifest.package.id)}
            className="w-full h-11 font-bold bg-indigo-600 hover:bg-indigo-700"
          >
            <ArrowRight className="w-4 h-4 mr-2" />
            Move Bag to 3C (4A → 3C)
          </Button>
        )}
        {manifest.package.handoffStatus === 'transferred_to_3c' && (
          <div className="rounded-md bg-emerald-50 border border-emerald-200 p-2 text-xs text-emerald-800 font-medium text-center">
            Transferred to 3C{manifest.package.transferredTo3cByName ? ` by ${manifest.package.transferredTo3cByName}` : ''}.
          </div>
        )}
      </CardContent>
    </Card>
  );
}
