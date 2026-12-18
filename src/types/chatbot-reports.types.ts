export type ChatbotReportCategory =
  | 'wrong_price'
  | 'wrong_product'
  | 'wrong_policy'
  | 'missed_question'
  | 'should_have_handed_off'
  | 'handed_off_too_early'
  | 'awkward_tone'
  | 'missing_spec'
  | 'meta_ai_issue'
  | 'other';

export type ChatbotReportStatus = 'open' | 'in_progress' | 'fixed' | 'dismissed';

export type ChatbotReportSource = 'header' | 'live_chat' | 'handoff_card' | 'followup' | 'simulator';

export interface ChatbotReportMessageSnap {
  senderType: string;
  text: string;
  createdAt: string;
  sentByBot?: boolean;
}

export interface ChatbotReportReplySnap {
  id: string;
  topic: string;
  confidence: number;
  draftReply: string;
  shouldEscalate: boolean;
  escalationReason: string | null;
  checkerVerdict: string | null;
  checkerProblems: Array<{ code?: string; detail?: string }> | null;
  matchedProductNames: string[];
  createdAt: string;
}

export interface ChatbotIssueReport {
  id: string;
  createdAt: string;
  updatedAt: string;
  status: ChatbotReportStatus;
  category: ChatbotReportCategory;
  note: string | null;
  psid: string | null;
  customerId: string | null;
  customerName: string | null;
  chatbotReplyId: string | null;
  source: ChatbotReportSource;
  reporterId: string | null;
  reporterName: string;
  chatSnapshot: ChatbotReportMessageSnap[];
  botReplySnapshot: ChatbotReportReplySnap | null;
  screenshotPath: string | null;
  screenshotSignedUrl: string | null;
  resolutionNote: string | null;
  resolvedByName: string | null;
  resolvedAt: string | null;
}

export interface RecentBotChatCandidate {
  psid: string;
  customerId: string | null;
  customerName: string;
  lastBotReplyId: string | null;
  lastBotReplyPreview: string;
  lastActivityAt: string;
  topic: string | null;
  source: 'chatbot' | 'messenger';
  /** What the customer saw from our bot: 'sent' (auto/manual), 'handoff' (holding reply + card), 'draft' (shadow, never sent). */
  botStatus: 'sent' | 'handoff' | 'draft' | null;
  /** The customer is assigned to the person reporting (listed first). */
  mine: boolean;
}

/** A reporter's own recent report, shown in the Report Bot dialog so they never have to ask "did you see it?". */
export interface MyChatbotReport {
  id: string;
  createdAt: string;
  status: ChatbotReportStatus;
  category: ChatbotReportCategory;
  customerName: string | null;
  note: string | null;
  resolutionNote: string | null;
  resolvedByName: string | null;
  resolvedAt: string | null;
}

export interface ChatbotReportsSummary {
  openCount: number;
  fixed7dCount: number;
  topCategories: Array<{ category: ChatbotReportCategory; count: number }>;
}
