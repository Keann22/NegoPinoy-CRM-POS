'use client';

import React, { useEffect, useState } from 'react';
import { Flag } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useUserProfile } from '@/hooks/useUserProfile';
import { onOpenReportBotModal, type OpenReportBotDetail } from '@/lib/chatbot/open-report-bot';
import { ReportBotDialog } from './ReportBotDialog';

/**
 * Header shortcut ("Report Bot") + global modal listener for Sales, Owners, and Admins.
 */
export function ReportBotButton() {
  const { userProfile } = useUserProfile();
  const roles = (userProfile?.roles || []).map((r) => String(r).toLowerCase());
  const canReport = roles.some((r) => r === 'sales' || r === 'owner' || r === 'admin');

  const [open, setOpen] = useState(false);
  const [context, setContext] = useState<OpenReportBotDetail | null>(null);
  const [openCount, setOpenCount] = useState(0);

  useEffect(() => {
    return onOpenReportBotModal((detail) => {
      setContext(detail);
      setOpenCount((n) => n + 1);
      setOpen(true);
    });
  }, []);

  if (!canReport) return null;

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          setContext({ source: 'header' });
          setOpenCount((n) => n + 1);
          setOpen(true);
        }}
        className="h-8 gap-1.5 px-2.5 text-xs border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10"
        title="Report a chatbot mistake or suggestion (no need to chat the owner)"
      >
        <Flag className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Report Bot</span>
      </Button>
      <ReportBotDialog key={openCount} open={open} onOpenChange={setOpen} initialContext={context} />
    </>
  );
}
