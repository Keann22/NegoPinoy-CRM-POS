'use client';

import React from 'react';
import { ExternalLink, Megaphone, MessageSquareText, RefreshCw, Sparkles } from 'lucide-react';
import type { CustomerPancakeContext } from '@/types';

interface CustomerActivityTabProps {
  context: CustomerPancakeContext | null;
  loading: boolean;
  onRefresh: () => void;
  onOpenComment?: (commentId: string) => void;
}

export function CustomerActivityTab({
  context,
  loading,
  onRefresh,
  onOpenComment,
}: CustomerActivityTabProps) {
  return (
    <div className="space-y-4 text-xs">
      <div className="flex items-center justify-between">
        <span className="font-bold uppercase tracking-wider text-[10px] text-muted-foreground">
          Pancake Ad &amp; Post Activity
        </span>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-border bg-background hover:bg-muted text-[10px] font-semibold disabled:opacity-50"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Ad Clicks */}
      <div className="space-y-2">
        <div className="flex items-center gap-1.5 font-bold text-foreground">
          <Megaphone className="w-3.5 h-3.5 text-amber-500" />
          <span>Ad Clicks ({context?.adHistory.length ?? 0})</span>
        </div>
        {!context?.adHistory.length ? (
          <p className="text-[11px] text-muted-foreground bg-muted/30 rounded-xl p-3">
            No ad click recorded for this customer.
          </p>
        ) : (
          context.adHistory.map((ad) => (
            <div key={ad.id} className="p-2.5 rounded-xl border border-border bg-background space-y-1.5">
              <div className="flex items-start gap-2">
                {ad.photoUrl && (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={ad.photoUrl}
                    alt="Ad"
                    className="w-11 h-11 rounded-lg object-cover border border-border shrink-0"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-foreground leading-snug">
                    {ad.campaignName || ad.adTitle || 'Facebook Ad'}
                  </div>
                  {ad.adTitle && ad.campaignName && ad.adTitle !== ad.campaignName && (
                    <div className="text-[10px] text-muted-foreground truncate">{ad.adTitle}</div>
                  )}
                  <div className="text-[10px] text-muted-foreground mt-0.5">
                    Clicked{' '}
                    {new Date(ad.clickedAt).toLocaleString('en-PH', {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </div>
                </div>
              </div>
              {ad.postCaption && (
                <p className="text-[10px] text-muted-foreground line-clamp-3 border-t border-border/50 pt-1.5">
                  {ad.postCaption}
                </p>
              )}
            </div>
          ))
        )}
      </div>

      {/* Customer Comments */}
      <div className="space-y-2">
        <div className="flex items-center gap-1.5 font-bold text-foreground">
          <MessageSquareText className="w-3.5 h-3.5 text-blue-500" />
          <span>Post Comments ({context?.comments.length ?? 0})</span>
        </div>
        {!context?.comments.length ? (
          <p className="text-[11px] text-muted-foreground bg-muted/30 rounded-xl p-3">
            No synced comments from this customer yet.
          </p>
        ) : (
          context.comments.map((c) => (
            <div key={c.id} className="p-2.5 rounded-xl border border-border bg-background space-y-1.5">
              <div className="flex items-start gap-2">
                {c.postImageUrl && (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={c.postImageUrl}
                    alt="Post"
                    className="w-10 h-10 rounded-lg object-cover border border-border shrink-0"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-foreground">&ldquo;{c.commentText}&rdquo;</p>
                  <div className="text-[10px] text-muted-foreground mt-0.5">
                    {new Date(c.commentedAt).toLocaleString('en-PH', {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </div>
                </div>
              </div>
              <div className="flex items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-1">
                  {c.publicReplySentAt && (
                    <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                      Comment ✓
                    </span>
                  )}
                  {c.pmReplySentAt && (
                    <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-700 dark:text-blue-300">
                      PM ✓
                    </span>
                  )}
                </div>
                {onOpenComment && (
                  <button
                    type="button"
                    onClick={() => onOpenComment(c.id)}
                    className="text-[10px] font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    Open in Comments →
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Pancake Engaged Posts */}
      {Boolean(context?.activities.length) && (
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 font-bold text-foreground">
            <Sparkles className="w-3.5 h-3.5 text-purple-500" />
            <span>Engaged Posts ({context?.activities.length})</span>
          </div>
          {context?.activities.map((a, idx) => (
            <div key={`${a.postId}-${idx}`} className="p-2.5 rounded-xl border border-border bg-background space-y-1">
              <div className="flex items-start gap-2">
                {a.imageUrl && (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={a.imageUrl}
                    alt="Engaged post"
                    className="w-10 h-10 rounded-lg object-cover border border-border shrink-0"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] text-foreground line-clamp-2">
                    {a.message || 'Facebook Post'}
                  </p>
                  <div className="flex items-center justify-between text-[10px] text-muted-foreground mt-1">
                    <span>
                      {new Date(a.insertedAt).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })}
                    </span>
                    {a.permalinkUrl && (
                      <a
                        href={a.permalinkUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-0.5 text-blue-600 dark:text-blue-400 hover:underline"
                      >
                        Post <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
