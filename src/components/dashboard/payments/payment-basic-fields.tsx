'use client';

import { format } from 'date-fns';
import { AlertCircle, CalendarIcon } from 'lucide-react';
import type { UseFormReturn } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { PaymentFormValues } from '@/hooks/useLogPaymentSubmission';
import { cn } from '@/lib/utils';

interface PaymentBasicFieldsProps {
  form: UseFormReturn<PaymentFormValues>;
  availableMethods: string[];
  selectedMethod: string;
  isStoreCredit: boolean;
  isSplit: boolean;
  customerCredit: number;
  hasPendingCreditPayment: boolean;
  maxStoreCreditUsable: number;
  onMethodChange: (value: string) => void;
}

export function PaymentBasicFields({
  form,
  availableMethods,
  selectedMethod,
  isStoreCredit,
  isSplit,
  customerCredit,
  hasPendingCreditPayment,
  maxStoreCreditUsable,
  onMethodChange,
}: PaymentBasicFieldsProps) {
  return (
    <>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <FormField
          control={form.control}
          name="paymentDate"
          render={({ field }) => (
            <FormItem className="flex flex-col">
              <FormLabel>Payment Date</FormLabel>
              <Popover modal={false}>
                <PopoverTrigger asChild>
                  <FormControl>
                    <Button variant="outline" className={cn('w-full pl-3 text-left font-normal', !field.value && 'text-muted-foreground')}>
                      {field.value ? format(field.value, 'PPP') : <span>Pick a date</span>}
                      <CalendarIcon className="ml-auto h-4 w-4 opacity-50" />
                    </Button>
                  </FormControl>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <Calendar mode="single" selected={field.value} onSelect={field.onChange} initialFocus />
                </PopoverContent>
              </Popover>
              <FormMessage />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="paymentMethod"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Payment Method</FormLabel>
              <Select onValueChange={onMethodChange} value={field.value}>
                <FormControl>
                  <SelectTrigger><SelectValue placeholder="Select method" /></SelectTrigger>
                </FormControl>
                <SelectContent>
                  {availableMethods.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}
                </SelectContent>
              </Select>
              <FormMessage />
            </FormItem>
          )}
        />
      </div>

      {customerCredit > 0.009 && (
        <div className="space-y-1">
          <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
            Customer has ₱{customerCredit.toFixed(2)} store credit
          </p>
          {hasPendingCreditPayment && (
            <div className="flex items-center gap-1 text-[11px] text-amber-600 bg-amber-50 dark:bg-amber-950/40 dark:text-amber-300 p-1.5 rounded border border-amber-200 dark:border-amber-800">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>Credit came from a payment not yet verified by owners.</span>
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <FormField
          control={form.control}
          name="amount"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{isSplit ? 'Whole GCash amount (₱)' : isStoreCredit ? 'Store credit to use (₱)' : 'Amount (₱)'}</FormLabel>
              <FormControl>
                <Input type="number" step="0.01" max={isStoreCredit ? maxStoreCreditUsable : undefined} placeholder="0.00" {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        {!isStoreCredit && selectedMethod !== 'Cash' && (
          <FormField
            control={form.control}
            name="referenceNumber"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Reference # <span className="text-xs text-muted-foreground">(Optional)</span></FormLabel>
                <FormControl><Input placeholder="e.g. 7047441297305" {...field} /></FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        )}
      </div>
    </>
  );
}
