'use client';

import React, { useState } from 'react';
import { CalendarClock, CreditCard, Truck } from 'lucide-react';
import type { PaymentPlanBreakdown } from '@/lib/shop/shop-rules';

const peso = (n: number) => `₱${Math.round(n).toLocaleString('en-PH')}`;

interface ShopPaymentOptionsCardProps {
  plan: PaymentPlanBreakdown;
}

type PaymentTab = 'cod' | 'layaway' | 'installment';

export function ShopPaymentOptionsCard({ plan }: ShopPaymentOptionsCardProps) {
  const [tab, setTab] = useState<PaymentTab>('cod');
  const hasInstallment = Boolean(
    plan.installmentTotal && plan.installmentDownpayment && plan.installmentMonthly
  );

  const activeTab: PaymentTab = !hasInstallment && tab === 'installment' ? 'cod' : tab;

  return (
    <div className="rounded-2xl border border-[#E8E1D5] bg-white p-3.5 shadow-[0_1px_3px_rgba(27,54,93,0.05)] space-y-3">
      <div className="text-xs font-bold text-[#1B365D]">
        Flexible Payment Options (Pili sa Checkout)
      </div>

      <div className={`grid gap-1.5 ${hasInstallment ? 'grid-cols-3' : 'grid-cols-2'}`}>
        <button
          type="button"
          onClick={() => setTab('cod')}
          className={`flex min-h-[40px] items-center justify-center gap-1 rounded-xl border px-2 py-1.5 text-xs font-bold transition-colors ${
            activeTab === 'cod'
              ? 'border-[#1B365D] bg-[#EEF3FA] text-[#1B365D]'
              : 'border-[#E8E1D5] bg-[#FAF7F2] text-[#57534E]'
          }`}
        >
          <Truck className="h-3.5 w-3.5" />
          <span>COD</span>
        </button>

        <button
          type="button"
          onClick={() => setTab('layaway')}
          className={`flex min-h-[40px] items-center justify-center gap-1 rounded-xl border px-2 py-1.5 text-xs font-bold transition-colors ${
            activeTab === 'layaway'
              ? 'border-[#1B365D] bg-[#EEF3FA] text-[#1B365D]'
              : 'border-[#E8E1D5] bg-[#FAF7F2] text-[#57534E]'
          }`}
        >
          <CalendarClock className="h-3.5 w-3.5" />
          <span>20% Lay-away</span>
        </button>

        {hasInstallment && (
          <button
            type="button"
            onClick={() => setTab('installment')}
            className={`flex min-h-[40px] items-center justify-center gap-1 rounded-xl border px-2 py-1.5 text-xs font-bold transition-colors ${
              activeTab === 'installment'
                ? 'border-[#1B365D] bg-[#EEF3FA] text-[#1B365D]'
                : 'border-[#E8E1D5] bg-[#FAF7F2] text-[#57534E]'
            }`}
          >
            <CreditCard className="h-3.5 w-3.5" />
            <span>Installment</span>
          </button>
        )}
      </div>

      {activeTab === 'cod' && (
        <div className="rounded-xl bg-[#FAF7F2] p-3 text-xs text-[#44403C] space-y-1">
          <div className="font-bold text-[#1C1917]">
            Cash on Delivery: {peso(plan.cashTotal)}
          </div>
          <p className="text-[#57534E]">
            Bayaran lang kapag hawak mo na ang parcel sa pintuan mo (nationwide via SPX / J&T). Pwede ring Full Payment via GCash or Bank Transfer.
          </p>
        </div>
      )}

      {activeTab === 'layaway' && (
        <div className="rounded-xl bg-[#FAF7F2] p-3 text-xs text-[#44403C] space-y-1">
          <div className="font-bold text-[#1C1917]">
            20% Down Payment: {peso(plan.layawayDownpayment)} lang
          </div>
          <p className="text-[#57534E]">
            I-reserve agad ang item sa halagang {peso(plan.layawayDownpayment)}. Ang natitira ay hulugan kahit magkano, zero interest! Ipapadala once fully paid.
          </p>
        </div>
      )}

      {activeTab === 'installment' && hasInstallment && (
        <div className="rounded-xl bg-[#FAF7F2] p-3 text-xs text-[#44403C] space-y-1">
          <div className="font-bold text-[#1C1917]">
            {peso(plan.installmentDownpayment!)} COD Down + {peso(plan.installmentMonthly!)}/mo × 3 mos
          </div>
          <p className="text-[#57534E]">
            Hawak mo na agad ang item sa 50% COD down payment (Total {peso(plan.installmentTotal!)}). Maghanda lang ng 1 valid ID at 2 references.
          </p>
        </div>
      )}
    </div>
  );
}
