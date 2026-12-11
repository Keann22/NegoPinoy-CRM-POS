'use client';

import { useCallback, useEffect, useState } from 'react';
import { MessageCircleHeart } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { usePopupSnooze } from '@/hooks/usePopupSnooze';
import { answerFollowup, fetchDueFollowups } from '@/hooks/useChatFollowups';
import type { ChatFollowup, ChatFollowupAnswer } from '@/types/chat-followups.types';
import { ChatFollowupCard } from './chat-followup-card';

const REFRESH_MS = 5 * 60 * 1000;

/**
 * Follow up before Facebook's 24-hour window closes (owner, 2026-12-01). Interested
 * customers who went quiet come back to the sales agent ~3 h and ~21 h after their last
 * message, with a Wais na Nanay draft to copy into Business Suite. Agents don't watch the
 * bell, so it pops up; "Later" hides it 30 minutes.
 */
export function ChatFollowupPopup() {
  const { toast } = useToast();
  const [items, setItems] = useState<ChatFollowup[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(() => fetchDueFollowups().then(setItems), []);
  useEffect(() => {
    const initial = setTimeout(() => { void load(); }, 2400);
    const t = setInterval(load, REFRESH_MS);
    return () => {
      clearTimeout(initial);
      clearInterval(t);
    };
  }, [load]);
  const { minimized, setMinimized } = usePopupSnooze('chat-followups', load);

  const answer = async (f: ChatFollowup, a: ChatFollowupAnswer) => {
    setBusyId(f.id);
    try {
      await answerFollowup(f.id, a);
      const titles: Record<ChatFollowupAnswer, string> = {
        sent: 'Saved: follow-up sent',
        ordered: 'Nice! Saved as ordered',
        not_needed: 'Okay, no follow-up for this chat',
      };
      toast({ title: titles[a], description: f.customerName ?? undefined });
      await load();
    } catch (e) {
      toast({ title: 'Could not save', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
      await load();
    } finally {
      setBusyId(null);
    }
  };

  if (items.length === 0) return null;

  if (minimized) {
    return (
      <button
        type="button"
        onClick={() => setMinimized(false)}
        className="fixed bottom-52 left-4 z-50 inline-flex items-center gap-2 rounded-full bg-pink-700 px-4 py-2 text-sm font-semibold text-white shadow-lg hover:bg-pink-800"
      >
        <MessageCircleHeart className="h-4 w-4" /> {items.length} follow-up{items.length === 1 ? '' : 's'} due
      </button>
    );
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o) setMinimized(true); }}>
      <DialogContent
        className="max-h-[90vh] max-w-lg overflow-y-auto"
        onPointerDownOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-pink-800 dark:text-pink-300">
            <MessageCircleHeart className="h-5 w-5" /> Follow up before the chat window closes
          </DialogTitle>
          <DialogDescription>
            These customers were interested, then went quiet. Facebook only lets us message them within 24 hours of their
            last message. Copy the draft (edit it if you like), send it in Business Suite, then tap Sent.
          </DialogDescription>
        </DialogHeader>
        <ul className="space-y-3">
          {items.map((f) => (
            <ChatFollowupCard
              key={f.id}
              f={f}
              busy={busyId === f.id}
              onAnswer={answer}
              onCopied={(ok) => toast({ title: ok ? 'Copied: paste it in Business Suite' : 'Could not copy: select the text and copy it' })}
            />
          ))}
        </ul>
        <div className="flex justify-end">
          <Button variant="outline" onClick={() => setMinimized(true)}>Later</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
