'use client';

import React from 'react';
import { CheckCircle2, ExternalLink, ImageIcon, X } from 'lucide-react';
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { FileUpload } from '@/components/ui/file-upload';
import type { Control } from 'react-hook-form';
import type { PaymentFormValues } from '@/hooks/useLogPaymentSubmission';

interface PaymentProofFieldProps {
  control: Control<PaymentFormValues>;
  selectedMethod: string;
  copilotPhotoUrl: string | null;
  existingProofUrl: string | null;
  onUseCopilotPhoto: () => void;
  onClearCopilotPhoto: () => void;
}

export function CopilotScreenshotPreview({ url }: { url: string }) {
  return (
    <div className="rounded-xl border bg-muted/30 p-2.5 space-y-2 self-start">
      <div className="text-[11px] font-semibold text-muted-foreground">Messenger Screenshot</div>
      <a href={url} target="_blank" rel="noopener noreferrer" className="block group">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt="Payment proof" className="w-full max-h-[360px] object-contain rounded-lg border bg-background" />
        <span className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-primary group-hover:underline">
          Open full image <ExternalLink className="h-3 w-3" />
        </span>
      </a>
    </div>
  );
}

export function PaymentProofField({
  control,
  selectedMethod,
  copilotPhotoUrl,
  existingProofUrl,
  onUseCopilotPhoto,
  onClearCopilotPhoto,
}: PaymentProofFieldProps) {
  const usingCopilotPhoto = Boolean(existingProofUrl);

  return (
    <FormField
      control={control}
      name="proofOfPayment"
      render={({ field }) => (
        <FormItem>
          <FormLabel>
            Proof of Payment{' '}
            {selectedMethod === 'Cash' ? (
              <span className="text-xs text-muted-foreground">(Optional)</span>
            ) : (
              <span className="text-destructive">*</span>
            )}
          </FormLabel>

          {usingCopilotPhoto && existingProofUrl ? (
            <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/5 p-2.5 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  Using Messenger receipt photo
                </span>
                <button
                  type="button"
                  onClick={onClearCopilotPhoto}
                  className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
                >
                  <X className="h-3 w-3" /> Upload different file
                </button>
              </div>
              <a
                href={existingProofUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline"
              >
                Open full photo <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          ) : (
            <div className="space-y-2">
              {copilotPhotoUrl && (
                <button
                  type="button"
                  onClick={onUseCopilotPhoto}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-blue-500/30 bg-blue-500/10 px-2.5 py-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-500/15"
                >
                  <ImageIcon className="h-3.5 w-3.5" />
                  Use this photo
                </button>
              )}
              <FormControl>
                <FileUpload value={field.value} onChange={field.onChange} multiple={false} />
              </FormControl>
            </div>
          )}
          <FormMessage />
        </FormItem>
      )}
    />
  );
}
