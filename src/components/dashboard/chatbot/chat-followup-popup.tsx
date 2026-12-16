'use client';

import { useCallback, useEffect, useState } from 'react';
import { MessageCircleHeart } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { usePopupSnooze } from '@/hooks/usePopupSnooze';
import {
  answerFollowup,
  fetchDueFollowupsWithConfig,
  sendFollowupViaPancakeClient,
} from '@/hooks/useChatFollowups';
import type { ChatFollowup, ChatFollowupAnswer } from '@/types/chat-followups.types';
import { ChatFollowupCard } from './chat-followup-card';

const REFRESH_MS = 5 * 60 * 1000;

/**
 * Option A 3-stage follow-ups before Facebook's 24-hour window closes.
 * Supports 1-click Send via Pancake (with Stage 2 catalog photo) or Copy + Mark Sent.
 */
export function ChatFollowupPopup() {
  const { toast } = useToast();
  const [items, setItems] = useState<ChatFollowup[]>([]);
  const [defaultIncludePhoto, setDefaultIncludePhoto] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(
    () =>
      fetchDueFollowupsWithConfig().then((res) => {
        setItems(res.followups);
        setDefaultIncludePhoto(res.defaultIncludePhoto);
      }),
    []
  );
  useEffect(() => {
    const initial = setTimeout(() => { void load(); }, 2400);
    const t = setInterval(load, REFRESH_MS);
    return () => {
      clearTimeout(initial);
      clearInterval(t);
    };
  }, [load]);
  const { minimized, setMinimized } = usePopupSnooze('chat-followups', load);

  const sendPancake = async (f: ChatFollowup, draft: string, includePhoto: boolean) => {
    setBusyId(f.id);
    try {
      const res = await sendFollowupViaPancakeClient(f.id, draft, includePhoto);
      toast({
        title: res.photoSent ? 'Follow-up + photo sent via Pancake' : 'Follow-up sent via Pancake',
        description: f.customerName ?? undefined,
      });
      await load();
    } catch (e) {
      toast({
        title: 'Could not send via Pancake',
        description: e instanceof Error ? e.message : String(e),
        variant: 'destructive',
      });
      await load();
    } finally {
      setBusyId(null);
    }
  };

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
            Interested customers who went quiet. Review or edit the message, then tap <b>Send via Pancake</b> (or Copy &amp; Mark Sent).
          </DialogDescription>
        </DialogHeader>
        <ul className="space-y-3">
          {items.map((f) => (
            <ChatFollowupCard
              key={f.id}
              f={f}
              busy={busyId === f.id}
              defaultIncludePhoto={defaultIncludePhoto}
              onSendPancake={sendPancake}
              onAnswer={answer}
              onCopied={(ok) => toast({ title: ok ? 'Copied to clipboard' : 'Could not copy: select the text and copy it' })}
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
