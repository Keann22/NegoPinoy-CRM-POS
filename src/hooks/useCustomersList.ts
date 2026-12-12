'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useUserProfile } from '@/hooks/useUserProfile';
import { useRoleCheck } from '@/hooks/useRoleCheck';
import { isWorthMessagingToday, type AssignableSalesAgent, type CustomerProfileListItem } from '@/types';
import type { PersonaFilterKey } from '@/components/dashboard/customers/CustomerPersonaListParts';

export function useCustomersList(
  debouncedQuery: string,
  personaFilter: PersonaFilterKey,
  agentFilter: string,
  profiles: CustomerProfileListItem[]
) {
  const supabase = useMemo(() => createClient(), []);
  const { userProfile } = useUserProfile();
  const { isManagement, isInventory } = useRoleCheck();
  const isSalesOnly = Boolean(userProfile && !isManagement && !isInventory);

  const [customers, setCustomers] = useState<any[] | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [personaCustomers, setPersonaCustomers] = useState<any[] | null>(null);
  const [personaLoading, setPersonaLoading] = useState(false);
  const [agents, setAgents] = useState<AssignableSalesAgent[]>([]);
  const [reloadTick, setReloadTick] = useState(0);

  const reload = useCallback(() => setReloadTick((t) => t + 1), []);

  useEffect(() => {
    if (!userProfile || isSalesOnly) return;
    fetch('/api/customers/assignment?counts=true')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.agents) setAgents(d.agents);
      })
      .catch(() => {});
  }, [userProfile, isSalesOnly, reloadTick]);

  useEffect(() => {
    if (!userProfile || personaFilter !== 'all') {
      setIsLoading(false);
      return;
    }
    let isMounted = true;
    const fetchCustomers = async () => {
      setIsLoading(true);
      try {
        let query = supabase
          .from('customers')
          .select('*')
          .not('full_name', 'is', null)
          .neq('full_name', '')
          .not('mobile_number', 'is', null)
          .neq('mobile_number', '')
          .not('address_line', 'is', null)
          .neq('address_line', '');

        if (isSalesOnly) {
          query = query.eq('assigned_agent_id', userProfile.id);
        } else if (agentFilter === 'unassigned') {
          query = query.is('assigned_agent_id', null);
        } else if (agentFilter !== 'all') {
          query = query.eq('assigned_agent_id', agentFilter);
        }

        if (debouncedQuery.trim()) {
          const searchWords = debouncedQuery.split(' ').filter((w) => w.trim() !== '');
          searchWords.forEach((w) => {
            query = query.ilike('full_name', `%${w}%`);
          });
        } else {
          query = query.order('created_at', { ascending: false });
        }

        const { data, error } = await query;
        if (isMounted) {
          if (error) {
            console.error('Error searching customers:', error);
            setCustomers([]);
          } else {
            setCustomers(data || []);
          }
        }
      } catch (err) {
        console.error('Error:', err);
        if (isMounted) setCustomers([]);
      } finally {
        if (isMounted) setIsLoading(false);
      }
    };

    fetchCustomers();
    return () => {
      isMounted = false;
    };
  }, [debouncedQuery, agentFilter, personaFilter, isSalesOnly, userProfile, supabase, reloadTick]);

  const personaIds = useMemo(() => {
    if (personaFilter === 'all') return null;
    return profiles
      .filter((p) => {
        if (personaFilter === 'profiled') return true;
        if (personaFilter === 'payment_followup') return p.nextActionType === 'payment_followup';
        if (personaFilter === 'today') return isWorthMessagingToday(p);
        return p.personaType === personaFilter;
      })
      .map((p) => p.customerId);
  }, [profiles, personaFilter]);
  const personaIdsKey = personaIds ? personaIds.join(',') : null;

  useEffect(() => {
    if (personaIds === null) {
      setPersonaCustomers(null);
      return;
    }
    const ids = personaIds ?? [];
    let isMounted = true;
    const load = async () => {
      setPersonaLoading(true);
      try {
        const chunks = Array.from(
          { length: Math.ceil(ids.length / 150) },
          (_, idx) => ids.slice(idx * 150, (idx + 1) * 150)
        );
        const results = await Promise.all(
          chunks.map((chunk) => supabase.from('customers').select('*').in('id', chunk))
        );
        const rows: Array<Record<string, unknown> & { id: string }> = [];
        for (const { data, error } of results) {
          if (error) throw error;
          rows.push(...(data || []));
        }
        const order = new Map(ids.map((id, idx) => [id, idx]));
        rows.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
        if (isMounted) setPersonaCustomers(rows);
      } catch (err) {
        console.error('Error loading profiled customers:', err);
        if (isMounted) setPersonaCustomers([]);
      } finally {
        if (isMounted) setPersonaLoading(false);
      }
    };
    void load();
    return () => {
      isMounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [personaIdsKey, supabase, reloadTick]);

  const filteredCustomers = useMemo(() => {
    if (personaFilter === 'all') return customers;
    if (!personaCustomers) return null;
    const words = debouncedQuery.toLowerCase().split(' ').filter((w) => w.trim() !== '');
    return personaCustomers.filter((cust) => {
      if (isSalesOnly && userProfile && cust.assigned_agent_id !== userProfile.id) return false;
      if (!isSalesOnly && agentFilter === 'unassigned' && cust.assigned_agent_id) return false;
      if (!isSalesOnly && agentFilter !== 'all' && agentFilter !== 'unassigned' && cust.assigned_agent_id !== agentFilter) {
        return false;
      }
      if (words.length === 0) return true;
      const name = String(cust.full_name || '').toLowerCase();
      return words.every((w) => name.includes(w));
    });
  }, [customers, personaFilter, personaCustomers, debouncedQuery, isSalesOnly, userProfile, agentFilter]);

  const listLoading = isLoading || (personaFilter !== 'all' && (personaLoading || personaCustomers === null));

  return {
    filteredCustomers,
    listLoading,
    agents,
    isSalesOnly,
    reload,
  };
}
