'use client';

import React from 'react';
import { RefreshCw, Search, MessageSquareText, CheckCheck } from 'lucide-react';
import type { PancakePostCommentRecord } from '@/types';
import type { CommentStatusFilter } from '@/hooks/useChatComments';
import { ChatAvatar } from './ChatSidebar';

interface ChatCommentsListProps {
  comments: PancakePostCommentRecord[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  statusFilter: CommentStatusFilter;
  onStatusFilterChange: (f: CommentStatusFilter) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  loading: boolean;
  syncing: boolean;
  onSync: () => void;
}

function intentBadge(intent: PancakePostCommentRecord['aiIntent'], escalate: boolean) {
  if (intent === 'non_product_banter') {
    return { label: 'Banter', cls: 'bg-slate-500/15 text-slate-700 dark:text-slate-300' };
  }
  if (escalate) {
    return { label: 'Escalate', cls: 'bg-rose-500/15 text-rose-700 dark:text-rose-300' };
  }
  switch (intent) {
    case 'buy_intent':
      return { label: 'MINE / Buy', cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' };
    case 'price_inquiry':
      return { label: 'Price?', cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300' };
    case 'general_question':
      return { label: 'Question', cls: 'bg-blue-500/15 text-blue-700 dark:text-blue-300' };
    case 'praise_or_tag':
      return { label: 'Praise', cls: 'bg-purple-500/15 text-purple-700 dark:text-purple-300' };
    default:
      return null;
  }
}

export function ChatCommentsList({
  comments,
  selectedId,
  onSelect,
  statusFilter,
  onStatusFilterChange,
  searchQuery,
  onSearchChange,
  loading,
  syncing,
  onSync,
}: ChatCommentsListProps) {
  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="p-3 border-b border-border space-y-2.5 bg-muted/20">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-foreground">
            <MessageSquareText className="w-4 h-4 text-blue-500" />
            <span>Comments ({comments.length})</span>
          </div>
          <button
            type="button"
            onClick={onSync}
            disabled={syncing}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[10px] font-semibold disabled:opacity-50"
          >
            <RefreshCw className={`w-3 h-3 ${syncing ? 'animate-spin' : ''}`} />
            <span>{syncing ? 'Syncing...' : 'Sync & Draft'}</span>
          </button>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search commenter or post..."
            className="w-full text-xs bg-background border border-input rounded-xl pl-8 pr-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          />
        </div>

        <div className="flex p-0.5 bg-muted/60 rounded-xl text-[11px] font-medium text-muted-foreground">
          {(['pending', 'replied', 'all'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => onStatusFilterChange(tab)}
              className={`flex-1 py-1 rounded-lg capitalize transition-all ${
                statusFilter === tab ? 'bg-background text-foreground font-semibold shadow-xs' : 'hover:text-foreground'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-border/40">
        {loading && comments.length === 0 ? (
          <div className="p-8 text-center text-xs text-muted-foreground">Loading comments...</div>
        ) : comments.length === 0 ? (
          <div className="p-8 text-center text-xs text-muted-foreground space-y-2">
            <p>No comments in this view.</p>
            <button
              type="button"
              onClick={onSync}
              disabled={syncing}
              className="text-blue-600 dark:text-blue-400 font-semibold hover:underline disabled:opacity-50"
            >
              {syncing ? 'Syncing...' : 'Sync recent comments from Facebook'}
            </button>
          </div>
        ) : (
          comments.map((c) => {
            const isSelected = c.id === selectedId;
            const badge = intentBadge(c.aiIntent, c.aiShouldEscalate);
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => onSelect(c.id)}
                className={`w-full text-left p-3 transition-all flex items-start gap-2.5 ${
                  isSelected
                    ? 'bg-blue-500/10 dark:bg-blue-500/15 border-l-4 border-blue-500 pl-2'
                    : 'hover:bg-muted/40 border-l-4 border-transparent'
                }`}
              >
                <ChatAvatar name={c.customerName} psid={c.customerPsid} size={32} />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-semibold text-foreground truncate">
                      {c.customerName || `Customer-${c.customerPsid.slice(-4)}`}
                    </span>
                    <span className="text-[10px] text-muted-foreground shrink-0">
                      {new Date(c.commentedAt).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })}
                    </span>
                  </div>
                  <p className="text-[11px] text-foreground/90 truncate mt-0.5">&ldquo;{c.commentText}&rdquo;</p>
                  <div className="flex items-center gap-1 mt-1 flex-wrap">
                    {c.source === 'meta' && (
                      <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-600 dark:text-blue-400">
                        Meta
                      </span>
                    )}
                    {badge && (
                      <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${badge.cls}`}>
                        {badge.label}
                      </span>
                    )}
                    {c.publicReplySentAt && (
                      <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 inline-flex items-center gap-0.5">
                        <CheckCheck className="w-2.5 h-2.5" /> Comment
                      </span>
                    )}
                    {c.pmReplySentAt && (
                      <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-700 dark:text-blue-300 inline-flex items-center gap-0.5">
                        <CheckCheck className="w-2.5 h-2.5" /> PM
                      </span>
                    )}
                  </div>
                </div>
                {c.postImageUrl && (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={c.postImageUrl}
                    alt="Post"
                    className="w-9 h-9 rounded-lg object-cover border border-border shrink-0"
                  />
                )}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
