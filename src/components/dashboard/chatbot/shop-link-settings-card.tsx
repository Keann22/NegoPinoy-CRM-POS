'use client';

import React, { useEffect, useState } from 'react';
import { Link2, Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/hooks/use-toast';
import type { ChatbotSettings } from '@/types';

interface ShopLinkSettingsCardProps {
  settings: ChatbotSettings;
  onSaveSettings: (patch: Partial<ChatbotSettings>) => Promise<void>;
}

export function ShopLinkSettingsCard({ settings, onSaveSettings }: ShopLinkSettingsCardProps) {
  const { toast } = useToast();
  const [baseUrl, setBaseUrl] = useState(settings.shopBaseUrl || '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setBaseUrl(settings.shopBaseUrl || '');
  }, [settings.shopBaseUrl]);

  const handleSaveUrl = async () => {
    setSaving(true);
    try {
      await onSaveSettings({ shopBaseUrl: baseUrl.trim() || null });
      toast({ title: 'Shop link URL updated' });
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Save failed',
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Link2 className="h-4 w-4 text-amber-600" />
          <div>
            <div className="text-sm font-semibold">Messenger Product Links (/shop)</div>
            <div className="text-xs text-muted-foreground">
              Let Wais na Nanay attach signed product/cart links during inquiries.
            </div>
          </div>
        </div>
        <Switch
          checked={settings.shopLinksEnabled}
          onCheckedChange={(v) => void onSaveSettings({ shopLinksEnabled: v })}
        />
      </div>

      <div className="flex items-center justify-between gap-2 border-t pt-3">
        <div>
          <div className="text-xs font-medium">Auto-create POS order for verified Suki COD (Phase 2)</div>
          <div className="text-[11px] text-muted-foreground">
            Currently Option A: customers confirm in Messenger, then Sales taps 1-Click Approve.
          </div>
        </div>
        <Switch
          checked={settings.shopAutoCreateSukiCod}
          onCheckedChange={(v) => void onSaveSettings({ shopAutoCreateSukiCod: v })}
        />
      </div>

      <div className="flex items-center gap-2 border-t pt-3">
        <input
          type="url"
          value={baseUrl}
          onChange={(e) => setBaseUrl(e.target.value)}
          placeholder="Optional custom base URL (e.g. https://shop.negosyantengpinoy.ph)"
          className="flex-1 rounded-lg border border-input bg-background px-3 py-1.5 text-xs"
        />
        <Button size="sm" variant="outline" disabled={saving} onClick={() => void handleSaveUrl()}>
          <Save className="mr-1 h-3.5 w-3.5" />
          Save URL
        </Button>
      </div>
    </Card>
  );
}
