'use client';

import React, { useEffect, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  MessageCircle,
  MessageSquareText,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import type { PancakePostCommentRecord } from '@/types';
import { ChatAvatar } from './ChatSidebar';

interface ChatCommentWorkspaceProps {
  comment: PancakePostCommentRecord | null;
  drafting: boolean;
  sending: boolean;
  dismissing?: boolean;
  hiding?: boolean;
  onGenerateDraft: (commentId: string) => Promise<void>;
  onSendReplies: (params: {
    commentId: string;
    sendPublic: boolean;
    publicText?: string;
    sendPm: boolean;
    pmText?: string;
    forceResendPublic?: boolean;
    forceResendPm?: boolean;
  }) => Promise<void>;
  onDismiss: (commentId: string) => Promise<void>;
  onToggleHide?: (commentId: string, isHidden: boolean) => Promise<void>;
  onOpenInboxChat: (psid: string) => void;
}

export function ChatCommentWorkspace({
  comment,
  drafting,
  sending,
  dismissing = false,
  hiding = false,
  onGenerateDraft,
  onSendReplies,
  onDismiss,
  onToggleHide,
  onOpenInboxChat,
}: ChatCommentWorkspaceProps) {
  const [publicText, setPublicText] = useState('');
  const [pmText, setPmText] = useState('');

  useEffect(() => {
    if (!comment) return;
    setPublicText(comment.publicReplyText || comment.aiPublicReplyDraft || '');
    setPmText(comment.pmReplyText || comment.aiPmReplyDraft || '');
  }, [comment]);

  if (!comment) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-muted-foreground">
        <MessageSquareText className="w-12 h-12 mb-3 opacity-20" />
        <h3 className="font-bold text-sm text-foreground">Select a Post Comment</h3>
        <p className="text-xs text-muted-foreground mt-1 max-w-xs">
          Pick a customer comment from the left or click Sync &amp; Draft to load recent Facebook comments.
        </p>
      </div>
    );
  }

  const custName = comment.customerName || `Customer-${comment.customerPsid.slice(-4)}`;
  const ageDays = (Date.now() - new Date(comment.commentedAt).getTime()) / 86400_000;
  const pmEligible = comment.canReplyPrivately && ageDays <= 7;
  const canSendPublic = Boolean(publicText.trim()) && !comment.publicReplySentAt;
  const canSendPm = Boolean(pmText.trim()) && !comment.pmReplySentAt;
  const combinedLabel = sending
    ? 'Sending...'
    : canSendPublic && canSendPm
      ? 'Reply Comment + Send PM'
      : canSendPublic
        ? comment.pmReplySentAt
          ? 'Send Remaining Comment'
          : 'Send Comment Reply'
        : canSendPm
          ? comment.publicReplySentAt
            ? 'Send Remaining PM'
            : 'Send Private PM'
          : comment.publicReplySentAt && comment.pmReplySentAt
            ? 'Both Sent ✓'
            : comment.publicReplySentAt
              ? 'Comment Sent ✓'
              : comment.pmReplySentAt
                ? 'PM Sent ✓'
                : 'Write a Reply to Send';

  return (
    <div className="flex-1 flex flex-col bg-background min-w-0 h-full overflow-y-auto">
      {/* Header */}
      <div className="px-5 py-3.5 border-b border-border bg-card/80 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <ChatAvatar name={custName} psid={comment.customerPsid} size={38} />
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="font-bold text-sm text-foreground truncate">{custName}</h3>
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-blue-500/10 text-blue-600 dark:text-blue-400">
                {comment.source === 'meta' ? 'Meta Direct' : 'Pancake'}
              </span>
              {comment.isHidden && (
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300">
                  <EyeOff className="w-3 h-3" /> Hidden
                </span>
              )}
              {pmEligible && (
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                  7-day Private Reply OK
                </span>
              )}
            </div>
            <div className="text-[11px] text-muted-foreground">
              Commented {new Date(comment.commentedAt).toLocaleString('en-PH')}
            </div>
          </div>
        </div>

        {!comment.customerPsid.startsWith('fb_commenter_') && (
          <button
            type="button"
            onClick={() => onOpenInboxChat(comment.customerPsid)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border bg-card hover:bg-muted text-xs font-semibold shrink-0"
          >
            <MessageCircle className="w-3.5 h-3.5 text-blue-500" />
            <span>Open Inbox Chat</span>
          </button>
        )}
      </div>

      <div className="p-5 space-y-4">
        {/* Source Post Preview */}
        <div className="p-3.5 rounded-2xl border border-border bg-card/60 flex items-start gap-3">
          {comment.postImageUrl && (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={comment.postImageUrl}
              alt="Facebook post"
              className="w-16 h-16 rounded-xl object-cover border border-border shrink-0"
            />
          )}
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                Source Facebook Post {comment.adCampaignName ? `• Ad: ${comment.adCampaignName}` : ''}
              </span>
              {comment.postPermalinkUrl && (
                <a
                  href={comment.postPermalinkUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline shrink-0"
                >
                  View Post <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
            <p className="text-xs text-foreground/90 whitespace-pre-line line-clamp-4">
              {comment.postCaption || '(Post has no text caption — see post photo)'}
            </p>
          </div>
        </div>

        {/* Customer Comment */}
        <div className="p-4 rounded-2xl border border-blue-500/30 bg-blue-500/5 space-y-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
            Customer Comment
          </div>
          <p className="text-sm font-medium text-foreground whitespace-pre-wrap">{comment.commentText}</p>
        </div>

        {/* AI Dual Draft Panel */}
        <div className="p-4 rounded-2xl border border-border bg-card space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bot className="w-4 h-4 text-emerald-500" />
              <span className="text-xs font-bold">AI Sales Chatbot — Public Comment + Private PM</span>
              {comment.aiIntent && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-muted text-foreground">
                  {comment.aiIntent.replace(/_/g, ' ')} • {Math.round((comment.aiConfidence ?? 0) * 100)}%
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => void onGenerateDraft(comment.id)}
              disabled={drafting}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-background hover:bg-muted text-xs font-semibold disabled:opacity-50"
            >
              <Sparkles className={`w-3.5 h-3.5 text-amber-500 ${drafting ? 'animate-spin' : ''}`} />
              <span>{comment.aiGeneratedAt ? 'Regenerate AI Draft' : 'Generate AI Draft'}</span>
            </button>
          </div>

          {comment.aiReasoning && (
            <p className="text-[11px] text-muted-foreground bg-muted/40 rounded-xl px-3 py-2">
              {comment.aiReasoning}
            </p>
          )}

          {comment.deliveryError && (
            <div className="text-[11px] text-rose-700 dark:text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3 py-2">
              {comment.deliveryError}
            </div>
          )}

          {/* Public Comment Box */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold">1. Public Comment Reply</span>
              {comment.publicReplySentAt && (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="w-3 h-3" /> Sent by {comment.publicReplySentBy || 'Staff'}
                </span>
              )}
            </div>
            <textarea
              value={publicText}
              onChange={(e) => setPublicText(e.target.value)}
              rows={2}
              placeholder="Write or generate a friendly public comment reply..."
              className="w-full text-xs rounded-xl border border-input bg-background px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          {/* Private PM Box */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold">2. Private Message (PM to Messenger)</span>
              {comment.pmReplySentAt && (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-blue-600 dark:text-blue-400">
                  <CheckCircle2 className="w-3 h-3" /> PM Sent ({comment.pmChannel || 'private_reply'})
                </span>
              )}
            </div>
            <textarea
              value={pmText}
              onChange={(e) => setPmText(e.target.value)}
              rows={4}
              placeholder="Write or generate the Messenger PM (prices, sizes, COD/lay-away, order intake)..."
              className="w-full text-xs rounded-xl border border-input bg-background px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={sending || (!canSendPublic && !canSendPm)}
                onClick={() =>
                  void onSendReplies({
                    commentId: comment.id,
                    sendPublic: canSendPublic,
                    publicText,
                    sendPm: canSendPm,
                    pmText,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{combinedLabel}</span>
              </button>

              <button
                type="button"
                disabled={sending || !publicText.trim()}
                onClick={() =>
                  void onSendReplies({
                    commentId: comment.id,
                    sendPublic: true,
                    publicText,
                    sendPm: false,
                    forceResendPublic: Boolean(comment.publicReplySentAt),
                  })
                }
                className="px-3 py-2 rounded-xl border border-border bg-background hover:bg-muted text-xs font-semibold disabled:opacity-50"
              >
                {comment.publicReplySentAt ? 'Resend Comment' : 'Comment Only'}
              </button>

              <button
                type="button"
                disabled={sending || !pmText.trim()}
                onClick={() =>
                  void onSendReplies({
                    commentId: comment.id,
                    sendPublic: false,
                    sendPm: true,
                    pmText,
                    forceResendPm: Boolean(comment.pmReplySentAt),
                  })
                }
                className="px-3 py-2 rounded-xl border border-border bg-background hover:bg-muted text-xs font-semibold disabled:opacity-50"
              >
                {comment.pmReplySentAt ? 'Resend PM' : 'PM Only'}
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              {onToggleHide && (
                <button
                  type="button"
                  disabled={sending || drafting || dismissing || hiding}
                  onClick={() => void onToggleHide(comment.id, !comment.isHidden)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-border text-xs text-muted-foreground hover:text-foreground hover:bg-muted disabled:opacity-50"
                >
                  {comment.isHidden ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  <span>{hiding ? 'Updating...' : comment.isHidden ? 'Unhide' : 'Hide'}</span>
                </button>
              )}
              {comment.status !== 'dismissed' && (
                <button
                  type="button"
                  disabled={sending || drafting || dismissing || hiding}
                  onClick={() => void onDismiss(comment.id)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs text-muted-foreground hover:text-foreground hover:bg-muted disabled:opacity-50"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>{dismissing ? 'Dismissing...' : 'Dismiss'}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
