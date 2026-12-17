/**
 * pancake.types.ts
 * Types for Pancake (`pages.fm`) ad attribution, post metadata, and post comment replies.
 */

export interface PancakeAdClick {
  adId: string;
  postId: string | null;
  insertedAt: string;
  customTag: string | null;
}

export interface PancakePostActivity {
  postId: string;
  source: string;
  message: string | null;
  insertedAt: string;
  imageUrl: string | null;
  permalinkUrl: string | null;
}

export interface PancakeAdDetail {
  id: string;
  name: string | null;
  campaignId: string | null;
  campaignName: string | null;
  imageUrl: string | null;
}

export interface PancakePostDetail {
  id: string;
  type: string | null;
  title: string | null;
  caption: string | null;
  imageUrl: string | null;
  permalinkUrl: string | null;
  insertedAt: string | null;
  commentCount: number | null;
}

export interface PancakeConversationSummary {
  id: string;
  type: 'INBOX' | 'COMMENT' | 'LIVESTREAM' | string;
  pageId: string;
  postId: string | null;
  snippet: string | null;
  updatedAt: string | null;
  insertedAt: string | null;
  from: { id: string; name: string | null } | null;
  adIds: string[];
  ads: PancakeAdClick[];
}

export interface PancakeConversationMessageItem {
  id: string;
  conversationId: string;
  fromId: string;
  fromName: string | null;
  text: string;
  attachmentUrl: string | null;
  insertedAt: string;
  isRemoved: boolean;
  isHidden: boolean;
  canReplyPrivately: boolean;
  privateReplyConversation: string | null;
  parentId: string | null;
}

export interface PancakeConversationMessagesResult {
  ok: boolean;
  conversationId: string;
  messages: PancakeConversationMessageItem[];
  adClicks: PancakeAdClick[];
  activities: PancakePostActivity[];
  commentCount: number;
  lastCommentedAt: string | null;
  canInbox: boolean;
  post: PancakePostDetail | null;
  error?: string;
}

export type PancakeCommentIntent =
  | 'price_inquiry'
  | 'buy_intent'
  | 'general_question'
  | 'praise_or_tag'
  | 'complaint_or_complex'
  | 'non_product_banter';

export type PancakePostCommentStatus =
  | 'new'
  | 'drafted'
  | 'replied_public'
  | 'replied_pm'
  | 'replied_both'
  | 'dismissed'
  | 'escalated';

export interface PancakePostCommentRecord {
  id: string;
  source?: 'pancake' | 'meta';
  pancakeConversationId: string;
  pancakeMessageId: string;
  postId: string;
  customerPsid: string;
  customerName: string | null;
  commentText: string;
  attachmentUrl: string | null;
  commentedAt: string;
  isHidden: boolean;
  canReplyPrivately: boolean;
  postCaption: string | null;
  postImageUrl: string | null;
  postPermalinkUrl: string | null;
  adId: string | null;
  adCampaignName: string | null;
  aiIntent: PancakeCommentIntent | null;
  aiConfidence: number | null;
  aiReasoning: string | null;
  aiShouldEscalate: boolean;
  aiShouldSendPm: boolean;
  aiPublicReplyDraft: string | null;
  aiPmReplyDraft: string | null;
  aiGeneratedAt: string | null;
  publicReplyText: string | null;
  publicReplySentAt: string | null;
  publicReplyMid: string | null;
  publicReplySentBy: string | null;
  pmReplyText: string | null;
  pmReplySentAt: string | null;
  pmReplyMid: string | null;
  pmReplySentBy: string | null;
  pmChannel: 'private_reply' | 'inbox' | null;
  status: PancakePostCommentStatus;
  deliveryError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerAdReferralSummary {
  id: string;
  adId: string | null;
  postId: string | null;
  campaignName: string | null;
  adTitle: string | null;
  postCaption: string | null;
  photoUrl: string | null;
  source: string | null;
  clickedAt: string;
}

export interface CustomerPancakeContext {
  psid: string;
  fromAd: boolean;
  latestAd: CustomerAdReferralSummary | null;
  adHistory: CustomerAdReferralSummary[];
  comments: PancakePostCommentRecord[];
  activities: PancakePostActivity[];
  commentCount: number;
  lastCommentedAt: string | null;
}

export interface ChatThreadPancakeBadge {
  fromAd: boolean;
  adCampaignName: string | null;
  commentCount: number;
}
