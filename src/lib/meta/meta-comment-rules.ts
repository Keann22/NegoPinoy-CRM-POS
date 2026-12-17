import type { PancakePostCommentRecord } from '@/types';

const PAGE_ID = '101058226004061';

export interface ParsedMetaFeedCommentValue {
  commentId: string;
  postId: string;
  parentId: string | null;
  fromId: string | null;
  fromName: string | null;
  isFromPage: boolean;
  verb: 'add' | 'edited' | 'hide' | 'unhide' | 'remove';
  message: string;
  photoUrl: string | null;
  createdTimeIso: string;
}

export function isPlaceholderCommenterPsid(psid: string | null | undefined): boolean {
  return Boolean(psid && psid.startsWith('fb_commenter_'));
}

export function shouldUseMetaForComment(
  comment: Pick<PancakePostCommentRecord, 'source' | 'pancakeConversationId'>,
  pancakeConfigured: boolean
): boolean {
  if (comment.source === 'meta' || comment.pancakeConversationId.startsWith('meta:')) {
    return true;
  }
  return !pancakeConfigured;
}

export function parseMetaFeedCommentValue(
  val: Record<string, unknown> | null | undefined,
  pageId: string = PAGE_ID
): ParsedMetaFeedCommentValue | null {
  if (!val || val.item !== 'comment') return null;

  const verbRaw = String(val.verb || '').toLowerCase();
  if (!['add', 'edited', 'hide', 'unhide', 'remove'].includes(verbRaw)) return null;
  const verb = verbRaw as ParsedMetaFeedCommentValue['verb'];

  const commentId = val.comment_id ? String(val.comment_id).trim() : '';
  const postId = val.post_id ? String(val.post_id).trim() : '';
  if (!commentId || !postId) return null;

  const fromObj =
    val.from && typeof val.from === 'object' && !Array.isArray(val.from)
      ? (val.from as Record<string, unknown>)
      : null;
  const fromId = fromObj?.id ? String(fromObj.id).trim() : null;
  const fromName = typeof fromObj?.name === 'string' && fromObj.name.trim() ? fromObj.name.trim() : null;
  const photoUrl = typeof val.photo === 'string' && val.photo.trim() ? val.photo.trim() : null;
  const rawMsg = typeof val.message === 'string' ? val.message.trim() : '';
  const message = rawMsg || (photoUrl ? '[Sent a photo]' : '');

  const tsSec = Number(val.created_time);
  const createdTimeIso =
    Number.isFinite(tsSec) && tsSec > 0 ? new Date(tsSec * 1000).toISOString() : new Date().toISOString();

  return {
    commentId,
    postId,
    parentId: val.parent_id ? String(val.parent_id).trim() : null,
    fromId,
    fromName,
    isFromPage: Boolean(fromId && fromId === pageId),
    verb,
    message,
    photoUrl,
    createdTimeIso,
  };
}

export interface MetaCommentScopeSummary {
  hasReadUserContent: boolean;
  hasManageEngagement: boolean;
  hasReadEngagement: boolean;
  hasMessaging: boolean;
  missingScopes: string[];
  readyForDirectComments: boolean;
}

export function summarizeMetaCommentScopes(scopes: string[] | null | undefined): MetaCommentScopeSummary {
  const set = new Set((scopes ?? []).map((s) => s.trim()).filter(Boolean));
  const hasReadUserContent = set.has('pages_read_user_content');
  const hasManageEngagement = set.has('pages_manage_engagement');
  const hasReadEngagement = set.has('pages_read_engagement');
  const hasMessaging = set.has('pages_messaging');

  const missingScopes: string[] = [];
  if (!hasReadUserContent) missingScopes.push('pages_read_user_content');
  if (!hasManageEngagement) missingScopes.push('pages_manage_engagement');
  if (!hasReadEngagement) missingScopes.push('pages_read_engagement');
  if (!hasMessaging) missingScopes.push('pages_messaging');

  return {
    hasReadUserContent,
    hasManageEngagement,
    hasReadEngagement,
    hasMessaging,
    missingScopes,
    readyForDirectComments: hasReadUserContent && hasManageEngagement && hasReadEngagement,
  };
}
