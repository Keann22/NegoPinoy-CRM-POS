'use client';

import { MessageCircleHeart } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { usePopupSnooze } from '@/hooks/usePopupSnooze';
import { useDueFollowups } from '@/hooks/useChatFollowups';
import { rememberDeskPreferredTab } from '@/lib/messenger-ai/messenger-desk';
import type { ChatFollowup, ChatFollowupAnswer } from '@/types/chat-followups.types';
import { ChatFollowupCard } from './chat-followup-card';

/**
 * Option A 3-stage follow-ups before Facebook's 24-hour window closes.
 * Supports 1-click Send via Pancake (with Stage 2 catalog photo) or Copy + Mark Sent.
 */
export function ChatFollowupPopup() {
  const { toast } = useToast();
  const {
    followups: items,
    defaultIncludePhoto,
    autoSendActive,
    busyId,
    reload,
    answer: answerStore,
    sendPancake: sendPancakeStore,
  } = useDueFollowups(true);
  const { minimized, setMinimized } = usePopupSnooze('chat-followups', reload);

  const sendPancake = async (f: ChatFollowup, draft: string, includePhoto: boolean) => {
    try {
      const res = await sendPancakeStore(f.id, draft, includePhoto);
      toast({
        title: res.photoSent ? 'Follow-up + photo sent via Pancake' : 'Follow-up sent via Pancake',
        description: f.customerName ?? undefined,
      });
    } catch (e) {
      toast({
        title: 'Could not send via Pancake',
        description: e instanceof Error ? e.message : String(e),
        variant: 'destructive',
      });
    }
  };

  const answer = async (f: ChatFollowup, a: ChatFollowupAnswer) => {
    try {
      await answerStore(f.id, a);
      const titles: Record<ChatFollowupAnswer, string> = {
        sent: 'Saved: follow-up sent',
        ordered: 'Nice! Saved as ordered',
        not_needed: 'Okay, no follow-up for this chat',
      };
      toast({ title: titles[a], description: f.customerName ?? undefined });
    } catch (e) {
      toast({ title: 'Could not save', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    }
  };

  if (items.length === 0) return null;

  const snooze = () => {
    rememberDeskPreferredTab('followups');
    setMinimized(true);
  };

  if (minimized) {
    return null;
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o) snooze(); }}>
      <DialogContent
        className="max-h-[90vh] max-w-lg overflow-y-auto"
        onPointerDownOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-pink-800 dark:text-pink-300">
            <MessageCircleHeart className="h-5 w-5" />{' '}
            {autoSendActive ? 'Follow-ups that failed to auto-send' : 'Follow up before the chat window closes'}
          </DialogTitle>
          <DialogDescription>
            {autoSendActive ? (
              <>
                Auto-send could not deliver these follow-ups. Check the chat first to confirm the customer did not
                already receive it, then retry or mark as handled.
              </>
            ) : (
              <>
                Interested customers who went quiet. Review or edit the message, then tap <b>Send via Pancake</b> (or
                Copy &amp; Mark Sent).
              </>
            )}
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
          <Button variant="outline" onClick={snooze}>Later</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
