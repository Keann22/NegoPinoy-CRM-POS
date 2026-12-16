import Link from 'next/link';
import { CheckCircle2, ChevronRight, MessageCircle } from 'lucide-react';
import { CopyOrderCodeButton } from '@/components/shop/CopyOrderCodeButton';
import type {
  MessengerConfirmStatus,
  MessengerShopOrderStatus,
  MessengerShopPaymentType,
  ShopOrderItemSnapshot,
} from '@/types';

interface OrderStatusData {
  orderCode: string;
  status: MessengerShopOrderStatus;
  paymentType: MessengerShopPaymentType;
  includeInsurance: boolean;
  subtotal: number;
  insuranceFee: number;
  estimatedTotal: number;
  items: ShopOrderItemSnapshot[];
  receiverFirstName: string;
  maskedPhone: string | null;
  maskedAddress: string | null;
  messengerConfirmStatus: MessengerConfirmStatus;
  messengerFallbackUrl: string;
}

const peso = (n: number) => `₱${Math.round(n).toLocaleString('en-PH')}`;

export function ShopOrderConfirmationView({
  order,
  token,
}: {
  order: OrderStatusData;
  token?: string;
}) {
  const sentToMessenger = order.messengerConfirmStatus === 'sent';
  const shopHome = token ? `/shop?t=${encodeURIComponent(token)}` : '/shop';

  return (
    <div className="space-y-4">
      <div className="space-y-4 rounded-2xl border border-[#BBF7D0] bg-white p-5 text-center shadow-[0_1px_4px_rgba(27,54,93,0.06)]">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#ECFDF5] text-[#166534]">
          <CheckCircle2 className="h-8 w-8" />
        </div>

        <div>
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#166534]">
            Order Received
          </div>
          <h1 className="mt-0.5 font-[var(--font-shop-display)] text-2xl font-extrabold text-[#1B365D]">
            {order.orderCode}
          </h1>
          <p className="mt-1 text-xs text-[#57534E]">
            Salamat po, <strong>{order.receiverFirstName}</strong>! Na-save na ang order ninyo.
          </p>
        </div>

        {/* 3-Step Visual Progress */}
        <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-[#FAF7F2] p-2.5 text-[11px]">
          <div className="rounded-lg bg-[#ECFDF5] px-2 py-1.5 font-bold text-[#166534]">
            1. Received ✓
          </div>
          <div className="rounded-lg bg-[#EEF3FA] px-2 py-1.5 font-bold text-[#1B365D]">
            2. Confirm Chat
          </div>
          <div className="rounded-lg bg-white px-2 py-1.5 font-medium text-[#6B635B]">
            3. Ship / Reserve
          </div>
        </div>

        {sentToMessenger ? (
          <div className="space-y-2.5 rounded-xl border border-[#D4E0F0] bg-[#EEF3FA] p-3.5 text-xs text-[#1B365D]">
            <p className="font-bold">
              Nagpadala na po kami ng order summary sa Messenger ninyo!
            </p>
            <p className="text-[#334155]">
              Bumalik lang sa Messenger chat at i-reply ang <strong>CONFIRM</strong> para ma-verify at ma-process agad ng team namin.
            </p>
            <CopyOrderCodeButton orderCode={order.orderCode} />
          </div>
        ) : (
          <div className="space-y-2.5 rounded-xl border border-[#F6DF9F] bg-[#FEF7E6] p-3.5 text-xs text-[#78350F]">
            <p className="font-bold">
              Last step: I-tap ang button sa ibaba para i-send ang confirmation sa Messenger!
            </p>
            <a
              href={order.messengerFallbackUrl}
              className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#1877F2] px-4 py-3 text-xs font-extrabold text-white shadow-xs active:scale-95"
            >
              <MessageCircle className="h-4 w-4" />
              <span>Confirm sa Messenger</span>
              <ChevronRight className="h-4 w-4" />
            </a>
            <CopyOrderCodeButton orderCode={order.orderCode} />
          </div>
        )}
      </div>

      {/* Receipt Breakdown */}
      <div className="space-y-2.5 rounded-2xl border border-[#E8E1D5] bg-white p-4 text-xs shadow-[0_1px_3px_rgba(27,54,93,0.05)]">
        <div className="font-extrabold text-[#1B365D]">
          Order Summary ({order.paymentType})
        </div>
        <div className="divide-y divide-[#F0EAE0]">
          {order.items.map((it) => (
            <div key={it.productId} className="flex justify-between gap-2 py-2">
              <span className="text-[#44403C]">
                {it.quantity}× {it.productName}
              </span>
              <span className="shrink-0 font-bold text-[#1C1917]">{peso(it.lineTotal)}</span>
            </div>
          ))}
        </div>
        {order.includeInsurance && order.insuranceFee > 0 && (
          <div className="flex justify-between text-[#6B635B]">
            <span>Courier Protection Insurance (1%)</span>
            <span>{peso(order.insuranceFee)}</span>
          </div>
        )}
        <div className="flex justify-between border-t border-[#F0EAE0] pt-2.5 text-sm font-extrabold text-[#1C1917]">
          <span>Estimated Total</span>
          <span className="font-[var(--font-shop-display)] text-base text-[#C83E2B]">
            {peso(order.estimatedTotal)}
          </span>
        </div>
        {(order.maskedPhone || order.maskedAddress) && (
          <div className="border-t border-[#F0EAE0] pt-2 text-[11px] text-[#6B635B]">
            {[order.maskedPhone, order.maskedAddress].filter(Boolean).join(' · ')}
          </div>
        )}
      </div>

      <div className="text-center">
        <Link
          href={shopHome}
          className="inline-flex min-h-[40px] items-center justify-center rounded-xl px-4 text-xs font-bold text-[#1B365D] hover:underline"
        >
          ← Bumalik sa Catalog
        </Link>
      </div>
    </div>
  );
}
