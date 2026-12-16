'use client';

import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Megaphone, MessageSquareText } from 'lucide-react';
import type { CustomerPancakeContext } from '@/types';

interface ChatAdActivityStripProps {
  context: CustomerPancakeContext | null;
  onOpenComment?: (commentId: string) => void;
}

export function ChatAdActivityStrip({ context, onOpenComment }: ChatAdActivityStripProps) {
  const [expanded, setExpanded] = useState(false);

  if (!context || (!context.fromAd && context.comments.length === 0)) {
    return null;
  }

  const ad = context.latestAd;
  const comments = context.comments;

  return (
    <div className="px-4 py-2 border-b border-border bg-amber-500/5 dark:bg-amber-500/10 text-xs shrink-0 space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {context.fromAd && ad && (
            <div className="flex items-center gap-2 min-w-0">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-800 dark:text-amber-300 font-bold text-[10px] shrink-0">
                <Megaphone className="w-3 h-3" />
                From Ad
              </span>
              {ad.photoUrl && (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={ad.photoUrl}
                  alt="Ad creative"
                  className="w-6 h-6 rounded object-cover border border-border shrink-0"
                />
              )}
              <span className="font-semibold text-foreground truncate max-w-[260px]">
                {ad.campaignName || ad.adTitle || 'Facebook Ad'}
              </span>
              <span className="text-[10px] text-muted-foreground shrink-0">
                {new Date(ad.clickedAt).toLocaleDateString('en-PH', {
                  month: 'short',
                  day: 'numeric',
                })}
              </span>
            </div>
          )}

          {comments.length > 0 && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-500/15 text-blue-700 dark:text-blue-300 font-semibold text-[10px] hover:bg-blue-500/25 transition-colors"
            >
              <MessageSquareText className="w-3 h-3" />
              <span>
                Commented on {comments.length} post{comments.length > 1 ? 's' : ''}
              </span>
              {expanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>
          )}
        </div>
      </div>

      {expanded && comments.length > 0 && (
        <div className="space-y-1.5 pt-1">
          {comments.slice(0, 3).map((c) => (
            <div
              key={c.id}
              className="flex items-start justify-between gap-2 p-2 rounded-xl bg-background/80 border border-border"
            >
              <div className="flex items-start gap-2 min-w-0">
                {c.postImageUrl && (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={c.postImageUrl}
                    alt="Post"
                    className="w-8 h-8 rounded-lg object-cover border border-border shrink-0"
                  />
                )}
                <div className="min-w-0">
                  <p className="text-[11px] font-medium text-foreground">
                    &ldquo;{c.commentText}&rdquo;
                  </p>
                  {c.postCaption && (
                    <p className="text-[10px] text-muted-foreground truncate max-w-[340px]">
                      Post: {c.postCaption}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {c.publicReplySentAt && (
                  <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                    Replied
                  </span>
                )}
                {c.pmReplySentAt && (
                  <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-700 dark:text-blue-300">
                    PM Sent
                  </span>
                )}
                {onOpenComment && (
                  <button
                    type="button"
                    onClick={() => onOpenComment(c.id)}
                    className="text-[10px] font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    View
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
