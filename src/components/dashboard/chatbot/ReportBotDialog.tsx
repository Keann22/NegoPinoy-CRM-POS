'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Flag, ImagePlus, Send, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useGalleryImageAccept } from '@/hooks/useGalleryImageAccept';
import { useMyBotReports } from '@/hooks/useReportBotData';
import { useToast } from '@/hooks/use-toast';
import { CHATBOT_REPORT_CATEGORIES } from '@/lib/chatbot/chatbot-report-rules';
import type { OpenReportBotDetail } from '@/lib/chatbot/open-report-bot';
import { isLikelyReceiptImage, receiptFileToDataUri } from '@/lib/receipt-image';
import type { ChatbotReportCategory, RecentBotChatCandidate } from '@/types/chatbot-reports.types';
import { MyBotReportsList } from './MyBotReportsList';
import { ReportBotChatPicker } from './ReportBotChatPicker';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialContext?: OpenReportBotDetail | null;
}

function chatFromContext(ctx: OpenReportBotDetail | null | undefined): RecentBotChatCandidate | null {
  if (!ctx?.psid) return null;
  return {
    psid: ctx.psid,
    customerId: null,
    customerName: ctx.customerName || `Chat ${ctx.psid.slice(-4)}`,
    lastBotReplyId: ctx.chatbotReplyId ?? null,
    lastBotReplyPreview: '',
    lastActivityAt: new Date().toISOString(),
    topic: null,
    source: 'chatbot',
    botStatus: null,
    mine: false,
  };
}

/**
 * Report a bot mistake in the fewest taps: paste a screenshot or tap what went wrong, then Send.
 * The chat and the bot's reply are attached by the server; the reporter gets a bell when it's handled.
 */
export function ReportBotDialog({ open, onOpenChange, initialContext }: Props) {
  const { toast } = useToast();
  const galleryAccept = useGalleryImageAccept();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { reports: myReports } = useMyBotReports(open);

  // Fresh state each time: ReportBotButton remounts this dialog (key) on every open.
  const [selectedChat, setSelectedChat] = useState<RecentBotChatCandidate | null>(() => chatFromContext(initialContext));
  const [category, setCategory] = useState<ChatbotReportCategory | null>(initialContext?.defaultCategory ?? null);
  const [note, setNote] = useState('');
  const [screenshotDataUri, setScreenshotDataUri] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const fromChat = Boolean(initialContext?.psid);
  const canSend = Boolean(category || note.trim() || screenshotDataUri);

  const attachFile = useCallback(
    async (file: File | null | undefined) => {
      if (!file) return;
      if (!isLikelyReceiptImage(file)) {
        toast({ variant: 'destructive', title: 'Please choose an image file (JPG, PNG, or WebP).' });
        return;
      }
      try {
        setScreenshotDataUri(await receiptFileToDataUri(file));
      } catch (err) {
        toast({
          variant: 'destructive',
          title: 'Could not read screenshot',
          description: err instanceof Error ? err.message : String(err),
        });
      }
    },
    [toast]
  );

  // Ctrl+V / Cmd+V a screenshot anywhere while the dialog is open.
  useEffect(() => {
    if (!open) return;
    const onPaste = (ev: ClipboardEvent) => {
      for (const item of Array.from(ev.clipboardData?.items || [])) {
        if (!item.type.startsWith('image/')) continue;
        const f = item.getAsFile();
        if (f) {
          ev.preventDefault();
          void attachFile(f);
          return;
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [open, attachFile]);

  const handleSubmit = async () => {
    if (!canSend || submitting) return;
    setSubmitting(true);
    try {
      const res = await fetch('/api/chatbot/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category,
          note: note.trim() || null,
          psid: selectedChat?.psid ?? null,
          customerId: selectedChat?.customerId ?? null,
          customerName: selectedChat?.customerName ?? null,
          chatbotReplyId: selectedChat?.lastBotReplyId ?? null,
          botDraftText: selectedChat?.psid === initialContext?.psid ? initialContext?.botDraftText ?? null : null,
          source: initialContext?.source || 'header',
          screenshotBase64: screenshotDataUri,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || 'Could not send report');

      toast({
        title: 'Thanks! Report sent to the owners',
        description: "No need to message anyone. You'll get a bell when it's fixed.",
      });
      onOpenChange(false);
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Could not send report',
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSubmitting(false);
    }
  };

  const chatPicker = (
    <div className="space-y-1.5">
      <span className="text-xs font-semibold text-foreground">Which chat? {fromChat ? '' : '(optional)'}</span>
      <ReportBotChatPicker enabled={open} selected={selectedChat} onSelect={setSelectedChat} />
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="w-[calc(100vw-1.5rem)] max-w-lg max-h-[88dvh] overflow-y-auto p-4 sm:p-5 rounded-xl gap-3"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void handleSubmit();
        }}
      >
        <DialogHeader className="text-left space-y-1">
          <DialogTitle className="flex items-center gap-2 text-base">
            <Flag className="w-4 h-4 text-amber-600" />
            Report a bot mistake
          </DialogTitle>
          <DialogDescription className="text-xs">
            Paste a screenshot or tap what went wrong, then Send. That&apos;s it: the chat is attached for you.
          </DialogDescription>
        </DialogHeader>

        {fromChat && chatPicker}

        <div
          role="button"
          tabIndex={0}
          onClick={() => fileInputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            void attachFile(e.dataTransfer.files?.[0]);
          }}
          className={`relative flex items-center gap-3 rounded-lg border-2 border-dashed px-3 py-2.5 cursor-pointer transition-colors ${
            dragOver ? 'border-amber-500 bg-amber-500/10' : 'border-border hover:bg-muted/40'
          }`}
        >
          {screenshotDataUri ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={screenshotDataUri} alt="Screenshot" className="h-14 w-14 rounded object-cover border border-border" />
              <div className="text-xs text-foreground flex-1">Screenshot added. Tap to replace.</div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setScreenshotDataUri(null);
                }}
                className="text-muted-foreground hover:text-foreground p-1"
                title="Remove screenshot"
              >
                <X className="w-4 h-4" />
              </button>
            </>
          ) : (
            <>
              <ImagePlus className="w-5 h-5 text-muted-foreground shrink-0" />
              <div className="text-xs">
                <div className="font-medium text-foreground">Add a screenshot</div>
                <div className="text-[11px] text-muted-foreground">
                  <span className="hidden sm:inline">Press Ctrl+V to paste, drop it here, or click.</span>
                  <span className="sm:hidden">Tap to pick it from your photos.</span>
                </div>
              </div>
            </>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept={galleryAccept}
            className="sr-only"
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => {
              void attachFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </div>

        <div className="space-y-1.5">
          <span className="text-xs font-semibold text-foreground">What went wrong?</span>
          <div className="flex flex-wrap gap-1.5">
            {CHATBOT_REPORT_CATEGORIES.map((c) => {
              const active = category === c.key;
              return (
                <button
                  key={c.key}
                  type="button"
                  title={c.hint}
                  onClick={() => setCategory(active ? null : c.key)}
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    active
                      ? 'bg-amber-600 text-white border-amber-600'
                      : 'bg-background text-foreground border-border hover:bg-muted'
                  }`}
                >
                  {active && <Check className="w-3 h-3" />}
                  {c.label}
                </button>
              );
            })}
          </div>
        </div>

        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          placeholder="Optional: what should the bot have said?"
          className="w-full rounded-lg border border-input bg-background px-3 py-2 text-xs leading-relaxed"
        />

        {!fromChat && chatPicker}

        <MyBotReportsList reports={myReports} />

        <div className="flex items-center justify-between gap-2 pt-1 border-t border-border/60">
          <span className="text-[10px] text-muted-foreground">
            {canSend ? 'Ready to send' : 'Add a screenshot, tap a reason, or type a note'}
          </span>
          <div className="flex items-center gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => onOpenChange(false)} disabled={submitting}>
              Cancel
            </Button>
            <Button type="button" size="sm" disabled={!canSend || submitting} onClick={() => void handleSubmit()}>
              <Send className="w-3.5 h-3.5 mr-1.5" />
              {submitting ? 'Sending...' : 'Send'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
