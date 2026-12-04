'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useRoleCheck } from '@/hooks/useRoleCheck';
import { useProductSpecsQueue } from '@/hooks/useProductSpecsQueue';
import { ProductSpecsFamilyCard } from '@/components/dashboard/products/ProductSpecsFamilyCard';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { CheckCircle2, Loader2, Ruler, ShieldAlert } from 'lucide-react';

export default function ProductSpecsPage() {
  const router = useRouter();
  const { isManagement, isInventory, isLoading: roleLoading, userProfile } = useRoleCheck();
  const canAccess = isManagement || isInventory;

  useEffect(() => {
    if (!roleLoading && userProfile && !canAccess) {
      router.replace('/dashboard');
    }
  }, [roleLoading, userProfile, canAccess, router]);

  const queue = useProductSpecsQueue(canAccess);

  if (roleLoading || !userProfile) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!canAccess) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center space-y-4">
        <ShieldAlert className="h-12 w-12 text-destructive" />
        <h2 className="text-xl font-bold font-headline">Access Restricted</h2>
        <p className="text-muted-foreground max-w-md">
          Product specifications management is only accessible to Owner, Admin, and Inventory personnel.
        </p>
        <Button asChild variant="outline">
          <Link href="/dashboard">Return to Dashboard</Link>
        </Button>
      </div>
    );
  }

  const top50Pct = queue.summary.top50Total
    ? Math.round((queue.summary.top50Done / queue.summary.top50Total) * 100)
    : 0;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <CardTitle className="font-headline flex items-center gap-2">
                <Ruler className="h-5 w-5" />
                Product Specifications
              </CardTitle>
              <CardDescription>
                Fill in dimensions, capacity, material, and stove compatibility so the Sales Chatbot answers buyer questions accurately.
              </CardDescription>
            </div>
            <Button asChild variant="outline" size="sm">
              <Link href="/dashboard/products">Back to Products</Link>
            </Button>
          </div>

          <div className="mt-3 rounded-lg border bg-muted/30 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold">
                Top 50 Sellers (90d): {queue.summary.top50Done} / {queue.summary.top50Total} completed ({top50Pct}%)
              </span>
              <span className="text-muted-foreground">
                Overall catalog: {queue.summary.catalogDone} / {queue.summary.catalogTotal} families &bull; {queue.summary.variantsFilled} / {queue.summary.variantsTotal} variants
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
              <div
                className="h-full bg-primary transition-all"
                style={{ width: `${top50Pct}%` }}
              />
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-md border p-0.5 bg-muted/40">
              <Button
                type="button"
                size="sm"
                variant={queue.scope === 'top50' ? 'default' : 'ghost'}
                className="h-7 text-xs"
                onClick={() => queue.setScope('top50')}
              >
                Top 50 Sellers (90d)
              </Button>
              <Button
                type="button"
                size="sm"
                variant={queue.scope === 'all' ? 'default' : 'ghost'}
                className="h-7 text-xs"
                onClick={() => queue.setScope('all')}
              >
                All Products
              </Button>
            </div>

            <div className="inline-flex rounded-md border p-0.5 bg-muted/40">
              {(['missing', 'done', 'all'] as const).map((s) => (
                <Button
                  key={s}
                  type="button"
                  size="sm"
                  variant={queue.status === s ? 'secondary' : 'ghost'}
                  className="h-7 text-xs"
                  onClick={() => queue.setStatus(s)}
                >
                  {s === 'missing' ? 'Needs Specs' : s === 'done' ? 'Completed' : 'All'}
                </Button>
              ))}
            </div>

            <Input
              value={queue.searchInput}
              onChange={(e) => queue.setSearchInput(e.target.value)}
              placeholder="Search product or SKU..."
              className="h-8 w-full sm:w-56 text-sm"
            />

            <Select value={queue.category} onValueChange={queue.setCategory}>
              <SelectTrigger className="h-8 w-full sm:w-44 text-xs">
                <SelectValue placeholder="All Categories" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Categories</SelectItem>
                {queue.categories.map((c) => (
                  <SelectItem key={c} value={c}>{c}</SelectItem>
                ))}
                <SelectItem value="uncategorized">Uncategorized</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {queue.isLoading ? (
            <div className="flex h-40 items-center justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : queue.families.length === 0 ? (
            <div className="flex flex-col items-center justify-center text-center border-2 border-dashed rounded-lg p-10 space-y-2">
              <CheckCircle2 className="h-8 w-8 text-green-600" />
              <p className="font-semibold">
                {queue.status === 'missing' ? 'All caught up!' : 'No products matched'}
              </p>
              <p className="text-sm text-muted-foreground">
                {queue.status === 'missing'
                  ? 'Every product in this view already has specifications filled in.'
                  : 'Try clearing your search or switching filters.'}
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {queue.families.map((family) => (
                <ProductSpecsFamilyCard
                  key={family.id}
                  family={family}
                  expanded={queue.expandedFamilyId === family.id}
                  onToggleExpand={() =>
                    queue.setExpandedFamilyId(queue.expandedFamilyId === family.id ? null : family.id)
                  }
                  isSaving={queue.savingFamilyId === family.id}
                  onSave={queue.saveFamily}
                />
              ))}
            </div>
          )}

          {queue.totalCount > queue.pageSize && (
            <div className="flex items-center justify-between pt-2 text-xs text-muted-foreground">
              <span>
                Showing {(queue.page - 1) * queue.pageSize + 1}–{Math.min(queue.page * queue.pageSize, queue.totalCount)} of {queue.totalCount}
              </span>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs"
                  disabled={queue.page <= 1}
                  onClick={() => queue.setPage(queue.page - 1)}
                >
                  Prev
                </Button>
                <span className="px-2">{queue.page} / {queue.totalPages}</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs"
                  disabled={queue.page >= queue.totalPages}
                  onClick={() => queue.setPage(queue.page + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
