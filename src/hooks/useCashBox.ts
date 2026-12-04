'use client';

import { useCallback, useEffect, useState } from 'react';
import { useToast } from '@/hooks/use-toast';
import { useSupabase } from '@/lib/supabase/hooks';
import type { CashBoxOverview } from '@/types/cash-box.types';

export function useCashBox(enabled: boolean) {
  const { toast } = useToast();
  const supabase = useSupabase();
  const [data, setData] = useState<CashBoxOverview | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isMutating, setIsMutating] = useState(false);

  const refresh = useCallback(async () => {
    if (!enabled) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    try {
      const res = await fetch('/api/cash-box', { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load Office Cash Box');
      setData(json as CashBoxOverview);
    } catch (err: unknown) {
      toast({
        variant: 'destructive',
        title: 'Error loading Cash Box',
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setIsLoading(false);
    }
  }, [enabled, toast]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const uploadOptionalProof = useCallback(
    async (file: File | undefined | null): Promise<string | null> => {
      if (!file || !supabase) return null;
      const ext = file.name.split('.').pop() || 'jpg';
      const fileName = `cashbox_${Math.random().toString(36).slice(2, 10)}_${Date.now()}.${ext}`;
      const { data: up, error } = await supabase.storage
        .from('proof_of_payment')
        .upload(fileName, file, { upsert: false });
      if (error) throw error;
      const { data: pub } = supabase.storage.from('proof_of_payment').getPublicUrl(up.path);
      return pub.publicUrl;
    },
    [supabase],
  );

  const postAction = useCallback(
    async (payload: Record<string, unknown>, successTitle: string, successDescription?: string) => {
      setIsMutating(true);
      try {
        const res = await fetch('/api/cash-box', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Action failed');
        toast({ title: successTitle, description: successDescription });
        await refresh();
        return json;
      } catch (err: unknown) {
        toast({
          variant: 'destructive',
          title: 'Cash Box Error',
          description: err instanceof Error ? err.message : String(err),
        });
        return null;
      } finally {
        setIsMutating(false);
      }
    },
    [refresh, toast],
  );

  return {
    data,
    isLoading,
    isMutating,
    refresh,
    uploadOptionalProof,
    postAction,
  };
}
