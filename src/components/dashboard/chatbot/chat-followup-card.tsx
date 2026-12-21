'use client';

import { useState } from 'react';
import { Copy, Image as ImageIcon, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import type { ChatFollowup, ChatFollowupAnswer, ChatFollowupStage } from '@/types/chat-followups.types';
import { FlagBotLink } from './FlagBotLink';

const REASON_LABEL: Record<ChatFollowup['reason'], string> = {
  ready: 'Was ready to order',
  budget: 'Budget worry',
  thinking: 'Wanted to think / ask at home',
  deciding: 'Choosing between options',
  asked: 'Asked about price / size / terms',
};

const STAGE_LABEL: Record<ChatFollowupStage, string> = {
  1: 'Touch 1 · Check-in',
  2: 'Touch 2 · Tailored Pick',
  3: 'Touch 3 · Last Nudge (High-Intent)',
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

/** One follow-up: who, what they asked, Touch 1/2/3 badge, Stage 2 photo pick, and 1-click Pancake send. */
export function ChatFollowupCard({
  f,
  busy,
  defaultIncludePhoto = true,
  onSendPancake,
  onAnswer,
  onCopied,
}: {
  f: ChatFollowup;
  busy: boolean;
  defaultIncludePhoto?: boolean;
  onSendPancake: (f: ChatFollowup, draft: string, includePhoto: boolean) => void;
  onAnswer: (f: ChatFollowup, a: ChatFollowupAnswer) => void;
  onCopied: (ok: boolean) => void;
}) {
  const [text, setText] = useState(f.draft);
  const [includePhoto, setIncludePhoto] = useState(
    Boolean(defaultIncludePhoto && f.stage === 2 && f.recommendedImageUrl && !f.photoSent)
  );
  const closesSoon = new Date(f.windowClosesAt).getTime() - Date.now() < 3 * 3600_000;

  return (
    <li className="space-y-2 rounded-md border p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <div className="flex items-center gap-2">
          <p className="font-semibold">{f.customerName || 'Customer'}</p>
          <span className="rounded-full bg-pink-100 px-2 py-0.5 text-[11px] font-medium text-pink-800 dark:bg-pink-950 dark:text-pink-300">
            {STAGE_LABEL[f.stage]}
          </span>
        </div>
        <span className={`text-xs font-medium ${closesSoon ? 'text-red-600 dark:text-red-400' : 'text-muted-foreground'}`}>
          Window closes in {timeLeft(f.windowClosesAt)}
        </span>
      </div>

      <p className="text-xs text-muted-foreground">
        {REASON_LABEL[f.reason]} ·{' '}
        {f.assignedToMe ? 'Your chat' : f.metaAgentName ? `Assigned: ${f.metaAgentName}` : 'Any sales agent'}
      </p>

      <blockquote className="border-l-2 pl-2 text-sm italic text-muted-foreground whitespace-pre-line">
        {f.customerSaid}
      </blockquote>

      {f.stage === 2 && f.recommendedProductName && (
        <div className="flex items-center justify-between gap-2 rounded-md border bg-muted/40 p-2 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            {f.recommendedImageUrl ? (
              <img
                src={f.recommendedImageUrl}
                alt={f.recommendedProductName}
                className="h-10 w-10 shrink-0 rounded object-cover border"
              />
            ) : (
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded border bg-background text-muted-foreground">
                <ImageIcon className="h-4 w-4" />
              </div>
            )}
            <div className="min-w-0">
              <p className="font-medium truncate">{f.recommendedProductName}</p>
              <p className="text-muted-foreground">
                {f.recommendedProductPrice != null ? `₱${f.recommendedProductPrice.toLocaleString('en-PH')}` : 'In stock'}
                {' · '}No link (photo + message only)
              </p>
            </div>
          </div>
          {f.recommendedImageUrl &&
            (f.photoSent ? (
              <span className="shrink-0 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                Photo already sent
              </span>
            ) : (
              <label className="flex shrink-0 items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includePhoto}
                  onChange={(e) => setIncludePhoto(e.target.checked)}
                />
                <span>Attach photo</span>
              </label>
            ))}
        </div>
      )}

      {f.deliveryError && (
        <p className="text-xs text-red-600 dark:text-red-400">Last send error: {f.deliveryError}</p>
      )}

      <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} className="text-sm" />

      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy || !text.trim()} onClick={() => onSendPancake(f, text, includePhoto)}>
          <Send className="mr-1 h-3.5 w-3.5" /> Send via Pancake
        </Button>
        <Button size="sm" variant="outline" onClick={async () => onCopied(await copyText(text))}>
          <Copy className="mr-1 h-3.5 w-3.5" /> Copy
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => onAnswer(f, 'sent')}>
          Mark Sent
        </Button>
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => onAnswer(f, 'ordered')}>
          Customer ordered
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => onAnswer(f, 'not_needed')}>
          Not needed
        </Button>
        <FlagBotLink
          className="ml-auto self-center"
          detail={{ psid: f.customerPsid, customerName: f.customerName, botDraftText: f.draft, source: 'followup' }}
        />
      </div>
    </li>
  );
}
