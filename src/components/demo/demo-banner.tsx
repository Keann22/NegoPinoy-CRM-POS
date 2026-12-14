'use client';

import { useState } from 'react';
import { usePathname } from 'next/navigation';
import { Compass, HelpCircle, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DEMO_ROLES, isDemoMode, type DemoRoleKey } from '@/lib/demo/demo-config';
import { useTour } from '@/components/demo/tour-context';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';

interface DemoBannerProps {
  isManagement: boolean;
  isSales: boolean;
  isInventory: boolean;
}

export function DemoBanner({ isManagement, isSales, isInventory }: DemoBannerProps) {
  const pathname = usePathname();
  const { toast } = useToast();
  const { startOverviewTour, startPageTour, hasPageTour } = useTour();
  const [switchingRole, setSwitchingRole] = useState<DemoRoleKey | null>(null);

  if (!isDemoMode()) return null;

  const activeRoleKey: DemoRoleKey = isManagement
    ? 'owner'
    : isSales
      ? 'sales'
      : isInventory
        ? 'inventory'
        : 'owner';

  const handleSwitchRole = async (role: DemoRoleKey) => {
    if (role === activeRoleKey) return;
    setSwitchingRole(role);
    try {
      const res = await fetch('/api/demo/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Failed to switch demo role');
      }
      window.location.assign('/dashboard');
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Role Switch Failed',
        description: err instanceof Error ? err.message : 'Unable to switch role.',
      });
      setSwitchingRole(null);
    }
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-amber-500/10 px-4 py-1.5 text-xs print:hidden">
      <div className="flex items-center gap-2">
        <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/15 px-2 py-0.5 font-semibold text-amber-700 dark:text-amber-300">
          <Sparkles className="h-3 w-3" />
          Portfolio Demo
        </span>
        <span className="hidden text-muted-foreground sm:inline">
          Sample data only — external emails &amp; messages are simulated.
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <div
          data-tour="demo-role-switcher"
          className="flex items-center gap-1 rounded-md border bg-background/80 p-0.5"
        >
          <span className="px-1.5 text-[11px] font-medium text-muted-foreground">View as:</span>
          {DEMO_ROLES.map((r) => {
            const active = r.key === activeRoleKey;
            return (
              <button
                key={r.key}
                type="button"
                disabled={switchingRole !== null}
                onClick={() => handleSwitchRole(r.key)}
                className={cn(
                  'rounded px-2 py-0.5 text-[11px] font-medium transition-colors',
                  active
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                {switchingRole === r.key ? '...' : r.shortLabel}
              </button>
            );
          })}
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={startOverviewTour}
          className="h-7 gap-1 px-2 text-xs"
        >
          <Compass className="h-3.5 w-3.5" />
          Take Tour
        </Button>

        {hasPageTour(pathname) && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => startPageTour(pathname)}
            className="h-7 gap-1 px-2 text-xs"
          >
            <HelpCircle className="h-3.5 w-3.5" />
            Explain this page
          </Button>
        )}
      </div>
    </div>
  );
}
