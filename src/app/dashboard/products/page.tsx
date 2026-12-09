'use client';

import { Button } from '@/components/ui/button';
import {
  Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle,
} from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Input } from '@/components/ui/input';
import Link from 'next/link';
import { Ruler } from 'lucide-react';
import { AddProductDialog, EditProductDialog } from '@/components/dashboard/product-dialog';
import { BulkUploadProductsDialog } from '@/components/dashboard/bulk-upload-products-dialog';
import { ReservedStockDialog } from '@/components/dashboard/reserved-stock-dialog';
import { ViewProductHistoryDialog } from '@/components/dashboard/view-product-history-dialog';
import { ViewProductDetailsDialog } from '@/components/dashboard/view-product-details-dialog';
import { ProductUnallocatedStockDialog } from '@/components/dashboard/products/product-unallocated-stock-dialog';
import { ProductsTable } from '@/components/dashboard/products/ProductsTable';
import { ActiveImageSearchBanner, ImageSearchButton } from '@/components/dashboard/products/ImageSearchDialog';
import { useProductsPage } from '@/hooks/useProductsPage';

export type { FormattedProduct } from '@/types';

export default function ProductsPage() {
  const {
    deletingProduct,
    setDeletingProduct,
    editingProduct,
    setEditingProduct,
    adjustingStockProduct,
    setAdjustingStockProduct,
    viewingDetailsProduct,
    setViewingDetailsProduct,
    viewingHistoryProduct,
    setViewingHistoryProduct,
    selectedProductIds,
    setSelectedProductIds,
    showBulkDeleteConfirm,
    setShowBulkDeleteConfirm,
    currentPage,
    setCurrentPage,
    rowsPerPage,
    setRowsPerPage,
    searchTerm,
    setSearchTerm,
    stockFilter,
    setStockFilter,
    categoryFilter,
    setCategoryFilter,
    supplierFilter,
    setSupplierFilter,
    categories,
    suppliers,
    expandedParents,
    setExpandedParents,
    viewingReservedProduct,
    setViewingReservedProduct,
    viewingPackedProduct,
    setViewingPackedProduct,
    viewingAllocatedProduct,
    setViewingAllocatedProduct,
    imageSearch,
    imageMatchCount,
    applyImageSearch,
    clearImageSearch,
    paginatedProducts,
    totalCount,
    isLoading,
    refetch,
    isManagement,
    canManageProducts,
    totalPages,
    handleDeleteConfirm,
    handleBulkDeleteConfirm,
  } = useProductsPage();

  return (
    <>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="font-headline">Products</CardTitle>
            <CardDescription>
              Manage your products and view their inventory status.
            </CardDescription>
          </div>
          {canManageProducts && (
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="outline">
                <Link href="/dashboard/products/specs">
                  <Ruler className="mr-2 h-4 w-4" />
                  Product Specs
                </Link>
              </Button>
              <BulkUploadProductsDialog />
              <AddProductDialog onProductAdded={refetch} />
            </div>
          )}
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div className="flex flex-wrap items-center gap-2 flex-1">
                <Input
                  placeholder="Search products by name..."
                  value={searchTerm}
                  onChange={(e) => {
                      setSearchTerm(e.target.value);
                      setCurrentPage(1);
                  }}
                  className="w-full sm:w-[220px]"
                />
                <ImageSearchButton onResults={applyImageSearch} />
                <Select value={stockFilter} onValueChange={(value) => {
                    setStockFilter(value);
                    setCurrentPage(1);
                }}>
                    <SelectTrigger className="w-[150px]">
                        <SelectValue placeholder="Filter by stock" />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="all">All Products</SelectItem>
                        <SelectItem value="in-stock">On the shelf</SelectItem>
                        <SelectItem value="no-stock">Shelf empty</SelectItem>
                        <SelectItem value="negative-stock">Free to sell below 0</SelectItem>
                    </SelectContent>
                </Select>
                <Select value={categoryFilter} onValueChange={(value) => {
                    setCategoryFilter(value);
                    setCurrentPage(1);
                }}>
                    <SelectTrigger className="w-[180px]">
                        <SelectValue placeholder="Filter by category" />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="all">All Categories</SelectItem>
                        {categories.map((c) => (
                          <SelectItem key={String(c.id)} value={c.name}>
                            {c.name}
                          </SelectItem>
                        ))}
                        <SelectItem value="uncategorized">Uncategorized</SelectItem>
                    </SelectContent>
                </Select>
                <Select value={supplierFilter} onValueChange={(value) => {
                    setSupplierFilter(value);
                    setCurrentPage(1);
                }}>
                    <SelectTrigger className="w-[190px]">
                        <SelectValue placeholder="Filter by supplier" />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="all">All Suppliers</SelectItem>
                        {suppliers.map((s) => (
                          <SelectItem key={s.id} value={s.id}>
                            {s.name}
                          </SelectItem>
                        ))}
                        <SelectItem value="no-supplier">No Supplier</SelectItem>
                    </SelectContent>
                </Select>
                {(searchTerm || stockFilter !== 'all' || categoryFilter !== 'all' || supplierFilter !== 'all' || imageSearch) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setSearchTerm('');
                      setStockFilter('all');
                      setCategoryFilter('all');
                      setSupplierFilter('all');
                      clearImageSearch();
                      setCurrentPage(1);
                    }}
                    className="h-9 px-2.5 text-muted-foreground hover:text-foreground"
                  >
                    Reset
                  </Button>
                )}
            </div>
            {selectedProductIds.length > 0 && isManagement && (
                <Button
                    variant="destructive"
                    onClick={() => setShowBulkDeleteConfirm(true)}
                >
                    Delete Selected ({selectedProductIds.length})
                </Button>
            )}
          </div>
          {imageSearch && (
            <ActiveImageSearchBanner
              previewUrl={imageSearch.previewUrl}
              visibleCount={totalCount}
              totalVisualMatches={imageMatchCount}
              isLoading={isLoading}
              onNewSearch={applyImageSearch}
              onClear={clearImageSearch}
            />
          )}
          <ProductsTable
            products={paginatedProducts}
            isLoading={isLoading}
            selectedProductIds={selectedProductIds}
            expandedParents={expandedParents}
            isManagement={isManagement}
            canManageProducts={canManageProducts}
            onSelectAll={(checked) => {
              if (checked) {
                setSelectedProductIds(prev => Array.from(new Set([...prev, ...paginatedProducts.map(p => p.id)])));
              } else {
                const paginatedIds = new Set(paginatedProducts.map(p => p.id));
                setSelectedProductIds(prev => prev.filter(id => !paginatedIds.has(id)));
              }
            }}
            onSelectOne={(id, checked) =>
              setSelectedProductIds(prev => checked ? [...prev, id] : prev.filter(x => x !== id))
            }
            onToggleExpand={(id) => setExpandedParents(prev => {
              const next = new Set(prev);
              if (next.has(id)) next.delete(id); else next.add(id);
              return next;
            })}
            onViewDetails={setViewingDetailsProduct}
            onEdit={setEditingProduct}
            onAdjustStock={setAdjustingStockProduct}
            onViewHistory={setViewingHistoryProduct}
            onDelete={setDeletingProduct}
            onViewReserved={setViewingReservedProduct}
            onViewPacked={setViewingPackedProduct}
            onViewAllocated={setViewingAllocatedProduct}
          />
          {!isLoading && totalCount === 0 && (
              <div className="flex flex-col items-center justify-center text-center border-2 border-dashed rounded-lg p-12 mt-4">
                  <p className="text-lg font-semibold">No products found</p>
                  <p className="text-muted-foreground mt-2">
                      {imageSearch
                        ? 'No visually similar products matched your current filters.'
                        : searchTerm || stockFilter !== 'all' || categoryFilter !== 'all' || supplierFilter !== 'all'
                        ? 'No products matched your current filters.'
                        : (canManageProducts ? 'Click "Add Product" to get started.' : 'No products available.')}
                  </p>
              </div>
          )}
        </CardContent>
        {totalCount > 0 && (
          <CardFooter className="flex flex-col sm:flex-row items-center justify-between gap-4 mt-2">
              <div className="text-sm text-muted-foreground">
                Showing <strong>{(currentPage - 1) * rowsPerPage + 1}-{Math.min(currentPage * rowsPerPage, totalCount)}</strong> of <strong>{totalCount}</strong> items
              </div>
              <div className="flex items-center gap-2">
                <Select value={rowsPerPage.toString()} onValueChange={(val) => { setRowsPerPage(Number(val)); setCurrentPage(1); }}>
                  <SelectTrigger className="w-[70px] h-9">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="10">10</SelectItem>
                    <SelectItem value="20">20</SelectItem>
                    <SelectItem value="50">50</SelectItem>
                  </SelectContent>
                </Select>
                <div className="flex items-center border rounded-md h-9 px-1">
                  <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => setCurrentPage(p => Math.max(1, p - 1))} disabled={currentPage === 1}>Prev</Button>
                  <span className="text-sm mx-2 min-w-[3rem] text-center">{currentPage} / {totalPages}</span>
                  <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))} disabled={currentPage === totalPages}>Next</Button>
                </div>
              </div>
          </CardFooter>
        )}
      </Card>

      <EditProductDialog 
        product={editingProduct}
        open={!!editingProduct}
        onOpenChange={(isOpen: boolean) => !isOpen && setEditingProduct(null)}
        onSuccess={() => refetch()}
      />

      <ProductUnallocatedStockDialog
        product={adjustingStockProduct}
        onClose={() => setAdjustingStockProduct(null)}
        onSuccess={() => refetch()}
      />

      <ViewProductDetailsDialog
        product={viewingDetailsProduct}
        open={!!viewingDetailsProduct}
        onOpenChange={(isOpen) => !isOpen && setViewingDetailsProduct(null)}
      />

      <ViewProductHistoryDialog
        product={viewingHistoryProduct}
        open={!!viewingHistoryProduct}
        onOpenChange={(isOpen) => !isOpen && setViewingHistoryProduct(null)}
      />

      <AlertDialog open={!!deletingProduct} onOpenChange={(isOpen) => !isOpen && setDeletingProduct(null)}>
        <AlertDialogContent>
            <AlertDialogHeader>
            <AlertDialogTitle>Are you absolutely sure?</AlertDialogTitle>
            <AlertDialogDescription>
                This action will permanently delete the product &quot;{deletingProduct?.name}&quot;. This action cannot be undone.
            </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                onClick={handleDeleteConfirm}
            >
                Delete
            </AlertDialogAction>
            </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={showBulkDeleteConfirm} onOpenChange={setShowBulkDeleteConfirm}>
        <AlertDialogContent>
            <AlertDialogHeader>
            <AlertDialogTitle>Are you absolutely sure?</AlertDialogTitle>
            <AlertDialogDescription>
                This action will permanently delete the {selectedProductIds.length} selected products. This action cannot be undone.
            </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                onClick={handleBulkDeleteConfirm}
            >
                Delete
            </AlertDialogAction>
            </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <ReservedStockDialog
          productId={viewingReservedProduct?.id || ''}
          productName={viewingReservedProduct?.name || ''}
          isOpen={!!viewingReservedProduct}
          onClose={() => setViewingReservedProduct(null)}
      />
      <ReservedStockDialog
          productId={viewingPackedProduct?.id || ''}
          productName={viewingPackedProduct?.name || ''}
          isOpen={!!viewingPackedProduct}
          onClose={() => setViewingPackedProduct(null)}
          statusFilter={['Packed']}
          packedOnly
          title="Packed Stock Details"
      />
      <ReservedStockDialog
          productId={viewingAllocatedProduct?.id || ''}
          productName={viewingAllocatedProduct?.name || ''}
          isOpen={!!viewingAllocatedProduct}
          onClose={() => setViewingAllocatedProduct(null)}
          statusFilter={[
            'Pending Payment', 'Processing', 'Picked', 'Picked (with issue)', 'Photo',
            'Packed', 'For Shipping', 'For Pick-up', 'On-Hold', 'Waiting for Stock',
          ]}
          title="Stock Allocation Details"
      />
    </>
  );
}
