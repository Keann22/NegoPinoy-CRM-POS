'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  CheckCircle2,
  Minus,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Trash2,
} from 'lucide-react';
import { useShopCart } from '@/components/shop/ShopCartContext';
import { ShopCheckoutDetailsForm } from '@/components/shop/ShopCheckoutDetailsForm';
import { ShopImage } from '@/components/shop/ShopImage';
import { ShopSuggestedRail } from '@/components/shop/ShopSuggestedRail';
import { computePaymentPlanBreakdown } from '@/lib/shop/shop-rules';
import type {
  MessengerShopPaymentType,
  ShopSessionContext,
  ShopSuggestionsResponse,
} from '@/types';

const peso = (n: number) => `₱${Math.round(n).toLocaleString('en-PH')}`;

export function ShopCartCheckoutView() {
  const router = useRouter();
  const { items, token, cartSubtotal, updateQty, removeItem, clearCart, withToken } = useShopCart();

  const [session, setSession] = useState<ShopSessionContext | null>(null);
  const [suggestions, setSuggestions] = useState<ShopSuggestionsResponse | null>(null);
  const [paymentType, setPaymentType] = useState<MessengerShopPaymentType>('COD');
  const appliedPreferredPaymentRef = useRef(false);

  const [includeInsurance, setIncludeInsurance] = useState(true);
  const [useSavedDetails, setUseSavedDetails] = useState(false);

  const [receiverName, setReceiverName] = useState('');
  const [receiverPhone, setReceiverPhone] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [customerNote, setCustomerNote] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [idempotencyKey] = useState(() =>
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`
  );

  useEffect(() => {
    if (!token) return;
    fetch(`/api/public/shop/orders?t=${encodeURIComponent(token)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { session?: ShopSessionContext } | null) => {
        if (!data?.session) return;
        setSession(data.session);
        if (data.session.hasSavedDetails) {
          setUseSavedDetails(true);
        }
        if (
          !appliedPreferredPaymentRef.current &&
          data.session.preferredPayment &&
          !(data.session.preferredPayment === 'Installment' && data.session.hasOverdueInstallment)
        ) {
          appliedPreferredPaymentRef.current = true;
          setPaymentType(data.session.preferredPayment);
        }
      })
      .catch(() => undefined);
  }, [token]);

  const anchorParentId = items[0]?.parentProductId || '';
  const excludeKey = useMemo(
    () =>
      Array.from(
        new Set(items.flatMap((i) => [i.productId, i.parentProductId]).filter(Boolean))
      ).join(','),
    [items]
  );

  useEffect(() => {
    if (items.length === 0) {
      setSuggestions(null);
      return;
    }
    const params = new URLSearchParams({ mode: 'cart', limit: '4' });
    if (token) params.set('t', token);
    if (anchorParentId) params.set('anchor', anchorParentId);
    if (excludeKey) params.set('exclude', excludeKey);

    fetch(`/api/public/shop/suggestions?${params.toString()}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: ShopSuggestionsResponse | null) => {
        if (data?.suggestions) setSuggestions(data);
      })
      .catch(() => undefined);
  }, [token, anchorParentId, excludeKey, items.length]);

  const isInstallmentFirstTimer = !(session?.hasPastInstallment ?? false);
  const installmentSubtotal = useMemo(
    () =>
      isInstallmentFirstTimer
        ? items.reduce((s, i) => s + (i.installmentPrice ?? i.unitPrice) * i.quantity, 0)
        : cartSubtotal,
    [isInstallmentFirstTimer, items, cartSubtotal]
  );
  const effectiveSubtotal = paymentType === 'Installment' ? installmentSubtotal : cartSubtotal;
  const insuranceFee = useMemo(
    () => (includeInsurance ? Math.round(effectiveSubtotal * 0.01 * 100) / 100 : 0),
    [includeInsurance, effectiveSubtotal]
  );
  const total = Math.round((effectiveSubtotal + insuranceFee) * 100) / 100;
  const cashTotalWithIns =
    Math.round(
      (cartSubtotal + (includeInsurance ? Math.round(cartSubtotal * 0.01 * 100) / 100 : 0)) * 100
    ) / 100;
  const instTotalWithIns =
    Math.round(
      (installmentSubtotal +
        (includeInsurance ? Math.round(installmentSubtotal * 0.01 * 100) / 100 : 0)) *
        100
    ) / 100;
  const plan = computePaymentPlanBreakdown(cashTotalWithIns, instTotalWithIns);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || items.length === 0) return;
    setError(null);
    setSubmitting(true);

    try {
      const res = await fetch('/api/public/shop/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token,
          idempotencyKey,
          items: items.map((i) => ({ productId: i.productId, quantity: i.quantity })),
          paymentType,
          includeInsurance,
          useSavedDetails,
          receiverName,
          receiverPhone,
          deliveryAddress,
          customerNote,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        orderCode?: string;
        receiptToken?: string;
        error?: string;
      };
      if (!res.ok || !json.orderCode) {
        setError(json.error || 'Hindi na-submit ang order. Pakitingnan po ang detalye.');
        return;
      }
      clearCart();
      const orderPath = json.receiptToken
        ? `/shop/order/${json.orderCode}?r=${encodeURIComponent(json.receiptToken)}`
        : `/shop/order/${json.orderCode}`;
      router.push(withToken(orderPath));
    } catch {
      setError('Nagkaroon ng network error. Pakisubukan po ulit.');
    } finally {
      setSubmitting(false);
    }
  };

  if (items.length === 0) {
    return (
      <div className="space-y-4 rounded-2xl border border-dashed border-[#D6CEC0] bg-white p-8 text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#F5F0E6] text-[#1B365D]">
          <ShoppingBag className="h-7 w-7" />
        </div>
        <div className="space-y-1">
          <p className="font-[var(--font-shop-display)] text-base font-extrabold text-[#1C1917]">
            Walang laman ang cart ninyo.
          </p>
          <p className="text-xs text-[#6B635B]">
            Pili lang po sa catalog — pwede ang COD, 20% Lay-away, o Installment.
          </p>
        </div>
        <Link
          href={withToken('/shop')}
          className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#C83E2B] px-5 py-2.5 text-xs font-bold text-white shadow-xs"
        >
          Maghanap ng Produkto
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="font-[var(--font-shop-display)] text-lg font-extrabold text-[#1B365D]">
          Your Order Cart
        </h1>
        <Link
          href={withToken('/shop')}
          className="text-xs font-bold text-[#C83E2B] hover:underline"
        >
          + Add more items
        </Link>
      </div>

      {/* Cart Items */}
      <div className="divide-y divide-[#F0EAE0] rounded-2xl border border-[#E8E1D5] bg-white shadow-[0_1px_3px_rgba(27,54,93,0.05)]">
        {items.map((item) => (
          <div key={item.productId} className="flex items-center gap-3 p-3.5">
            <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-[#EFE9DE] bg-[#F8F5F0]">
              <ShopImage
                src={item.imageUrl}
                alt={item.productName}
                sizes="64px"
                className="object-contain p-1"
              />
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-bold text-[#1C1917]">{item.productName}</div>
              <div className="text-[11px] text-[#6B635B]">
                {item.variantLabel} · {peso(item.unitPrice)}
              </div>
              <div className="mt-2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => updateQty(item.productId, item.quantity - 1)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#DDD5C7] bg-[#FAF7F2] text-[#1C1917] active:scale-95"
                  aria-label="Decrease quantity"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <span className="w-6 text-center text-xs font-extrabold">{item.quantity}</span>
                <button
                  type="button"
                  onClick={() => updateQty(item.productId, item.quantity + 1)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#DDD5C7] bg-[#FAF7F2] text-[#1C1917] active:scale-95"
                  aria-label="Increase quantity"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => removeItem(item.productId)}
                  className="ml-auto flex h-8 w-8 items-center justify-center rounded-lg text-[#8A8177] hover:text-[#C83E2B]"
                  aria-label="Remove item"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="text-right font-[var(--font-shop-display)] text-sm font-extrabold text-[#1C1917]">
              {peso(item.unitPrice * item.quantity)}
            </div>
          </div>
        ))}
      </div>

      {/* Complementary Cart Upsell */}
      {suggestions && suggestions.suggestions.length > 0 && (
        <div className="rounded-2xl border border-[#E8E1D5] bg-[#FAF7F2] p-3.5">
          <ShopSuggestedRail data={suggestions} showQuickAdd compact />
        </div>
      )}

      {/* Payment & Delivery Details */}
      <ShopCheckoutDetailsForm
        session={session}
        paymentType={paymentType}
        onPaymentTypeChange={setPaymentType}
        plan={plan}
        useSavedDetails={useSavedDetails}
        onUseSavedDetailsChange={setUseSavedDetails}
        receiverName={receiverName}
        onReceiverNameChange={setReceiverName}
        receiverPhone={receiverPhone}
        onReceiverPhoneChange={setReceiverPhone}
        deliveryAddress={deliveryAddress}
        onDeliveryAddressChange={setDeliveryAddress}
        customerNote={customerNote}
        onCustomerNoteChange={setCustomerNote}
      />

      {/* Order Summary */}
      <div className="space-y-2.5 rounded-2xl border border-[#E8E1D5] bg-white p-4 text-xs shadow-[0_1px_3px_rgba(27,54,93,0.05)]">
        <div className="flex justify-between text-[#57534E]">
          <span>Items Subtotal</span>
          <span className="font-semibold text-[#1C1917]">{peso(effectiveSubtotal)}</span>
        </div>
        <label className="flex cursor-pointer items-center justify-between text-[#57534E]">
          <span className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={includeInsurance}
              onChange={(e) => setIncludeInsurance(e.target.checked)}
              className="h-4 w-4 accent-[#166534]"
            />
            <ShieldCheck className="h-4 w-4 text-[#166534]" />
            <span>Courier Protection Insurance (1%)</span>
          </span>
          <span className="font-semibold text-[#1C1917]">{peso(insuranceFee)}</span>
        </label>
        <div className="flex justify-between border-t border-[#F0EAE0] pt-2.5 text-sm font-extrabold text-[#1C1917]">
          <span>Estimated Total</span>
          <span className="font-[var(--font-shop-display)] text-base text-[#C83E2B]">
            {peso(total)}
          </span>
        </div>
        <p className="text-[11px] leading-relaxed text-[#6B635B]">
          * Ang shipping fee ay kinukwenta ng courier (SPX / J&T) sa pag-book at ibabalita ng aming team sa Messenger.
        </p>
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-2xl border border-[#FECDD3] bg-[#FFF1F2] p-3.5 text-xs text-[#BE123C]">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="font-medium">{error}</span>
        </div>
      )}

      {/* Sticky Safe-Area Submit Bar */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[#E8E1D5] bg-white px-3.5 pt-2.5 pb-[calc(env(safe-area-inset-bottom)+10px)] shadow-[0_-4px_12px_rgba(28,25,23,0.06)]">
        <div className="mx-auto max-w-2xl">
          <button
            type="submit"
            disabled={submitting}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#C83E2B] px-4 py-3 text-sm font-extrabold text-white shadow-sm transition-transform active:scale-[0.99] disabled:opacity-50"
          >
            <CheckCircle2 className="h-4 w-4" />
            <span>{submitting ? 'Sine-send ang order...' : `Place Order (${peso(total)})`}</span>
          </button>
        </div>
      </div>
    </form>
  );
}
