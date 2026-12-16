'use client';

import React from 'react';
import type { MessengerShopPaymentType, ShopSessionContext } from '@/types';
import type { PaymentPlanBreakdown } from '@/lib/shop/shop-rules';

const peso = (n: number) => `₱${Math.round(n).toLocaleString('en-PH')}`;

interface ShopCheckoutDetailsFormProps {
  session: ShopSessionContext | null;
  paymentType: MessengerShopPaymentType;
  onPaymentTypeChange: (pt: MessengerShopPaymentType) => void;
  plan: PaymentPlanBreakdown;
  useSavedDetails: boolean;
  onUseSavedDetailsChange: (val: boolean) => void;
  receiverName: string;
  onReceiverNameChange: (val: string) => void;
  receiverPhone: string;
  onReceiverPhoneChange: (val: string) => void;
  deliveryAddress: string;
  onDeliveryAddressChange: (val: string) => void;
  customerNote: string;
  onCustomerNoteChange: (val: string) => void;
}

export function ShopCheckoutDetailsForm({
  session,
  paymentType,
  onPaymentTypeChange,
  plan,
  useSavedDetails,
  onUseSavedDetailsChange,
  receiverName,
  onReceiverNameChange,
  receiverPhone,
  onReceiverPhoneChange,
  deliveryAddress,
  onDeliveryAddressChange,
  customerNote,
  onCustomerNoteChange,
}: ShopCheckoutDetailsFormProps) {
  const paymentOptions: Array<{
    id: MessengerShopPaymentType;
    label: string;
    sub: string;
    disabled?: boolean;
  }> = [
    { id: 'COD', label: 'Cash on Delivery', sub: 'Bayad pagdating' },
    {
      id: 'Lay-away',
      label: 'Lay-away',
      sub: `20% DP (${peso(plan.layawayDownpayment)})`,
    },
    {
      id: 'Installment',
      label: 'Installment',
      sub: session?.hasOverdueInstallment
        ? 'May open installment pa'
        : plan.installmentDownpayment && plan.installmentMonthly
          ? `${peso(plan.installmentDownpayment)} COD + ${peso(plan.installmentMonthly)}/mo`
          : '50% COD + 3 mos',
      disabled: session?.hasOverdueInstallment,
    },
    { id: 'Full Payment', label: 'Full Payment', sub: 'GCash / Bank Transfer' },
  ];

  return (
    <>
      <div className="space-y-2.5 rounded-2xl border border-[#E8E1D5] bg-white p-4 shadow-[0_1px_3px_rgba(27,54,93,0.05)]">
        <div className="text-xs font-extrabold text-[#1B365D]">1. Paraan ng Pagbayad</div>
        <div className="grid grid-cols-2 gap-2">
          {paymentOptions.map((opt) => (
            <button
              key={opt.id}
              type="button"
              disabled={opt.disabled}
              onClick={() => onPaymentTypeChange(opt.id)}
              className={`min-h-[58px] rounded-xl border p-2.5 text-left transition-all disabled:opacity-45 ${
                paymentType === opt.id
                  ? 'border-[#1B365D] bg-[#EEF3FA] ring-1 ring-[#1B365D]'
                  : 'border-[#DDD5C7] bg-[#FAF7F2]'
              }`}
            >
              <div className="text-xs font-bold text-[#1C1917]">{opt.label}</div>
              <div className="text-[11px] text-[#57534E]">{opt.sub}</div>
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-3 rounded-2xl border border-[#E8E1D5] bg-white p-4 shadow-[0_1px_3px_rgba(27,54,93,0.05)]">
        <div className="text-xs font-extrabold text-[#1B365D]">2. Delivery Details</div>

        {session?.hasSavedDetails && (
          <div className="space-y-2 rounded-xl border border-[#BBF7D0] bg-[#ECFDF5] p-3 text-xs">
            <label className="flex cursor-pointer items-start gap-2.5">
              <input
                type="radio"
                checked={useSavedDetails}
                onChange={() => onUseSavedDetailsChange(true)}
                className="mt-0.5 h-4 w-4 accent-[#166534]"
              />
              <div>
                <div className="font-bold text-[#14532D]">Gamitin ang saved details ko</div>
                <div className="text-[11px] text-[#166534]">
                  {session.maskedPhone} · {session.maskedAddress}
                </div>
              </div>
            </label>
            <label className="flex cursor-pointer items-center gap-2.5">
              <input
                type="radio"
                checked={!useSavedDetails}
                onChange={() => onUseSavedDetailsChange(false)}
                className="h-4 w-4 accent-[#1B365D]"
              />
              <span className="font-semibold text-[#1C1917]">
                Mag-enter ng bagong address / number
              </span>
            </label>
          </div>
        )}

        {!useSavedDetails && (
          <div className="space-y-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#44403C]">
                Full Name ng Tatanggap *
              </label>
              <input
                type="text"
                required
                autoComplete="name"
                value={receiverName}
                onChange={(e) => onReceiverNameChange(e.target.value)}
                placeholder="Hal. Maria Dela Cruz"
                className="min-h-[44px] w-full rounded-xl border border-[#DDD5C7] bg-white px-3 py-2 text-base text-[#1C1917] focus:border-[#1B365D] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#44403C]">
                Mobile Number (11 digits) *
              </label>
              <input
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                required
                value={receiverPhone}
                onChange={(e) => onReceiverPhoneChange(e.target.value)}
                placeholder="09171234567"
                className="min-h-[44px] w-full rounded-xl border border-[#DDD5C7] bg-white px-3 py-2 text-base text-[#1C1917] focus:border-[#1B365D] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#44403C]">
                Complete Delivery Address *
              </label>
              <textarea
                required
                autoComplete="street-address"
                rows={2}
                value={deliveryAddress}
                onChange={(e) => onDeliveryAddressChange(e.target.value)}
                placeholder="House/Blk/Lot, Street, Barangay, City/Municipality, Province"
                className="w-full rounded-xl border border-[#DDD5C7] bg-white px-3 py-2 text-base text-[#1C1917] focus:border-[#1B365D] focus:outline-none"
              />
            </div>
          </div>
        )}

        <div>
          <label className="mb-1 block text-xs font-semibold text-[#44403C]">
            Note / Landmark (optional)
          </label>
          <input
            type="text"
            value={customerNote}
            onChange={(e) => onCustomerNoteChange(e.target.value)}
            placeholder="Hal. Malapit sa barangay hall / Saturday delivery"
            className="min-h-[44px] w-full rounded-xl border border-[#DDD5C7] bg-white px-3 py-2 text-base text-[#1C1917] focus:border-[#1B365D] focus:outline-none"
          />
        </div>
      </div>
    </>
  );
}
