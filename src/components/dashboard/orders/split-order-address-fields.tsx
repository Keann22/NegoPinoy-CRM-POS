'use client';

import { Input } from '@/components/ui/input';
import type { SplitShippingDetails } from '@/types/order-split.types';

export const EMPTY_SPLIT_SHIPPING: SplitShippingDetails = {
  name: '',
  phone: '',
  street: '',
  barangay: '',
  city: '',
  province: '',
  region: '',
  postalCode: '',
  deliveryInstructions: '',
};

const FIELDS: Array<{ key: keyof SplitShippingDetails; placeholder: string; wide?: boolean }> = [
  { key: 'name', placeholder: 'Recipient name' },
  { key: 'phone', placeholder: 'Phone number' },
  { key: 'street', placeholder: 'Street / House #', wide: true },
  { key: 'barangay', placeholder: 'Barangay' },
  { key: 'city', placeholder: 'City / Municipality' },
  { key: 'province', placeholder: 'Province' },
  { key: 'region', placeholder: 'Region (optional)' },
  { key: 'postalCode', placeholder: 'Postal code (optional)' },
  { key: 'deliveryInstructions', placeholder: 'Delivery notes (optional)', wide: true },
];

/** Recipient and address for a split order that ships somewhere else. */
export function SplitOrderAddressFields({
  value,
  onChange,
}: {
  value: SplitShippingDetails;
  onChange: (next: SplitShippingDetails) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-2 pt-1">
      {FIELDS.map((f) => (
        <Input
          key={f.key}
          placeholder={f.placeholder}
          className={`h-8 text-xs ${f.wide ? 'col-span-2' : ''}`}
          value={value[f.key] || ''}
          onChange={(e) => onChange({ ...value, [f.key]: e.target.value })}
        />
      ))}
    </div>
  );
}
