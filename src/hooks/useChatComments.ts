'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useToast } from '@/hooks/use-toast';
import type { PancakePostCommentRecord } from '@/types';

export type CommentStatusFilter = 'pending' | 'replied' | 'all';

export function useChatComments(enabled: boolean) {
  const { toast } = useToast();
  const [comments, setComments] = useState<PancakePostCommentRecord[]>([]);
  const [selectedCommentId, setSelectedCommentId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<CommentStatusFilter>('pending');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [draftingId, setDraftingId] = useState<string | null>(null);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [dismissingId, setDismissingId] = useState<string | null>(null);
  const [hidingId, setHidingId] = useState<string | null>(null);
  const didInitialLoadRef = useRef(false);

  const fetchComments = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await fetch('/api/chat/comments');
      if (!res.ok) return;
      const json = (await res.json()) as { comments?: PancakePostCommentRecord[] };
      if (Array.isArray(json.comments)) {
        setComments(json.comments);
      }
    } catch {
      // ignore transient error
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!didInitialLoadRef.current) {
      didInitialLoadRef.current = true;
      void fetchComments(false);
      return;
    }
    if (enabled) void fetchComments(true);
  }, [enabled, fetchComments]);

  const syncComments = useCallback(
    async (generateDrafts = true) => {
      setSyncing(true);
      try {
        const res = await fetch('/api/chat/comments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'sync', generateDrafts }),
        });
        const json = (await res.json()) as {
          ok?: boolean;
          error?: string;
          metaWarning?: string;
          comments?: PancakePostCommentRecord[];
          syncResult?: { syncedCount?: number; error?: string };
          processed?: number;
        };
        if (!res.ok || !json.ok) {
          throw new Error(json.error || json.syncResult?.error || 'Comment sync failed');
        }
        if (Array.isArray(json.comments)) setComments(json.comments);
        toast({
          title: `Synced ${json.syncResult?.syncedCount ?? 0} comment(s)`,
          description: json.metaWarning
            ? `Meta sync note: ${json.metaWarning}`
            : json.processed
              ? `Generated ${json.processed} AI draft(s).`
              : undefined,
        });
      } catch (err) {
        toast({
          variant: 'destructive',
          title: 'Comment sync failed',
          description: err instanceof Error ? err.message : String(err),
        });
      } finally {
        setSyncing(false);
      }
    },
    [toast]
  );

  const generateDraft = useCallback(
    async (commentId: string) => {
      setDraftingId(commentId);
      try {
        const res = await fetch('/api/chat/comments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'generate_draft', commentId }),
        });
        const json = (await res.json()) as { ok?: boolean; comment?: PancakePostCommentRecord; error?: string };
        if (!res.ok || !json.ok || !json.comment) {
          throw new Error(json.error || 'AI draft generation failed');
        }
        setComments((prev) => prev.map((c) => (c.id === commentId ? json.comment! : c)));
      } catch (err) {
        toast({
          variant: 'destructive',
          title: 'AI draft failed',
          description: err instanceof Error ? err.message : String(err),
        });
      } finally {
        setDraftingId(null);
      }
    },
    [toast]
  );

  const sendReplies = useCallback(
    async (params: {
      commentId: string;
      sendPublic: boolean;
      publicText?: string;
      sendPm: boolean;
      pmText?: string;
      forceResendPublic?: boolean;
      forceResendPm?: boolean;
    }) => {
      setSendingId(params.commentId);
      try {
        const res = await fetch('/api/chat/comments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'send_reply', ...params }),
        });
        const json = (await res.json()) as {
          ok?: boolean;
          comment?: PancakePostCommentRecord;
          errors?: string[];
          error?: string;
        };
        if (json.comment) {
          setComments((prev) => prev.map((c) => (c.id === params.commentId ? json.comment! : c)));
        }
        if (!res.ok || !json.ok) {
          throw new Error(json.errors?.join(' | ') || json.error || 'Reply failed');
        }
        toast({
          title:
            params.sendPublic && params.sendPm
              ? 'Comment reply + Private PM sent!'
              : params.sendPublic
              ? 'Public comment reply sent!'
              : 'Private PM sent!',
        });
      } catch (err) {
        toast({
          variant: 'destructive',
          title: 'Send failed',
          description: err instanceof Error ? err.message : String(err),
        });
      } finally {
        setSendingId(null);
      }
    },
    [toast]
  );

  const dismissComment = useCallback(
    async (commentId: string) => {
      setDismissingId(commentId);
      try {
        const res = await fetch('/api/chat/comments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'dismiss', commentId }),
        });
        if (!res.ok) throw new Error('Dismiss failed');
        setComments((prev) => prev.map((c) => (c.id === commentId ? { ...c, status: 'dismissed' } : c)));
      } catch (err) {
        toast({
          variant: 'destructive',
          title: 'Dismiss failed',
          description: err instanceof Error ? err.message : String(err),
        });
      } finally {
        setDismissingId(null);
      }
    },
    [toast]
  );

  const toggleHideComment = useCallback(
    async (commentId: string, isHidden: boolean) => {
      setHidingId(commentId);
      try {
        const res = await fetch('/api/chat/comments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'toggle_hide', commentId, isHidden }),
        });
        const json = (await res.json()) as { ok?: boolean; comment?: PancakePostCommentRecord; error?: string };
        if (!res.ok || !json.ok || !json.comment) {
          throw new Error(json.error || 'Failed to update comment visibility');
        }
        setComments((prev) => prev.map((c) => (c.id === commentId ? json.comment! : c)));
        toast({ title: isHidden ? 'Comment hidden on Facebook' : 'Comment unhidden on Facebook' });
      } catch (err) {
        toast({
          variant: 'destructive',
          title: 'Visibility update failed',
          description: err instanceof Error ? err.message : String(err),
        });
      } finally {
        setHidingId(null);
      }
    },
    [toast]
  );

  const filteredComments = useMemo(() => {
    let list = comments;
    if (statusFilter === 'pending') {
      list = list.filter((c) => c.status === 'new' || c.status === 'drafted' || c.status === 'escalated');
    } else if (statusFilter === 'replied') {
      list = list.filter(
        (c) => c.status === 'replied_public' || c.status === 'replied_pm' || c.status === 'replied_both'
      );
    }
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      list = list.filter(
        (c) =>
          (c.customerName || '').toLowerCase().includes(q) ||
          c.commentText.toLowerCase().includes(q) ||
          (c.postCaption || '').toLowerCase().includes(q)
      );
    }
    return list;
  }, [comments, statusFilter, searchQuery]);

  const pendingCount = useMemo(
    () => comments.filter((c) => c.status === 'new' || c.status === 'drafted' || c.status === 'escalated').length,
    [comments]
  );

  const selectedComment = useMemo(
    () => comments.find((c) => c.id === selectedCommentId) || filteredComments[0] || null,
    [comments, selectedCommentId, filteredComments]
  );

  return {
    comments: filteredComments,
    allComments: comments,
    pendingCount,
    selectedComment,
    selectedCommentId: selectedComment?.id ?? null,
    setSelectedCommentId,
    statusFilter,
    setStatusFilter,
    searchQuery,
    setSearchQuery,
    loading,
    syncing,
    draftingId,
    sendingId,
    dismissingId,
    hidingId,
    syncComments,
    generateDraft,
    sendReplies,
    dismissComment,
    toggleHideComment,
  };
}
