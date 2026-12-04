'use client';

import { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Card } from '@/components/ui/card';
import { ZoomableImage } from '@/components/ui/zoomable-image';
import { ProductSpecsFields } from './ProductSpecsFields';
import type { ProductSpecs, ProductSpecsFamilyRow, SaveFamilySpecsPayload } from '@/types';
import { variantOwnSpecs } from '@/lib/product-specs';
import { CheckCircle2, ChevronDown, ChevronRight, Loader2, Save, ArrowRight } from 'lucide-react';

interface ProductSpecsFamilyCardProps {
  family: ProductSpecsFamilyRow;
  expanded: boolean;
  onToggleExpand: () => void;
  isSaving: boolean;
  onSave: (payload: SaveFamilySpecsPayload, advanceNext: boolean) => Promise<void>;
}

function buildInitialVariantSpecs(family: ProductSpecsFamilyRow): Record<string, ProductSpecs> {
  const map: Record<string, ProductSpecs> = {};
  for (const v of family.variants) {
    // Show only the variant's own values; shared ones (copied onto it on save) stay in the fields above.
    const own = variantOwnSpecs(v.specs, family.specs);
    map[v.id] = {
      size: own.size || '',
      capacity: own.capacity || '',
      includes: own.includes || '',
    };
  }
  return map;
}

export function ProductSpecsFamilyCard({
  family,
  expanded,
  onToggleExpand,
  isSaving,
  onSave,
}: ProductSpecsFamilyCardProps) {
  const isMultiVariant = family.variants.length > 1;
  const singleVariant = !isMultiVariant ? family.variants[0] : null;

  const [sharedSpecs, setSharedSpecs] = useState<ProductSpecs>(
    () => (singleVariant?.specs || family.specs || {})
  );
  const [variantSpecs, setVariantSpecs] = useState<Record<string, ProductSpecs>>(
    () => buildInitialVariantSpecs(family)
  );

  useEffect(() => {
    setSharedSpecs(singleVariant?.specs || family.specs || {});
    setVariantSpecs(buildInitialVariantSpecs(family));
  }, [family, singleVariant?.specs]);

  const setVariantField = (variantId: string, key: keyof ProductSpecs, val: string) => {
    setVariantSpecs((prev) => ({
      ...prev,
      [variantId]: { ...(prev[variantId] || {}), [key]: val },
    }));
  };

  const buildPayload = (): SaveFamilySpecsPayload => {
    if (!isMultiVariant) {
      return {
        familyId: family.id,
        sharedSpecs,
        applySharedToVariants: true,
        variants: singleVariant && singleVariant.id !== family.id
          ? [{ id: singleVariant.id, specs: sharedSpecs }]
          : undefined,
      };
    }
    return {
      familyId: family.id,
      sharedSpecs,
      applySharedToVariants: true,
      variants: family.variants.map((v) => ({
        id: v.id,
        specs: {
          ...(variantSpecs[v.id] || {}),
          size: variantSpecs[v.id]?.size || '',
          capacity: variantSpecs[v.id]?.capacity || '',
          includes: variantSpecs[v.id]?.includes || '',
        },
      })),
    };
  };

  const updatedLabel = family.specsUpdatedAt
    ? new Date(family.specsUpdatedAt).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })
    : null;

  return (
    <Card className="overflow-hidden">
      <button
        type="button"
        onClick={onToggleExpand}
        className="w-full text-left p-3 sm:p-4 flex items-center gap-3 hover:bg-muted/30 transition-colors"
      >
        <div className="text-muted-foreground shrink-0">
          {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        </div>

        <div className="relative h-12 w-12 rounded-md border overflow-hidden shrink-0 bg-muted" onClick={(e) => e.stopPropagation()}>
          {family.image ? (
            <ZoomableImage src={family.image} alt={family.name} fill className="object-cover" />
          ) : (
            <div className="h-full w-full flex items-center justify-center text-[10px] text-muted-foreground">No photo</div>
          )}
        </div>

        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {family.rank90d !== null && (
              <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                #{family.rank90d}
              </Badge>
            )}
            <span className="font-semibold text-sm sm:text-base break-words">{family.name}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>{family.orderLines90d} orders (90d)</span>
            {family.category && <span>&bull; {family.category}</span>}
            {isMultiVariant && (
              <span>&bull; {family.variantsFilledCount}/{family.variants.length} variants filled</span>
            )}
            {updatedLabel && (
              <span>&bull; Updated {updatedLabel}{family.specsUpdatedBy ? ` by ${family.specsUpdatedBy}` : ''}</span>
            )}
          </div>
        </div>

        <div className="shrink-0">
          {family.isComplete ? (
            <Badge variant="outline" className="border-green-600/40 text-green-700 dark:text-green-400 gap-1">
              <CheckCircle2 className="h-3 w-3" /> Completed
            </Badge>
          ) : (
            <Badge variant="secondary" className="text-amber-700 dark:text-amber-300 bg-amber-100/80 dark:bg-amber-950/60">
              Needs Specs
            </Badge>
          )}
        </div>
      </button>

      {expanded && (
        <div className="border-t bg-muted/10 p-3 sm:p-4 space-y-4">
          <ProductSpecsFields
            value={sharedSpecs}
            onChange={setSharedSpecs}
            category={family.category}
            productName={family.name}
            sharedOnly={isMultiVariant}
          />

          {isMultiVariant && (
            <div className="space-y-2 pt-2 border-t">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Per-Variant Size &amp; Capacity ({family.variants.length})
                </p>
                <span className="text-[11px] text-muted-foreground">
                  Shared fields above apply to all variants on save
                </span>
              </div>
              <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                {family.variants.map((v) => {
                  const vs = variantSpecs[v.id] || {};
                  return (
                    <div
                      key={v.id}
                      className="rounded-md border bg-background p-2.5 grid grid-cols-1 md:grid-cols-12 gap-2 items-center"
                    >
                      <div className="md:col-span-3 min-w-0">
                        <p className="text-sm font-medium truncate" title={v.variantName || v.name}>
                          {v.variantName || v.name}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          ₱{v.sellingPrice.toLocaleString()} &bull; Shelf: {v.shelfStock}
                        </p>
                      </div>
                      <div className="md:col-span-3">
                        <Input
                          value={vs.size || ''}
                          onChange={(e) => setVariantField(v.id, 'size', e.target.value)}
                          placeholder="Size (e.g., 34cm x 36cm H)"
                          className="h-8 text-xs"
                        />
                      </div>
                      <div className="md:col-span-3">
                        <Input
                          value={vs.capacity || ''}
                          onChange={(e) => setVariantField(v.id, 'capacity', e.target.value)}
                          placeholder="Capacity (e.g., 25kg / 6L)"
                          className="h-8 text-xs"
                        />
                      </div>
                      <div className="md:col-span-3">
                        <Input
                          value={vs.includes || ''}
                          onChange={(e) => setVariantField(v.id, 'includes', e.target.value)}
                          placeholder="Includes (if variant-specific)"
                          className="h-8 text-xs"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isSaving}
              onClick={() => onSave(buildPayload(), false)}
            >
              {isSaving ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Save className="h-3.5 w-3.5 mr-1.5" />}
              Save
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={isSaving}
              onClick={() => onSave(buildPayload(), true)}
            >
              {isSaving ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <ArrowRight className="h-3.5 w-3.5 mr-1.5" />}
              Save &amp; Next
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
