'use client';

import { useState, useEffect } from 'react';
import { useSupabase, useUser } from '@/lib/supabase/hooks';
import { useUserProfile } from '@/hooks/useUserProfile';
import { useToast } from '@/hooks/use-toast';
import type { Customer } from '@/lib/schemas/order';

/**
 * useCustomerSearch
 * Debounced Supabase customer search.
 * Extracted from order-dialog.tsx (lines 185–221).
 */
export function useCustomerSearch(query: string) {
  const supabase = useSupabase();
  const { user } = useUser();
  const { userProfile } = useUserProfile();
  const { toast } = useToast();
  const [results, setResults] = useState<Customer[]>([]);
  const [isSearching, setIsSearching] = useState(false);

  useEffect(() => {
    const handler = setTimeout(async () => {
      if (query.length < 1) {
        setResults([]);
        return;
      }
      if (!supabase || !user) return;

      setIsSearching(true);
      try {
        let q = supabase.from('customers').select('*');
        const words = query.split(' ').filter(w => w.trim() !== '');
        words.forEach(w => { q = q.ilike('full_name', `%${w}%`); });
        const { data, error } = await q.limit(15);
        if (error) throw error;

        const mapped = ((data as any[]) || []).map(doc => ({
          id: doc.id,
          ...doc,
          firstName: doc.full_name?.split(' ')[0] || '',
          lastName: doc.full_name?.split(' ').slice(1).join(' ') || '',
        } as Customer));

        // Sort own + unassigned customers before other agents' accounts for Sales users
        const myId = userProfile?.id;
        if (myId) {
          mapped.sort((a, b) => {
            const rank = (c: Customer) =>
              c.assigned_agent_id === myId ? 0 : !c.assigned_agent_id ? 1 : 2;
            return rank(a) - rank(b);
          });
        }

        setResults(mapped.slice(0, 10));
      } catch (err) {
        console.error('Customer search failed:', err);
        toast({ variant: 'destructive', title: 'Customer search failed' });
      } finally {
        setIsSearching(false);
      }
    }, 300);

    return () => clearTimeout(handler);
  }, [query, supabase, user, userProfile?.id, toast]);

  return { results, isSearching };
}
