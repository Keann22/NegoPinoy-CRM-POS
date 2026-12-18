import type { ChatbotReportCategory, ChatbotReportSource } from '@/types/chatbot-reports.types';

export interface OpenReportBotDetail {
  psid?: string | null;
  customerName?: string | null;
  chatbotReplyId?: string | null;
  /** Text the bot wrote that isn't a chatbot reply (e.g. a follow-up draft). */
  botDraftText?: string | null;
  source?: ChatbotReportSource;
  defaultCategory?: ChatbotReportCategory;
}

const EVENT_NAME = 'negopinoy:open-report-bot';

/** Opens the global Report Bot modal from anywhere in the dashboard. */
export function openReportBotModal(detail: OpenReportBotDetail = {}): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<OpenReportBotDetail>(EVENT_NAME, { detail }));
}

/** Subscribes to global Report Bot modal open requests. */
export function onOpenReportBotModal(handler: (detail: OpenReportBotDetail) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const listener = (ev: Event) => {
    const ce = ev as CustomEvent<OpenReportBotDetail>;
    handler(ce.detail || {});
  };
  window.addEventListener(EVENT_NAME, listener);
  return () => window.removeEventListener(EVENT_NAME, listener);
}
