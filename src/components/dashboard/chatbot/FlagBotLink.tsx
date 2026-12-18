'use client';

import React from 'react';
import { Flag } from 'lucide-react';
import { openReportBotModal, type OpenReportBotDetail } from '@/lib/chatbot/open-report-bot';

/** Small "Flag bot" link for anywhere the bot's words are shown; opens the Report Bot dialog on that chat. */
export function FlagBotLink({ detail, className = '' }: { detail: OpenReportBotDetail; className?: string }) {
  return (
    <button
      type="button"
      onClick={() => openReportBotModal(detail)}
      title="Report a bot mistake on this chat (no need to message the owners)"
      className={`inline-flex items-center gap-1 text-[11px] text-amber-700 dark:text-amber-300 hover:underline ${className}`}
    >
      <Flag className="w-3 h-3" /> Flag bot
    </button>
  );
}
