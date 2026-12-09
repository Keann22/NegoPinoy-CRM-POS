'use client';

import { Control, UseFieldArrayReturn, UseFormSetValue, UseFormWatch } from 'react-hook-form';
import { type OrderFormValues, type Product } from '@/lib/schemas/order';
import { FormField, FormControl, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Textarea } from '@/components/ui/textarea';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Trash2, PlusCircle } from 'lucide-react';
import { PRICE_TYPE_LABELS, resolvePrice, selectablePriceTypes, type PriceList, type PriceType } from '@/lib/pricing';
import { useSupplierFlagMap } from '@/hooks/useSupplierFlags';
import { addedQtyByProduct } from '@/lib/supplier-stock/order-flag-check';
import { SupplierFlagLineNotice } from '@/components/dashboard/supplier-stock/supplier-flag-line-notice';
import { SupplierFlagBadge } from '@/components/dashboard/supplier-stock/supplier-flag-badge';

interface OrderItemsPanelProps {
  control: Control<OrderFormValues>;
  watch: UseFormWatch<OrderFormValues>;
  setValue: UseFormSetValue<OrderFormValues>;
  /** Price list per product id; a line's price type stays disabled until its list has loaded. */
  priceLists: Record<string, PriceList>;
  /** Only price managers may type a price; everyone else picks a price type. */
  canManagePrices: boolean;
  currentUserName: string;
  fields: UseFieldArrayReturn<OrderFormValues, 'orderItems'>['fields'];
  remove: UseFieldArrayReturn<OrderFormValues, 'orderItems'>['remove'];
  formStateErrors: any;

  isEditing: boolean;
  subtotal: number;
  totalDiscount: number;
  insuranceFee: number;
  totalAmount: number;
  overpaymentApplied: number;
  shippingFee?: number;
  selectedCustomerStoreCredit?: number;

  productSearch: string;
  onProductSearchChange: (value: string) => void;
  productResults: Product[];
  isSearchingProducts: boolean;
  onProductSelect: (product: Product) => Promise<void>;
  onAddProductClick: () => void;
  canAddProduct?: boolean;
  /** Edit Order: the lines as saved, so only added pieces need the out-at-supplier tick. */
  originalItems?: { productId: string; quantity: number }[];
  chatPrices?: Record<string, number>;
  aiLineHighlights?: Record<string, string>;
}

export function OrderItemsPanel({
  control,
  watch,
  setValue,
  priceLists,
  canManagePrices,
  currentUserName,
  fields,
  remove,
  formStateErrors,
  isEditing,
  subtotal,
  totalDiscount,
  insuranceFee,
  totalAmount,
  overpaymentApplied,
  shippingFee = 0,
  selectedCustomerStoreCredit,
  productSearch,
  onProductSearchChange,
  productResults,
  isSearchingProducts,
  onProductSelect,
  onAddProductClick,
  canAddProduct = true,
  originalItems = [],
  chatPrices,
  aiLineHighlights,
}: OrderItemsPanelProps) {
  const includeInsurance = watch('includeInsurance');
  // Items out at the supplier (owner, 2026-11-20): warn and ask for the customer's OK.
  const { flags: supplierFlags } = useSupplierFlagMap();
  const addedQty = addedQtyByProduct(watch('orderItems') || [], originalItems);

  return (
    <div className="md:col-span-2 space-y-4">
      {/* Order items table */}
      <div>
        <FormLabel>Order Items</FormLabel>
        <div className="space-y-2 mt-2 rounded-lg border">
          <div className="flex gap-2 p-2 font-medium text-muted-foreground text-sm items-center">
            <span className="flex-1">Product</span>
            <span className="w-20 text-right">Qty</span>
            <span className="w-24 text-right">Price</span>
            <span className="w-24 text-right">Discount</span>
            <span className="w-8"></span>
          </div>
          {fields.map((field, index) => {
            const priceList = priceLists[field.productId];
            const priceType = watch(`orderItems.${index}.priceType`);
            const typeOptions: PriceType[] = priceList ? selectablePriceTypes(priceList) : [];
            // Installment and custom are never picked directly, but must be listed while they are the current value.
            if (priceType && !typeOptions.includes(priceType)) typeOptions.push(priceType);
            const currentSellingPrice = Number(watch(`orderItems.${index}.sellingPriceAtSale`) || 0);
            const chatQuoted = chatPrices?.[field.productId];
            const chatQuoteDiffers = chatQuoted != null && Math.abs(chatQuoted - currentSellingPrice) > 1;
            const chatQuotePhrase = aiLineHighlights?.[field.productId];
            return (
            <div key={field.id} className={`px-2 pb-2 ${chatQuotePhrase ? 'bg-blue-500/5 border-l-2 border-l-blue-500 rounded-r' : ''}`}>
            <div className="flex gap-2 items-center">
              <div className="flex-1 min-w-0 pr-2">
                <p className="text-sm font-medium truncate">{field.productName}</p>
                {chatQuotePhrase && (
                  <p className="text-[11px] text-blue-700 dark:text-blue-300 truncate">From chat: &ldquo;{chatQuotePhrase}&rdquo;</p>
                )}
                {chatQuoteDiffers && (
                  <p className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                    Customer was told ₱{chatQuoted.toLocaleString('en-PH')} in chat
                  </p>
                )}
                <Select
                  value={priceType ?? ''}
                  disabled={!priceList}
                  onValueChange={(value) => {
                    // Inside a <form>, Radix Select also fires this (with '') when the value is
                    // changed from code to custom/installment — only act on a real pick.
                    if (!priceList || !selectablePriceTypes(priceList).includes(value as PriceType)) return;
                    setValue(`orderItems.${index}.priceType`, value as PriceType);
                    setValue(`orderItems.${index}.sellingPriceAtSale`, resolvePrice(priceList, value as PriceType));
                    setValue(`orderItems.${index}.priceOverrideReason`, null);
                    setValue(`orderItems.${index}.priceOverrideBy`, null);
                  }}
                >
                  <SelectTrigger className="mt-1 h-7 w-44 max-w-full text-xs"><SelectValue placeholder="Choose price type" /></SelectTrigger>
                  <SelectContent>
                    {typeOptions.map(type => (
                      <SelectItem key={type} value={type} disabled={type === 'installment' || type === 'custom'} className="text-xs">
                        {PRICE_TYPE_LABELS[type]}
                        {type !== 'custom' && priceList ? ` — ₱${resolvePrice(priceList, type).toFixed(2)}` : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="w-20 shrink-0">
                <FormField control={control} name={`orderItems.${index}.quantity`} render={({ field: f }) => (
                  <FormItem><FormControl><Input type="number" className="h-8 w-full text-right" {...f} /></FormControl></FormItem>
                )} />
              </div>
              <div className="w-24 shrink-0">
                <FormField control={control} name={`orderItems.${index}.sellingPriceAtSale`} render={({ field: f }) => (
                  <FormItem><FormControl>
                    <Input type="number" step="0.01" className={`h-8 w-full text-right ${canManagePrices ? '' : 'bg-muted'}`}
                      title={canManagePrices ? undefined : 'Prices come from the price list. Ask an Admin for a custom price.'}
                      {...f} readOnly={!canManagePrices}
                      onChange={(e) => {
                        f.onChange(e);
                        // A hand-typed price is a custom price: it needs a reason and records who set it.
                        setValue(`orderItems.${index}.priceType`, 'custom');
                        setValue(`orderItems.${index}.priceOverrideBy`, currentUserName);
                      }} />
                  </FormControl></FormItem>
                )} />
              </div>
              <div className="w-24 shrink-0">
                <FormField control={control} name={`orderItems.${index}.discount`} render={({ field: f }) => (
                  <FormItem>
                    <FormControl>
                      <Input type="number" step="0.01" className="h-8 w-full text-right" placeholder="0.00"
                        {...f} onChange={e => f.onChange(e.target.value === '' ? 0 : e.target.value)} value={f.value ?? 0} />
                    </FormControl>
                  </FormItem>
                )} />
              </div>
              <div className="w-8 shrink-0 flex justify-end">
                <Button type="button" variant="ghost" size="icon" className="h-8 w-8 text-destructive" onClick={() => remove(index)}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </div>
            {supplierFlags[field.productId] && (
              <SupplierFlagLineNotice
                flag={supplierFlags[field.productId]}
                addedQty={Math.max(0, addedQty.get(field.productId) || 0)}
                checked={!!watch(`orderItems.${index}.supplierFlagAck`)}
                onCheckedChange={(v) => setValue(`orderItems.${index}.supplierFlagAck`, v)}
              />
            )}
            {priceType === 'custom' && (
              <FormField control={control} name={`orderItems.${index}.priceOverrideReason`} render={({ field: f }) => (
                <FormItem className="mt-1">
                  <FormControl>
                    <Input className="h-8 text-xs" placeholder="Reason for the custom price (required)"
                      {...f} value={f.value ?? ''} readOnly={!canManagePrices} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )} />
            )}
            </div>
            );
          })}
          {fields.length === 0 && <p className="text-sm text-center text-muted-foreground py-8">No items added to order.</p>}
        </div>
        <FormMessage>{formStateErrors.orderItems?.message || formStateErrors.orderItems?.root?.message}</FormMessage>
      </div>

      {/* Product search */}
      <Command className="rounded-lg border h-auto" shouldFilter={false}>
        <CommandInput placeholder="Search to add products..." value={productSearch} onValueChange={onProductSearchChange} />
        {productSearch.length > 0 && (
          <CommandList>
            {isSearchingProducts && <CommandItem disabled>Searching...</CommandItem>}
            {productResults.length > 0 && (
              <CommandGroup>
                {productResults.map((p) => (
                  <CommandItem
                    value={p.name.toLowerCase()}
                    key={p.id}
                    onSelect={() => onProductSelect(p)}
                  >
                    <div className="flex justify-between w-full items-center">
                      <div className="flex items-center gap-2 min-w-0 pr-2">
                        <span className="truncate">{p.name}</span>
                        {supplierFlags[p.id] && <SupplierFlagBadge flag={supplierFlags[p.id]} />}
                        {p.hasVariants && (
                          <span className="text-[10px] font-semibold text-amber-700 bg-amber-100 dark:bg-amber-950/60 dark:text-amber-300 px-1.5 py-0.5 rounded border border-amber-200 dark:border-amber-800 shrink-0">
                            Has Variants
                          </span>
                        )}
                      </div>
                      {p.hasVariants ? (
                        <span className="text-xs font-medium text-indigo-600 dark:text-indigo-400 shrink-0">
                          Choose variant &rarr;
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground shrink-0">Stock: {p.quantityOnHand}</span>
                      )}
                    </div>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {productSearch.length > 0 && !isSearchingProducts && canAddProduct && (
              <CommandGroup>
                <CommandItem
                  value={productSearch + ' add_new'}
                  onSelect={onAddProductClick}
                  className="text-primary font-medium cursor-pointer"
                >
                  <PlusCircle className="mr-2 h-4 w-4" /> Add new product &quot;{productSearch}&quot;
                </CommandItem>
              </CommandGroup>
            )}
            {!isSearchingProducts && productResults.length === 0 && productSearch.length > 1 && (
              <CommandEmpty>
                <div className="py-2 text-center text-xs text-muted-foreground">
                  <p>No products found for &ldquo;{productSearch}&rdquo;.</p>
                  {!canAddProduct && (
                    <p className="mt-1 text-[11px] text-amber-600">
                      Need a new catalog item? Please request it from an Inventory Manager or Admin.
                    </p>
                  )}
                </div>
              </CommandEmpty>
            )}
          </CommandList>
        )}
      </Command>

      {/* Totals summary */}
      <div className="pt-4 space-y-2 text-right">
        <div className="flex justify-between"><p className="text-muted-foreground">Subtotal</p><p>₱{subtotal.toFixed(2)}</p></div>
        <div className="flex justify-between text-destructive"><p className="text-destructive">Discount</p><p>- ₱{totalDiscount.toFixed(2)}</p></div>
        {includeInsurance && <div className="flex justify-between text-muted-foreground"><p>Insurance Fee (1%)</p><p>+ ₱{insuranceFee.toFixed(2)}</p></div>}
        {shippingFee > 0 && <div className="flex justify-between text-muted-foreground"><p>Shipping Fee</p><p>+ ₱{shippingFee.toFixed(2)}</p></div>}
        {isEditing && overpaymentApplied > 0 && <div className="flex justify-between text-green-600"><p>Store Credit Used</p><p>- ₱{overpaymentApplied.toFixed(2)}</p></div>}
        <div className="flex justify-between font-bold text-lg"><p>Total</p><p>₱{totalAmount.toFixed(2)}</p></div>
        {!isEditing && overpaymentApplied > 0 && (
          <div className="flex justify-between text-green-600 text-sm pt-1 border-t border-dashed">
            <p>Paid with store credit</p>
            <p>₱{overpaymentApplied.toFixed(2)}</p>
          </div>
        )}
      </div>

      {/* Apply store credit — create mode only, when customer has store credit */}
      {!isEditing && (selectedCustomerStoreCredit ?? 0) > 0 && (
        <FormField control={control} name="applyOverpayment" render={({ field }) => (
          <FormItem className="flex flex-row items-start space-x-3 space-y-0 rounded-md border p-4 border-green-500/30 bg-green-500/5">
            <FormControl><Checkbox checked={field.value} onCheckedChange={field.onChange} /></FormControl>
            <div className="space-y-1 leading-none">
              <FormLabel className="text-green-700">Apply Store Credit (₱{(selectedCustomerStoreCredit ?? 0).toFixed(2)} available)</FormLabel>
              <p className="text-xs text-muted-foreground">Use the customer&apos;s store credit to pay for this order.</p>
            </div>
          </FormItem>
        )} />
      )}

      {/* Insurance toggle */}
      <FormField control={control} name="includeInsurance" render={({ field }) => (
        <FormItem className="flex flex-row items-start space-x-3 space-y-0 rounded-md border p-4">
          <FormControl><Checkbox checked={field.value} onCheckedChange={field.onChange} /></FormControl>
          <div className="space-y-1 leading-none">
            <FormLabel>Include 1% Shipping Insurance</FormLabel>
            <p className="text-xs text-muted-foreground">You can optionally remove the insurance fee for this order.</p>
          </div>
        </FormItem>
      )} />

      {/* Tracking Number */}
      <FormField control={control} name="trackingNumber" render={({ field }) => (
        <FormItem>
          <FormLabel>Tracking Number</FormLabel>
          <FormControl><Input placeholder="Enter tracking number if shipped" {...field} value={field.value ?? ''} /></FormControl>
          <FormMessage />
        </FormItem>
      )} />

      {/* Notes */}
      <FormField control={control} name="shippingDetails" render={({ field }) => (
        <FormItem>
          <FormLabel>Notes / Remarks</FormLabel>
          <FormControl>
            <Textarea placeholder="Add any notes about this order, e.g. delivery instructions, special requests..." className="resize-none" rows={3} {...field} value={field.value ?? ''} />
          </FormControl>
          <FormMessage />
        </FormItem>
      )} />
    </div>
  );
}
