'use client';

import React from 'react';
import { ZoomableImage } from '@/components/ui/zoomable-image';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuLabel, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Skeleton } from '@/components/ui/skeleton';
import { ChevronDown, ChevronRight, MoreHorizontal } from 'lucide-react';
import type { FormattedProduct } from '@/types';
import { createClient } from '@/lib/supabase/client';
import { useToast } from '@/hooks/use-toast';
import { featureOnWebsite } from '@/lib/services/website-feature-service';

/** Owners/admins: make this product the one at the top of the customer website. */
function FeatureOnWebsiteItem({ product }: { product: FormattedProduct }) {
  const { toast } = useToast();
  const feature = async () => {
    try {
      await featureOnWebsite(createClient(), product.id);
      toast({ title: 'On the website', description: `"${product.name}" is now at the top of the website.` });
    } catch (e: unknown) {
      toast({ variant: 'destructive', title: 'Could not feature it', description: e instanceof Error ? e.message : String(e) });
    }
  };
  return <DropdownMenuItem onClick={feature}>Feature on website</DropdownMenuItem>;
}

/** Price cell: shows sale price with the regular price struck through when on sale. */
function PriceLabel({ product }: { product: FormattedProduct }) {
  if (product.onSale) {
    return (
      <span className="flex flex-col leading-tight">
        {product.regularPriceLabel && (
          <span className="text-muted-foreground text-xs line-through">{product.regularPriceLabel}</span>
        )}
        <span className="text-green-600 dark:text-green-500 font-medium">
          {product.price} <Badge variant="outline" className="ml-1 border-green-600/40 text-green-600 dark:text-green-500">Sale</Badge>
        </span>
      </span>
    );
  }
  return <>{product.price}</>;
}

interface ProductsTableProps {
  products: FormattedProduct[];
  isLoading: boolean;
  selectedProductIds: string[];
  expandedParents: Set<string>;
  isManagement: boolean | undefined;
  canManageProducts?: boolean;
  onSelectAll: (checked: boolean) => void;
  onSelectOne: (id: string, checked: boolean) => void;
  onToggleExpand: (id: string) => void;
  onViewDetails: (product: FormattedProduct) => void;
  onEdit: (product: FormattedProduct) => void;
  onAdjustStock?: (product: FormattedProduct) => void;
  onViewHistory: (product: FormattedProduct) => void;
  onDelete: (product: FormattedProduct) => void;
  onViewReserved: (product: { id: string; name: string }) => void;
  onViewPacked: (product: { id: string; name: string }) => void;
  onViewAllocated: (product: { id: string; name: string }) => void;
}

type StockTarget = { id: string; name: string };

function unallocatedClass(n: number) {
  return n > 0
    ? 'font-semibold text-emerald-600 dark:text-emerald-400'
    : 'font-medium text-muted-foreground';
}

/**
 * Unallocated = what is physically on the shelf, ready to pick (stored
 * shelf_stock, see shelf-stock-service). Free to sell = unallocated minus
 * orders not picked yet (stock_level). Bundles hold no stock, so they show
 * Free to sell only.
 */
function StockCell({ product, canAdjustStock, onAdjustStock, onViewReserved, onViewPacked, onViewAllocated }: {
  product: FormattedProduct;
  canAdjustStock?: boolean;
  onAdjustStock?: (p: FormattedProduct) => void;
  onViewReserved: (p: StockTarget) => void;
  onViewPacked: (p: StockTarget) => void;
  onViewAllocated: (p: StockTarget) => void;
}) {
  const target = { id: product.id, name: product.variantName || product.name };
  const canAdjust = !!(canAdjustStock && onAdjustStock);
  return (
    <div className="space-y-1 text-sm">
      {product.unallocatedStock != null && (
        <button
          type="button"
          className={`block text-left hover:underline ${unallocatedClass(product.unallocatedStock)}`}
          onClick={() => (canAdjust ? onAdjustStock!(product) : onViewAllocated(target))}
          title={canAdjust ? 'On the shelf, ready to pick. Click to count / adjust.' : 'On the shelf, ready to pick'}
        >
          Unallocated: {product.unallocatedStock}
        </button>
      )}
      <button
        type="button"
        className="block text-left text-muted-foreground hover:underline"
        onClick={() => onViewAllocated(target)}
        title="Unallocated minus orders not picked yet"
      >
        Free to sell: {product.quantityOnHand ?? 0}
      </button>
      {(product.reservedStock || 0) > 0 && (
        <button
          type="button"
          className="block text-left text-amber-600 dark:text-amber-400 hover:underline"
          onClick={() => onViewReserved(target)}
        >
          Reserved: {product.reservedStock}
        </button>
      )}
      {(product.packedStock || 0) > 0 && (
        <button
          type="button"
          className="block text-left text-blue-600 dark:text-blue-400 hover:underline"
          onClick={() => onViewPacked(target)}
        >
          Packed: {product.packedStock}
        </button>
      )}
    </div>
  );
}

/** Warning for pieces still recorded on a main product that has variants. */
function MainProductStockWarning({ product }: { product: FormattedProduct }) {
  const n = product.mainProductShelfStock || 0;
  if (n <= 0) return null;
  return (
    <p
      className="text-xs text-amber-700 dark:text-amber-400"
      title="These pieces are recorded on the main product, not on a variant, so they are not in the Unallocated total. Count the variants on the shelf to move them to the right one."
    >
      +{n} on main product (not on a variant)
    </p>
  );
}

function GroupStockCell({ product, onViewReserved, onViewPacked, onViewAllocated }: {
  product: FormattedProduct;
  onViewReserved: (p: StockTarget) => void;
  onViewPacked: (p: StockTarget) => void;
  onViewAllocated: (p: StockTarget) => void;
}) {
  const totalAvailable = product.children!.reduce((acc, c) => acc + (c.quantityOnHand || 0), 0);
  const totalReserved = product.children!.reduce((acc, c) => acc + (c.reservedStock || 0), 0);
  const totalPacked = product.children!.reduce((acc, c) => acc + (c.packedStock || 0), 0);
  const target = { id: product.id, name: product.name };
  return (
    <div className="space-y-1 text-sm">
      {product.unallocatedStock != null && (
        <button
          type="button"
          className={`block text-left hover:underline ${unallocatedClass(product.unallocatedStock)}`}
          onClick={() => onViewAllocated(target)}
          title="All variations on the shelf, ready to pick"
        >
          Unallocated: {product.unallocatedStock}
        </button>
      )}
      <MainProductStockWarning product={product} />
      <button
        type="button"
        className="block text-left text-muted-foreground hover:underline"
        onClick={() => onViewAllocated(target)}
        title="Unallocated minus orders not picked yet"
      >
        Free to sell: {totalAvailable}
      </button>
      {totalReserved > 0 && (
        <button
          type="button"
          className="block text-left text-amber-600 dark:text-amber-400 hover:underline"
          onClick={() => onViewReserved(target)}
        >
          Reserved: {totalReserved}
        </button>
      )}
      {totalPacked > 0 && (
        <button
          type="button"
          className="block text-left text-blue-600 dark:text-blue-400 hover:underline"
          onClick={() => onViewPacked(target)}
        >
          Packed: {totalPacked}
        </button>
      )}
    </div>
  );
}

/** Phones hide the Inventory column; this short line goes under the name instead. */
function MobileStockLine({ product, canAdjustStock, onAdjustStock }: {
  product: FormattedProduct;
  canAdjustStock?: boolean;
  onAdjustStock?: (p: FormattedProduct) => void;
}) {
  const isGroup = !!(product.children && product.children.length > 0);
  const freeToSell = isGroup
    ? product.children!.reduce((acc, c) => acc + (c.quantityOnHand || 0), 0)
    : product.quantityOnHand ?? 0;
  const canAdjust = !isGroup && !!(canAdjustStock && onAdjustStock);
  return (
    <div className="md:hidden mt-1 text-xs font-normal">
      {product.unallocatedStock != null && (
        <button
          type="button"
          className={`hover:underline ${unallocatedClass(product.unallocatedStock)}`}
          onClick={canAdjust ? () => onAdjustStock!(product) : undefined}
          disabled={!canAdjust}
        >
          Unallocated: {product.unallocatedStock}
        </button>
      )}
      <span className="text-muted-foreground">
        {product.unallocatedStock != null ? ' · ' : ''}Free to sell: {freeToSell}
      </span>
      {isGroup && <MainProductStockWarning product={product} />}
    </div>
  );
}

function ProductActionsMenu({ product, isManagement, canManageProducts, onViewDetails, onEdit, onAdjustStock, onViewHistory, onDelete }: {
  product: FormattedProduct;
  isManagement: boolean | undefined;
  canManageProducts: boolean | undefined;
  onViewDetails: (p: FormattedProduct) => void;
  onEdit: (p: FormattedProduct) => void;
  onAdjustStock?: (p: FormattedProduct) => void;
  onViewHistory: (p: FormattedProduct) => void;
  onDelete: (p: FormattedProduct) => void;
}) {
  const isGroupParent = product.children && product.children.length > 0;
  // Bundles hold no stock of their own (sales explode into components).
  const isBundle = Array.isArray(product.assembly_recipe) && product.assembly_recipe.length > 0;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button aria-haspopup="true" size="icon" variant="ghost">
          <MoreHorizontal className="h-4 w-4" />
          <span className="sr-only">Toggle menu</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>Actions</DropdownMenuLabel>
        <DropdownMenuItem onClick={() => onViewDetails(product)}>View Details</DropdownMenuItem>
        {canManageProducts && (
          <DropdownMenuItem onClick={() => onEdit(product)}>Edit Details</DropdownMenuItem>
        )}
        {canManageProducts && onAdjustStock && !isGroupParent && !isBundle && (
          <DropdownMenuItem onClick={() => onAdjustStock(product)}>Adjust Stock</DropdownMenuItem>
        )}
        <DropdownMenuItem onClick={() => onViewHistory(product)}>View History</DropdownMenuItem>
        {isManagement && !product.parentName && <FeatureOnWebsiteItem product={product} />}
        {isManagement && (
          <DropdownMenuItem
            className="text-destructive focus:text-destructive focus:bg-destructive/10"
            onClick={() => onDelete(product)}
          >
            Delete
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ProductsTable({
  products, isLoading, selectedProductIds, expandedParents, isManagement, canManageProducts,
  onSelectAll, onSelectOne, onToggleExpand,
  onViewDetails, onEdit, onAdjustStock, onViewHistory, onDelete,
  onViewReserved, onViewPacked, onViewAllocated,
}: ProductsTableProps) {
  const allowProductManage = canManageProducts ?? isManagement;
  const allSelected = products.length > 0 && products.every(p => selectedProductIds.includes(p.id));

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-[50px]">
            <Checkbox
              onCheckedChange={(checked) => onSelectAll(!!checked)}
              checked={allSelected}
              aria-label="Select all"
            />
          </TableHead>
          <TableHead className="hidden w-[100px] sm:table-cell">
            <span className="sr-only">Image</span>
          </TableHead>
          <TableHead>Name</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>Price</TableHead>
          <TableHead className="hidden md:table-cell">Location</TableHead>
          <TableHead className="hidden md:table-cell">Inventory</TableHead>
          <TableHead><span className="sr-only">Actions</span></TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {isLoading && Array.from({ length: 10 }).map((_, i) => (
          <TableRow key={i}>
            <TableCell><Skeleton className="h-4 w-4" /></TableCell>
            <TableCell className="hidden sm:table-cell"><Skeleton className="aspect-square rounded-md h-16 w-16" /></TableCell>
            <TableCell><Skeleton className="h-4 w-48" /></TableCell>
            <TableCell><Skeleton className="h-6 w-20 rounded-full" /></TableCell>
            <TableCell><Skeleton className="h-4 w-16" /></TableCell>
            <TableCell className="hidden md:table-cell"><Skeleton className="h-4 w-16" /></TableCell>
            <TableCell className="hidden md:table-cell"><Skeleton className="h-4 w-12" /></TableCell>
            <TableCell><Skeleton className="h-8 w-8" /></TableCell>
          </TableRow>
        ))}

        {products.map((product) => (
          <React.Fragment key={product.id}>
            {/* Parent row */}
            <TableRow data-state={selectedProductIds.includes(product.id) ? 'selected' : undefined}>
              <TableCell>
                <Checkbox
                  onCheckedChange={(checked) => onSelectOne(product.id, !!checked)}
                  checked={selectedProductIds.includes(product.id)}
                  aria-label={`Select product ${product.name}`}
                />
              </TableCell>
              <TableCell className="hidden sm:table-cell">
                <ZoomableImage alt="Product image" className="aspect-square rounded-md object-cover" height={64} src={product.image} width={64} data-ai-hint="product image" />
              </TableCell>
              <TableCell className="font-medium">
                <div className="flex items-center gap-2">
                  {product.children && product.children.length > 0 && (
                    <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => onToggleExpand(product.id)}>
                      {expandedParents.has(product.id) ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                    </Button>
                  )}
                  {product.name}
                  {product.imageSimilarity !== undefined && (
                    <Badge variant="outline" className={`ml-1 ${product.imageSimilarity >= 0.80 ? 'border-emerald-600/40 text-emerald-700 dark:text-emerald-400' : 'border-primary/40 text-primary'}`}>
                      {Math.round(product.imageSimilarity * 100)}% match
                    </Badge>
                  )}
                  {product.children && product.children.length > 0 && (
                    <Badge variant="secondary" className="ml-2">{product.children.length} variations</Badge>
                  )}
                </div>
                <MobileStockLine product={product} canAdjustStock={allowProductManage} onAdjustStock={onAdjustStock} />
              </TableCell>
              <TableCell>
                <Badge variant={product.status.variant}>{product.status.text}</Badge>
              </TableCell>
              <TableCell>
                {product.children && product.children.length > 0
                  ? <span className="text-muted-foreground">-</span>
                  : <PriceLabel product={product} />}
              </TableCell>
              <TableCell className="hidden md:table-cell">{product.shelfLocation || '-'}</TableCell>
              <TableCell className="hidden md:table-cell">
                {product.children && product.children.length > 0
                  ? <GroupStockCell product={product} onViewReserved={onViewReserved} onViewPacked={onViewPacked} onViewAllocated={onViewAllocated} />
                  : <StockCell product={product} canAdjustStock={allowProductManage} onAdjustStock={onAdjustStock} onViewReserved={onViewReserved} onViewPacked={onViewPacked} onViewAllocated={onViewAllocated} />
                }
              </TableCell>
              <TableCell>
                <ProductActionsMenu product={product} isManagement={isManagement} canManageProducts={allowProductManage} onViewDetails={onViewDetails} onEdit={onEdit} onAdjustStock={onAdjustStock} onViewHistory={onViewHistory} onDelete={onDelete} />
              </TableCell>
            </TableRow>

            {/* Child rows (variants) */}
            {expandedParents.has(product.id) && product.children?.map(child => (
              <TableRow key={child.id} className={child.imageSimilarity !== undefined ? 'bg-primary/5' : 'bg-muted/30'} data-state={selectedProductIds.includes(child.id) ? 'selected' : undefined}>
                <TableCell>
                  <Checkbox
                    onCheckedChange={(checked) => onSelectOne(child.id, !!checked)}
                    checked={selectedProductIds.includes(child.id)}
                    aria-label={`Select product ${child.name}`}
                  />
                </TableCell>
                <TableCell className="hidden sm:table-cell">
                  <ZoomableImage alt="Product image" className="aspect-square rounded-md object-cover" height={64} src={child.image} width={64} data-ai-hint="product image" />
                </TableCell>
                <TableCell className="font-medium pl-10">
                  <div className="flex items-center gap-2">
                    <span>└ {child.variantName || child.name}</span>
                    {child.imageSimilarity !== undefined && (
                      <Badge variant="outline" className={child.imageSimilarity >= 0.80 ? 'border-emerald-600/40 text-emerald-700 dark:text-emerald-400' : 'border-primary/40 text-primary'}>
                        {Math.round(child.imageSimilarity * 100)}% match
                      </Badge>
                    )}
                  </div>
                  <MobileStockLine product={{ ...child, parentName: product.name }} canAdjustStock={allowProductManage} onAdjustStock={onAdjustStock} />
                </TableCell>
                <TableCell><Badge variant={child.status.variant}>{child.status.text}</Badge></TableCell>
                <TableCell><PriceLabel product={child} /></TableCell>
                <TableCell className="hidden md:table-cell">{child.shelfLocation || '-'}</TableCell>
                <TableCell className="hidden md:table-cell">
                  <StockCell product={{ ...child, parentName: product.name }} canAdjustStock={allowProductManage} onAdjustStock={onAdjustStock} onViewReserved={onViewReserved} onViewPacked={onViewPacked} onViewAllocated={onViewAllocated} />
                </TableCell>
                <TableCell>
                  <ProductActionsMenu product={{ ...child, parentName: product.name }} isManagement={isManagement} canManageProducts={allowProductManage} onViewDetails={onViewDetails} onEdit={onEdit} onAdjustStock={onAdjustStock} onViewHistory={onViewHistory} onDelete={onDelete} />
                </TableCell>
              </TableRow>
            ))}
          </React.Fragment>
        ))}
      </TableBody>
    </Table>
  );
}
