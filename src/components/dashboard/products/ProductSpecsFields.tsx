'use client';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import type { ProductSpecs } from '@/types';
import {
  formatProductSpecsLine,
  getCategorySpecGuide,
  STOVE_OPTIONS,
} from '@/lib/product-specs';
import { Bot, Info } from 'lucide-react';

interface ProductSpecsFieldsProps {
  value: ProductSpecs;
  onChange: (next: ProductSpecs) => void;
  category?: string | null;
  productName?: string | null;
  /** When true, hides per-variant Size & Capacity (used for parent products with variations). */
  sharedOnly?: boolean;
  compact?: boolean;
}

export function ProductSpecsFields({
  value,
  onChange,
  category,
  productName,
  sharedOnly = false,
  compact = false,
}: ProductSpecsFieldsProps) {
  const guide = getCategorySpecGuide(category, productName);
  const previewLine = formatProductSpecsLine(value);

  const setField = (key: keyof ProductSpecs, val: string) => {
    onChange({ ...value, [key]: val });
  };

  const activeStoveTokens = new Set(
    (value.stove || '')
      .split(/[,/|]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );

  const toggleStove = (option: string) => {
    if (option === 'N/A') {
      setField('stove', activeStoveTokens.has('n/a') ? '' : 'N/A');
      return;
    }
    const current = (value.stove || '')
      .split(/[,/|]+/)
      .map((s) => s.trim())
      .filter((s) => s && s.toLowerCase() !== 'n/a');
    const exists = current.some((s) => s.toLowerCase() === option.toLowerCase());
    const next = exists
      ? current.filter((s) => s.toLowerCase() !== option.toLowerCase())
      : [...current, option];
    setField('stove', next.join(', '));
  };

  return (
    <div className={compact ? 'space-y-2.5' : 'space-y-3'}>
      <div className="flex items-start gap-2 rounded-md bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/70 dark:border-blue-900 px-3 py-2 text-xs text-blue-900 dark:text-blue-200">
        <Info className="h-3.5 w-3.5 mt-0.5 shrink-0" />
        <div>
          <span>{guide.hint}</span>
          {sharedOnly && (
            <span className="block text-[11px] opacity-85 mt-0.5">
              Shared across all variants below. Set individual Size and Capacity per variant.
            </span>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {!sharedOnly && (
          <div className="space-y-1">
            <Label className="text-xs">Size / Dimensions</Label>
            <Input
              value={value.size || ''}
              onChange={(e) => setField('size', e.target.value)}
              placeholder={guide.placeholders.size}
              className="h-8 text-sm"
            />
          </div>
        )}

        {!sharedOnly && (
          <div className="space-y-1">
            <Label className="text-xs">Capacity</Label>
            <Input
              value={value.capacity || ''}
              onChange={(e) => setField('capacity', e.target.value)}
              placeholder={guide.placeholders.capacity}
              className="h-8 text-sm"
            />
          </div>
        )}

        <div className="space-y-1">
          <Label className="text-xs">Material &amp; Thickness</Label>
          <Input
            value={value.material || ''}
            onChange={(e) => setField('material', e.target.value)}
            placeholder={guide.placeholders.material}
            className="h-8 text-sm"
          />
        </div>

        <div className="space-y-1">
          <Label className="text-xs">What&apos;s Included</Label>
          <Input
            value={value.includes || ''}
            onChange={(e) => setField('includes', e.target.value)}
            placeholder={guide.placeholders.includes}
            className="h-8 text-sm"
          />
        </div>

        <div className="space-y-1.5 sm:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label className="text-xs">Stove Compatibility</Label>
            <div className="flex flex-wrap gap-1">
              {STOVE_OPTIONS.map((opt) => {
                const active = activeStoveTokens.has(opt.toLowerCase());
                return (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => toggleStove(opt)}
                    className={`px-2 py-0.5 rounded text-[11px] border transition-colors ${
                      active
                        ? 'bg-primary text-primary-foreground border-primary'
                        : 'bg-muted/40 hover:bg-muted text-muted-foreground border-border'
                    }`}
                  >
                    {opt}
                  </button>
                );
              })}
            </div>
          </div>
          <Input
            value={value.stove || ''}
            onChange={(e) => setField('stove', e.target.value)}
            placeholder={guide.placeholders.stove}
            className="h-8 text-sm"
          />
        </div>

        <div className="space-y-1">
          <Label className="text-xs">Best For</Label>
          <Input
            value={value.bestFor || ''}
            onChange={(e) => setField('bestFor', e.target.value)}
            placeholder={guide.placeholders.bestFor}
            className="h-8 text-sm"
          />
        </div>

        <div className="space-y-1">
          <Label className="text-xs">Extra Notes (Optional)</Label>
          <Input
            value={value.notes || ''}
            onChange={(e) => setField('notes', e.target.value)}
            placeholder={guide.placeholders.notes}
            className="h-8 text-sm"
          />
        </div>
      </div>

      {previewLine && (
        <div className="flex items-start gap-2 rounded-md bg-muted/60 border px-2.5 py-1.5 text-[11px] text-muted-foreground">
          <Bot className="h-3.5 w-3.5 mt-0.5 shrink-0 text-primary" />
          <div className="min-w-0 break-words">
            <Badge variant="outline" className="mr-1.5 text-[10px] py-0 px-1">
              Chatbot Preview
            </Badge>
            <span className="font-mono">{previewLine}</span>
          </div>
        </div>
      )}
    </div>
  );
}
