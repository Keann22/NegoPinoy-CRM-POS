'use client';

import React, { useEffect, useState } from 'react';
import { Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { FlagBotLink } from '@/components/dashboard/chatbot/FlagBotLink';
import type { CopilotCardAudience } from '@/types';

interface Props {
  psid: string;
  customerName: string | null;
  chatbotReplyId: string | null;
  audience: CopilotCardAudience;
  unvettedDraft: string | null;
  disabled: boolean;
  /** Reply went out: the card then asks "Bot can continue / I'll keep this chat". */
  onSent: () => void;
}

export function CopilotEscalationReplyBox({
  psid,
  customerName,
  chatbotReplyId,
  audience,
  unvettedDraft,
  disabled,
  onSent,
}: Props) {
  const { toast } = useToast();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- clears reply draft when switching cards
    setText('');
  }, [psid, chatbotReplyId]);

  const handleSend = async () => {
    const clean = text.trim();
    if (!clean) return;
    setSending(true);
    try {
      const res = await fetch('/api/chat/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          psid,
          text: clean,
          customerName,
          chatbotReplyId,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; channel?: string; error?: string | null };
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Could not send reply');
      }
      toast({
        title: `Reply sent via ${json.channel === 'pancake' ? 'Pancake' : 'Messenger'}!`,
        description: 'Now tap Bot can continue, or keep this chat.',
      });
      setText('');
      onSent();
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Reply not sent',
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSending(false);
    }
  };

  const cleanDraft = unvettedDraft?.trim() || '';

  return (
    <div className="min-w-0 border border-indigo-500/30 bg-indigo-500/5 rounded-xl p-2.5 space-y-2">
      <div className="text-[10px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
        Reply to Customer (Sends via Pancake)
      </div>
      {audience === 'owner' && cleanDraft && (
        <div className="rounded-lg border border-border/70 bg-muted/40 p-2 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-semibold text-muted-foreground">
              AI Draft (unvetted — verify first)
            </span>
            <button
              type="button"
              disabled={sending || disabled}
              onClick={() => setText(cleanDraft)}
              className="text-[10px] font-semibold px-2 py-0.5 rounded bg-background border border-border hover:bg-muted disabled:opacity-50"
            >
              Use draft
            </button>
          </div>
          <p className="text-[11px] text-muted-foreground whitespace-pre-wrap break-words">{cleanDraft}</p>
        </div>
      )}
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Type your reply to the customer..."
        rows={3}
        disabled={sending || disabled}
        className="w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-[11px] leading-relaxed"
      />
      <div className="flex items-center justify-between gap-2">
        <FlagBotLink detail={{ psid, customerName, chatbotReplyId, source: 'handoff_card' }} />
        <Button
          type="button"
          size="sm"
          disabled={sending || disabled || !text.trim()}
          onClick={() => void handleSend()}
          className="bg-indigo-600 hover:bg-indigo-700 text-white h-7 px-3 text-xs"
        >
          <Send className="w-3 h-3 mr-1.5" />
          {sending ? 'Sending...' : 'Send Reply'}
        </Button>
      </div>
    </div>
  );
}
