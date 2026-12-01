'use client';

import { useState } from 'react';
import { Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import type { ChatFollowup, ChatFollowupAnswer } from '@/types/chat-followups.types';

const REASON_LABEL: Record<ChatFollowup['reason'], string> = {
  ready: 'Was ready to order',
  budget: 'Budget worry',
  thinking: 'Wanted to think / ask at home',
  deciding: 'Choosing between options',
  asked: 'Asked about price / size / terms',
};

function timeLeft(iso: string): string {
  const mins = Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 60_000));
  return mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Older iPhone / Huawei browsers: fall back to a hidden textarea.
    const el = document.createElement('textarea');
    el.value = text;
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  }
}

/** One follow-up: who, what they asked, how long the 24-hour window has left, and the draft. */
export function ChatFollowupCard({
  f,
  busy,
  onAnswer,
  onCopied,
}: {
  f: ChatFollowup;
  busy: boolean;
  onAnswer: (f: ChatFollowup, a: ChatFollowupAnswer) => void;
  onCopied: (ok: boolean) => void;
}) {
  const [text, setText] = useState(f.draft);
  const closesSoon = new Date(f.windowClosesAt).getTime() - Date.now() < 3 * 3600_000;
  return (
    <li className="space-y-2 rounded-md border p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <p className="font-semibold">{f.customerName || 'Customer'}</p>
        <span className={`text-xs font-medium ${closesSoon ? 'text-red-600 dark:text-red-400' : 'text-muted-foreground'}`}>
          Window closes in {timeLeft(f.windowClosesAt)}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">
        {f.stage === 1 ? 'Check-in (3 hours after)' : 'Last nudge before the 24-hour window closes'} · {REASON_LABEL[f.reason]} ·{' '}
        {f.assignedToMe ? 'Your chat' : f.metaAgentName ? `Meta assigned: ${f.metaAgentName}` : 'Any sales agent'}
      </p>
      <blockquote className="border-l-2 pl-2 text-sm italic text-muted-foreground whitespace-pre-line">{f.customerSaid}</blockquote>
      <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} className="text-sm" />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={async () => onCopied(await copyText(text))}>
          <Copy className="mr-1 h-4 w-4" /> Copy
        </Button>
        <Button size="sm" disabled={busy} onClick={() => onAnswer(f, 'sent')}>Sent</Button>
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => onAnswer(f, 'ordered')}>Customer ordered</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => onAnswer(f, 'not_needed')}>Not needed</Button>
      </div>
    </li>
  );
}
