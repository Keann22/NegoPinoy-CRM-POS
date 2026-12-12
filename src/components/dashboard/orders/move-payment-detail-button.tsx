'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { ArrowRightLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { isMovePaymentSourceStatus } from '@/lib/services/payments/payment-move-rules';
import type { OrderStatus } from '@/types/order.types';

const MovePaymentDialog = dynamic(
  () => import('./move-payment-dialog').then((m) => m.MovePaymentDialog),
  { ssr: false },
);

interface MovePaymentDetailButtonProps {
  orderId: string;
  orderStatus: OrderStatus;
  amountPaid: number;
  trackingNumber?: string | null;
  canMove: boolean;
  onMoved?: () => void;
}

export function MovePaymentDetailButton({
  orderId,
  orderStatus,
  amountPaid,
  trackingNumber,
  canMove,
  onMoved,
}: MovePaymentDetailButtonProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  const eligible =
    canMove &&
    isMovePaymentSourceStatus(orderStatus) &&
    Number(amountPaid || 0) > 0.009 &&
    !trackingNumber;

  // Keep dialog mounted while open so the result screen stays visible if amountPaid drops to ₱0.
  if (!eligible && !open) return null;

  return (
    <>
      {eligible && (
        <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
          <ArrowRightLeft className="mr-2 h-4 w-4" /> Move Payment
        </Button>
      )}
      {open && (
        <MovePaymentDialog
          open={open}
          onOpenChange={setOpen}
          orderId={orderId}
          onMoved={() => (onMoved ? onMoved() : router.refresh())}
          onOpenTargetOrder={(res) => {
            setOpen(false);
            router.push(`/dashboard/orders/${res.targetOrderId}`);
          }}
        />
      )}
    </>
  );
}
