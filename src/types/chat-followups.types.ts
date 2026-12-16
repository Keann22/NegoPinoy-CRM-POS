/** Follow-ups inside Facebook's 24-hour window (Option A 3-stage cadence, no product links yet). */

export type ChatFollowupStage = 1 | 2 | 3;
export type ChatFollowupReason = 'deciding' | 'budget' | 'thinking' | 'ready' | 'asked';
export type ChatFollowupStatus = 'open' | 'sending' | 'sent' | 'not_needed' | 'ordered' | 'replied' | 'expired' | 'skipped';
export type ChatFollowupAnswer = 'sent' | 'not_needed' | 'ordered';
export type ChatFollowupSentVia = 'pancake_manual' | 'pancake_auto' | 'manual_copy';
export type FollowupRecommendationAngle = 'budget_alternative' | 'complementary_pairing' | 'size_fit' | 'suki_pick';

export interface ChatFollowup {
  id: string;
  customerPsid: string;
  customerName: string | null;
  stage: ChatFollowupStage;
  customerLastAt: string;
  windowClosesAt: string;
  dueAt: string;
  metaAgentName: string | null;
  /** True when it's this person's chat (CRM owner or Meta assigned); false = any sales agent. */
  assignedToMe: boolean;
  reason: ChatFollowupReason;
  customerSaid: string;
  draft: string;
  recommendedProductId: string | null;
  recommendedProductName: string | null;
  recommendedProductPrice: number | null;
  recommendedImageUrl: string | null;
  recommendationAngle: FollowupRecommendationAngle | null;
  sentVia: ChatFollowupSentVia | null;
  sentAt: string | null;
  photoSent: boolean;
  deliveryError: string | null;
}

export interface FollowupStageMetrics {
  stage: ChatFollowupStage;
  label: string;
  sent: number;
  replied: number;
  replyRatePct: number;
  orders7d: number;
  revenue7d: number;
  conv7dPct: number;
}

export interface FollowupPerformanceSummary {
  days: number;
  totalSent: number;
  totalReplied: number;
  totalOrders7d: number;
  totalRevenue7d: number;
  stages: FollowupStageMetrics[];
}
