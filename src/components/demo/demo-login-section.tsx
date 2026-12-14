'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Sparkles, ShieldCheck, ShoppingBag, Package } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DEMO_ROLES, type DemoRoleKey } from '@/lib/demo/demo-config';
import { useToast } from '@/hooks/use-toast';

const ROLE_ICON: Record<DemoRoleKey, typeof ShieldCheck> = {
  owner: ShieldCheck,
  sales: ShoppingBag,
  inventory: Package,
};

export function DemoLoginSection() {
  const router = useRouter();
  const { toast } = useToast();
  const [loadingRole, setLoadingRole] = useState<DemoRoleKey | null>(null);

  const handleDemoLogin = async (role: DemoRoleKey) => {
    setLoadingRole(role);
    try {
      const res = await fetch('/api/demo/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Failed to start demo session');
      }
      router.push('/dashboard');
      router.refresh();
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Demo Login Error',
        description: err instanceof Error ? err.message : 'Unable to sign in as demo user.',
      });
      setLoadingRole(null);
    }
  };

  return (
    <div className="mt-6 border-t pt-5">
      <div className="mb-3 flex items-center justify-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
        <Sparkles className="h-3.5 w-3.5" />
        <span>Portfolio Demo — One-Click Access</span>
      </div>
      <div className="space-y-2">
        {DEMO_ROLES.map((r) => {
          const Icon = ROLE_ICON[r.key];
          const isBusy = loadingRole === r.key;
          return (
            <Button
              key={r.key}
              type="button"
              variant="outline"
              disabled={loadingRole !== null}
              onClick={() => handleDemoLogin(r.key)}
              className="h-auto w-full justify-start gap-3 px-3 py-2.5 text-left"
            >
              <Icon className="h-4 w-4 shrink-0 text-primary" />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium leading-tight">
                  {isBusy ? `Signing in as ${r.shortLabel}...` : r.label}
                </div>
                <div className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">
                  {r.description}
                </div>
              </div>
            </Button>
          );
        })}
      </div>
    </div>
  );
}
