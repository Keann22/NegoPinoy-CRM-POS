'use client';

import { useState, useEffect, useCallback } from 'react';
import { useToast } from '@/hooks/use-toast';
import type {
  ProductSpecsFamilyRow,
  ProductSpecsQueueResponse,
  ProductSpecsQueueSummary,
  SaveFamilySpecsPayload,
} from '@/types';

const DEFAULT_SUMMARY: ProductSpecsQueueSummary = {
  top50Done: 0,
  top50Total: 50,
  catalogDone: 0,
  catalogTotal: 0,
  variantsFilled: 0,
  variantsTotal: 0,
};

export function useProductSpecsQueue(enabled: boolean) {
  const { toast } = useToast();
  const [scope, setScope] = useState<'top50' | 'all'>('top50');
  const [status, setStatus] = useState<'missing' | 'done' | 'all'>('missing');
  const [category, setCategory] = useState<string>('all');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 20;

  const [families, setFamilies] = useState<ProductSpecsFamilyRow[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [summary, setSummary] = useState<ProductSpecsQueueSummary>(DEFAULT_SUMMARY);
  const [categories, setCategories] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [savingFamilyId, setSavingFamilyId] = useState<string | null>(null);
  const [expandedFamilyId, setExpandedFamilyId] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [searchInput]);

  const fetchQueue = useCallback(async (keepExpanded = false) => {
    if (!enabled) return;
    setIsLoading(true);
    try {
      const qs = new URLSearchParams({
        scope,
        status,
        category,
        search,
        page: String(page),
        pageSize: String(pageSize),
      });
      const res = await fetch(`/api/products/specs?${qs.toString()}`);
      const json = (await res.json()) as ProductSpecsQueueResponse & { error?: string };
      if (!res.ok) throw new Error(json.error || 'Failed to load product specs.');
      setFamilies(json.families || []);
      setTotalCount(json.totalCount || 0);
      setSummary(json.summary || DEFAULT_SUMMARY);
      setCategories(json.categories || []);
      if (!keepExpanded) {
        setExpandedFamilyId((prev) =>
          prev && (json.families || []).some((f) => f.id === prev)
            ? prev
            : json.families?.[0]?.id ?? null
        );
      }
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Could not load product specs',
        description: err instanceof Error ? err.message : 'Unknown error',
      });
    } finally {
      setIsLoading(false);
    }
  }, [enabled, scope, status, category, search, page, toast]);

  useEffect(() => {
    fetchQueue();
  }, [fetchQueue]);

  const saveFamily = useCallback(
    async (payload: SaveFamilySpecsPayload, advanceNext: boolean) => {
      setSavingFamilyId(payload.familyId);
      try {
        const res = await fetch('/api/products/specs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const json = (await res.json()) as { family?: ProductSpecsFamilyRow; error?: string };
        if (!res.ok || !json.family) throw new Error(json.error || 'Failed to save specs.');

        const currentIdx = families.findIndex((f) => f.id === payload.familyId);
        const nextCandidate =
          families.slice(currentIdx + 1).find((f) => f.id !== payload.familyId) ??
          families.find((f) => f.id !== payload.familyId) ??
          null;

        toast({
          title: 'Specs saved',
          description: `${json.family.name} specifications updated.`,
        });

        await fetchQueue(true);
        if (advanceNext) {
          setExpandedFamilyId(nextCandidate?.id ?? null);
        }
      } catch (err) {
        toast({
          variant: 'destructive',
          title: 'Save failed',
          description: err instanceof Error ? err.message : 'Unknown error',
        });
      } finally {
        setSavingFamilyId(null);
      }
    },
    [families, fetchQueue, toast]
  );

  return {
    scope,
    setScope: (next: 'top50' | 'all') => { setScope(next); setPage(1); },
    status,
    setStatus: (next: 'missing' | 'done' | 'all') => { setStatus(next); setPage(1); },
    category,
    setCategory: (next: string) => { setCategory(next); setPage(1); },
    searchInput,
    setSearchInput,
    page,
    setPage,
    pageSize,
    totalPages: Math.max(1, Math.ceil(totalCount / pageSize)),
    families,
    totalCount,
    summary,
    categories,
    isLoading,
    savingFamilyId,
    expandedFamilyId,
    setExpandedFamilyId,
    saveFamily,
  };
}
