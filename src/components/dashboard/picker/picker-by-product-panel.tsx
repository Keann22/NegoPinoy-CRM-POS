'use client';

import { useState } from 'react';
import { ArrowLeft, ChevronDown, ChevronRight, Loader2, PackageSearch, Printer, RefreshCw, Search, CheckCircle2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ProductPhotoDialog, type ProductPhotoTarget } from '@/components/dashboard/product-photo-dialog';
import { ProductPhotoTrigger } from '@/components/dashboard/picker/product-photo-trigger';
import { ShelfGuardDialog } from '@/components/dashboard/picker/shelf-guard-dialog';
import { PickerByProductOrderRow } from '@/components/dashboard/picker/picker-by-product-order-row';
import { PickerByProductHome } from '@/components/dashboard/picker/picker-by-product-home';
import { usePickerByProduct } from '@/hooks/picker/usePickerByProduct';
import { useReprintOrders } from '@/hooks/useReprintOrders';
import type { PickByProductOrder } from '@/types/picker-by-product.types';

const COUNT_TEXTS = {
  found: 'Count saved. The order is picked.',
  short: "Count saved. It's less than this order needs: open the order in the Picker to mark what's missing (OS).",
  notReceivedButton: "From a new delivery that isn't received yet → stop",
  notReceivedToast: {
    title: 'Not picked',
    description: 'Receive the delivery on Receiving first (or note it under "Arrived but not on the list?" and message the owners).',
  },
};

const noop = async () => {};

/**
 * Picker → Find by product (owner, 2026-12-12). Holding an item, or standing at its carton:
 * look it up and finish the orders it completes. Plan: docs/handover/2026-12-12_picker_by_product_phase1_plan.md
 */
export function PickerByProductPanel({ onOpenOrder }: { onOpenOrder: (orderId: string) => void }) {
  const p = usePickerByProduct();
  const { reprint, busy: printing, printView } = useReprintOrders();
  const [photo, setPhoto] = useState<ProductPhotoTarget>(null);
  const [showNotReady, setShowNotReady] = useState(false);
  const b = p.breakdown;

  const printForms = (orderIds: string[]) => reprint(orderIds, {}, {
    firstPrint: true,
    confirmClear: {
      count: orderIds.length,
      title: 'Did the form print?',
      description: orderIds.length === 1
        ? 'Mark this order as printed and take it off the "not printed yet" list?'
        : `Mark these ${orderIds.length} orders as printed and take them off the "not printed yet" list?`,
      confirmLabel: 'Yes, it printed',
      cancelLabel: 'Not yet',
      onConfirm: () => p.markPrinted(orderIds),
    },
  });

  const section = (title: string, rows: PickByProductOrder[], hint?: string) => rows.length > 0 && (
    <div>
      <p className="text-sm font-semibold">{title} ({rows.length})</p>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      <div>
        {rows.map((o) => (
          <PickerByProductOrderRow key={o.orderId} order={o} finishing={p.finishingId === o.orderId}
            disabled={!!p.finishingId} onFinish={p.finish} onOpen={onOpenOrder} />
        ))}
      </div>
    </div>
  );

  return (
    <Card className="w-full max-w-md mx-auto">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-lg"><PackageSearch className="h-5 w-5 text-primary" />Find by product</CardTitle>
        <p className="text-xs text-muted-foreground">Holding an item? Find it and finish the orders it completes.</p>
      </CardHeader>
      <CardContent className="space-y-4">
        {!p.productId ? (
          <>
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input value={p.query} onChange={(e) => p.setQuery(e.target.value)} placeholder="Product name, size or SKU" className="pl-8" />
            </div>
            <PickerByProductHome query={p.query} results={p.results} searching={p.searching} overview={p.overview}
              printing={printing} onPick={p.selectProduct} onPrint={printForms} />
          </>
        ) : (
          <>
            <div className="flex items-center justify-between">
              <Button variant="ghost" size="sm" className="-ml-2" onClick={() => p.selectProduct(null)}>
                <ArrowLeft className="mr-1 h-4 w-4" />Other product
              </Button>
              <Button variant="ghost" size="icon" onClick={p.refresh} disabled={p.loading} title="Refresh">
                <RefreshCw className={`h-4 w-4 ${p.loading ? 'animate-spin' : ''}`} />
              </Button>
            </div>
            {!b && <div className="flex justify-center p-6"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>}
            {b && (
              <>
                <div className="space-y-1">
                  <ProductPhotoTrigger name={b.product.label} images={b.product.images}
                    onClick={() => setPhoto({ product_name: b.product.label, images: b.product.images })} className="text-base text-slate-900" />
                  {b.product.sku && <p className="text-xs text-muted-foreground">{b.product.sku}</p>}
                  {b.shelf && (
                    <p className="text-xs text-slate-600">
                      System shelf: 3C {b.shelf.unit3C} · 4A {b.shelf.unit4A}. If it&apos;s short you&apos;ll count the shelf.
                    </p>
                  )}
                  {b.deliveryWaiting && (
                    <p className="rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">
                      A delivery of this item is waiting on Receiving. Pieces from it can&apos;t be picked until it&apos;s received.
                    </p>
                  )}
                  {b.reservedForReplacement > 0 && (
                    <p className="rounded border border-violet-300 bg-violet-50 p-2 text-xs text-violet-900">
                      {b.reservedForReplacement} reserved for a customer&apos;s replacement.
                    </p>
                  )}
                </div>

                {p.finished && (
                  <div className="rounded-md border border-green-300 bg-green-50 p-3 text-sm text-green-900">
                    <p className="flex items-center gap-1.5 font-semibold"><CheckCircle2 className="h-4 w-4" />#{p.finished.orderNo} picked ({p.finished.customerName})</p>
                    {p.finished.needsPrint ? (
                      <div className="mt-2 flex items-center justify-between gap-2">
                        <span className="text-xs">Its form was never printed. Print it and put it with the item.</span>
                        <Button size="sm" disabled={printing} onClick={() => printForms([p.finished!.orderId])}>
                          <Printer className="mr-1 h-4 w-4" />Print form
                        </Button>
                      </div>
                    ) : (
                      <p className="mt-1 text-xs">Pull its form from the pile and take it with the item to packing.</p>
                    )}
                  </div>
                )}

                {b.finishNow.length + b.openInPicker.length === 0 && (
                  <p className="text-sm text-muted-foreground">No order can be picked with this item right now.</p>
                )}
                {section('Finish now', b.finishNow, 'One tap picks the whole order. Send today first, then OK to ship / urgent, paid, oldest.')}
                {section('Ready, open in Picker', b.openInPicker, 'Other items too: open the order and pick it as usual.')}
                {b.notReady.length > 0 && (
                  <div>
                    <button type="button" className="flex items-center gap-1 text-sm font-semibold text-muted-foreground" onClick={() => setShowNotReady((v) => !v)}>
                      {showNotReady ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                      Not ready yet ({b.notReady.length}): don&apos;t pick
                    </button>
                    {showNotReady && b.notReady.map((o) => (
                      <PickerByProductOrderRow key={o.orderId} order={o} finishing={false} disabled onFinish={() => {}} onOpen={() => {}} />
                    ))}
                  </div>
                )}
              </>
            )}
          </>
        )}
      </CardContent>

      <ShelfGuardDialog
        prompt={p.prompt}
        onCount={p.submitCount}
        onNotReceived={p.closePrompt}
        onBothEmpty={noop}
        onLeaveReserved={p.closePrompt}
        onOverrideReserved={p.overrideReserved}
        onFindOrders={async () => []}
        onGiveAway={noop}
        onClose={p.closePrompt}
        texts={COUNT_TEXTS}
      />
      <ProductPhotoDialog product={photo} open={!!photo} onOpenChange={(o) => !o && setPhoto(null)} />
      {printView}
    </Card>
  );
}
