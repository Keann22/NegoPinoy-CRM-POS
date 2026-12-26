import type { CustomerLifeClue } from './customer-profile.types';

export type ChatbotTopic =
  | 'buying_consultation'
  | 'product_inquiry'
  | 'faq_policy'
  | 'order_status'
  | 'order_intake'
  | 'general_greeting';

export type EscalationKind = 'hard' | 'soft';

export interface PendingHandoffItem {
  question: string;
  reason: string;
  passedAt: string;
}

export interface PendingHandoff {
  items: PendingHandoffItem[];
  cardId: string | null;
  holdingSentAt: string | null;
  reassuredAt: string | null;
}

export type ChatbotMode = 'draft_only' | 'auto_send';
export type ProbingStyle = 'smart_hybrid' | 'probe_first' | 'direct_recommend';

export type MetaThreadOwnerState =
  | 'meta_ai'
  | 'transferred_to_us'
  | 'human_taken_over'
  | 'idle';

export type MetaTransferReason =
  | 'ready_to_buy'
  | 'teach_ai'
  | 'payment_completed'
  | 'community_standards'
  | 'general';

export type ChatbotReplyStatus =
  | 'draft'
  | 'copied'
  | 'sent_manual'
  | 'auto_sent'
  | 'escalated'
  | 'dismissed';

export type ChatbotVerdict = 'good' | 'edited' | 'wrong';

export type AnswerCheckerMode = 'off' | 'shadow' | 'enforce';
export type AnswerCheckerVerdict = 'ok' | 'fix' | 'hold';
export type AnswerCheckerSource = 'rules_only' | 'rules+ai' | 'ai_error' | 'skipped';
export type AnswerProblemSeverity = 'hold' | 'warn';
export type AnswerProblemLayer = 'rules' | 'ai';

export interface AnswerProblem {
  code: string;
  detail: string;
  severity: AnswerProblemSeverity;
  layer: AnswerProblemLayer;
}

export interface ChatbotAnswerCheckResult {
  verdict: AnswerCheckerVerdict | null;
  problems: AnswerProblem[];
  source: AnswerCheckerSource;
  tokensIn: number | null;
  tokensOut: number | null;
}

export interface ChatbotCheckerStats7d {
  checkedCount: number;
  heldCount: number;
  fixCount: number;
  okCount: number;
  aiCallsCount: number;
  todayAiCallsCount?: number;
  tokensIn: number;
  tokensOut: number;
  estimatedCostPhp: number;
}

export type CopilotHandoffIntent =
  | 'new_order'
  | 'edit_order'
  | 'payment_proof'
  | 'order_hold'
  | 'order_cancel'
  | 'bus_shipping'
  | 'damage_complaint'
  | 'delivery_note'
  | 'none';

export interface CopilotHandoffInstruction {
  needed: boolean;
  intent: CopilotHandoffIntent;
  instruction: string | null;
  orderId: string | null;
}

export type ProductAvailabilityStatus =
  | 'available_on_hand'
  | 'available_preorder'
  | 'waiting_restock'
  | 'only_other_variant'
  | 'price_updated'
  | 'unavailable_discontinued';

export interface ProbingPlaybook {
  category: string;
  keywords: string[];
  questionsToAsk: string[];
  matchingTips: string;
}

export interface PersonaExampleDialogue {
  label: string;
  customer: string;
  idealReply: string;
}

export interface StaffNonWorkingDay {
  date: string; // YYYY-MM-DD (PHT)
  label: string;
  openFrom?: string; // Optional HH:MM (24h PHT) for half-day / custom hours
  openUntil?: string; // Optional HH:MM (24h PHT) for half-day / custom hours
}

export interface ChatbotSettings {
  id: number;
  autoSendEnabled: boolean;
  shadowScanEnabled: boolean;
  onlyAfterMetaTransfer: boolean;
  quietWindowSeconds: number;
  humanPauseHours: number;
  maxDailyAiCalls: number;
  lastAutoScanAt: string | null;
  lastFollowupScanAt?: string | null;
  preorderLeadTimeNote: string;
  storePolicyPrompt: string;
  personaName: string;
  defaultHonorific: string;
  personaVoicePrompt: string;
  probingStyle: ProbingStyle;
  maxQuestionsPerTurn: number;
  probingPlaybooks: ProbingPlaybook[];
  exampleDialogues: PersonaExampleDialogue[];
  escalationHandoffSendEnabled: boolean;
  escalationHandoffMessage: string;
  escalationTelegramEnabled: boolean;
  escalateDraftOnlyTopics: boolean;
  commentAiEnabled: boolean;
  commentAutoReplyPublic: boolean;
  commentAutoSendPm: boolean;
  commentMinConfidence: number;
  followupAutoSendEnabled: boolean;
  followupStage3Enabled: boolean;
  followupIncludeProductPhoto: boolean;
  shopLinksEnabled: boolean;
  shopAutoCreateSukiCod: boolean;
  shopBaseUrl: string | null;
  answerCheckerMode: AnswerCheckerMode;
  answerCheckerDailyCap: number;
  staffOffSundays?: boolean;
  staffNonWorkingDays?: StaffNonWorkingDay[];
  offDayEscalationMessage?: string;
  updatedAt: string;
  updatedByName: string | null;
}

export interface ChatbotTopicRule {
  topic: ChatbotTopic;
  label: string;
  description: string;
  enabled: boolean;
  mode: ChatbotMode;
  minConfidence: number;
  updatedAt: string;
  updatedByName: string | null;
}

export interface BuyerNeedsMemory {
  useCase?: string | null;
  householdSize?: string | null;
  stoveType?: string | null;
  budgetRange?: string | null;
  paymentPreference?: string | null;
  recipientType?: string | null;
  notes?: string | null;
  lifeNotes?: CustomerLifeClue[];
}

export interface OrderIntakeItem {
  productId: string | null;
  productName: string;
  quantity: number;
  unitPrice: number;
}

export interface OrderIntakeDraft {
  items: OrderIntakeItem[];
  paymentMethod: 'COD' | 'Lay-away' | 'Full Payment' | 'Installment' | null;
  receiverName: string | null;
  receiverPhone: string | null;
  deliveryAddress: string | null;
  missingFields: string[];
  isComplete: boolean;
  note: string | null;
}

export interface MatchedProductContext {
  productId: string;
  parentId: string | null;
  name: string;
  variantName: string | null;
  category: string | null;
  sellingPrice: number;
  effectivePrice: number;
  isOnSale: boolean;
  installmentPrice: number | null;
  shelfStock: number;
  availabilityStatus: ProductAvailabilityStatus;
  supplierFlagStatus: string | null;
  supplierFlagNote: string | null;
  altProductNames: string[];
  newPrice: number | null;
  checkAgainOn: string | null;
  descriptionSnippet: string | null;
  matchSource: 'text' | 'alias' | 'image';
  similarity?: number;
  imageUrl?: string | null;
}

export interface RecommendedPick {
  tier: 'best_fit' | 'wais_budget' | 'upgrade';
  productId: string | null;
  productName: string;
  price: number;
  reasonTaglish: string;
}

export interface MatchedFaqItem {
  id: string;
  question: string;
  answer: string;
  similarity: number;
}

/** A past customer question and the reply a human sales agent sent (`chatbot_past_answers`). */
export interface PastAnswerExample {
  id: string;
  question: string;
  answer: string;
  answeredAt: string;
  /** How many times sales sent this exact answer (templates are high). */
  answerUses: number;
  similarity: number;
}

export interface ChatbotSession {
  psid: string;
  customerId: string | null;
  metaThreadState: MetaThreadOwnerState;
  lastTransferAt: string | null;
  lastTransferReason: MetaTransferReason | null;
  assignedAgentName: string | null;
  botPaused: boolean;
  pausedUntil: string | null;
  pausedReason: string | null;
  buyerNeeds: BuyerNeedsMemory;
  orderDraft: OrderIntakeDraft | null;
  pendingHandoff?: PendingHandoff | null;
  lastCustomerMsgAt: string | null;
  lastBotDraftAt: string | null;
  updatedAt: string;
}

export interface OutboundProductPhoto {
  productId: string;
  productName: string;
  imageUrl: string;
}

export interface ChatbotHandoffMeta {
  channel?: 'pancake' | 'meta' | null;
  messageId?: string | null;
  holdingReplySent?: boolean;
  copilotActionId?: string | null;
  handoverWatchRecorded?: boolean;
  telegramSent?: boolean;
  pausedUntil?: string | null;
  escalationKind?: EscalationKind | null;
  assuranceLines?: string[];
  pendingItemsCount?: number;
  silentNudge?: boolean;
  sentDraft?: boolean;
  plannedPhotos?: OutboundProductPhoto[];
  sentPhotos?: OutboundProductPhoto[];
  sentPhotoCount?: number;
  photoDeliveryError?: string | null;
  error?: string | null;
}

export interface ChatbotReply {
  id: string;
  psid: string;
  customerId: string | null;
  customerName: string | null;
  sourceLogIds: string[];
  metaTransferReason: MetaTransferReason | null;
  assignedAgentName: string | null;
  customerMessageExcerpt: string;
  attachmentUrl: string | null;
  topic: ChatbotTopic;
  confidence: number;
  shouldEscalate: boolean;
  escalationReason: string | null;
  aiReasoning: string | null;
  draftReply: string;
  matchedProducts: MatchedProductContext[];
  matchedFaqs: MatchedFaqItem[];
  recommendedPicks: RecommendedPick[];
  buyerNeedsSnapshot: BuyerNeedsMemory;
  orderDraft: OrderIntakeDraft | null;
  createdOrderId: string | null;
  status: ChatbotReplyStatus;
  actualStaffReply: string | null;
  actualStaffReplyAt: string | null;
  verdict: ChatbotVerdict | null;
  editedReply: string | null;
  reviewNote: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  deliveryError: string | null;
  fbMid: string | null;
  handoffSentAt?: string | null;
  handoffMeta?: ChatbotHandoffMeta | null;
  checkerVerdict?: AnswerCheckerVerdict | null;
  checkerProblems?: AnswerProblem[] | null;
  checkerSource?: AnswerCheckerSource | null;
  checkerBlocked?: boolean;
  checkerTokensIn?: number | null;
  checkerTokensOut?: number | null;
  createdAt: string;
}

export interface ChatbotTopicAccuracy {
  topic: ChatbotTopic;
  label: string;
  mode: ChatbotMode;
  totalReviewed: number;
  goodCount: number;
  editedCount: number;
  wrongCount: number;
  accuracyPct: number | null;
}

export interface PendingFaqItem {
  id: string;
  suggestedQuestion: string;
  suggestedAnswer: string;
  status: string;
  createdAt: string;
}

export interface GoldKnowledgeItem {
  id: string;
  question: string;
  answer: string;
  isVerified: boolean;
  hasEmbedding: boolean;
}

export interface MessengerDeliveryStatus {
  channel: 'pancake' | 'meta';
  pancakeConfigured: boolean;
  pancakePageId: string | null;
  webhookSecretConfigured: boolean;
}

export interface ChatbotDashboardData {
  settings: ChatbotSettings;
  rules: ChatbotTopicRule[];
  replies: ChatbotReply[];
  accuracyByTopic: ChatbotTopicAccuracy[];
  todayAiCallCount: number;
  deliveryStatus?: MessengerDeliveryStatus;
  checkerStats7d?: ChatbotCheckerStats7d;
}

export interface ChatbotSimulateTurn {
  role: 'customer' | 'bot';
  text: string;
  hasImage?: boolean;
}

export interface ChatbotSimulationResult {
  topic: ChatbotTopic;
  confidence: number;
  shouldEscalate: boolean;
  escalationReason: string | null;
  aiReasoning: string;
  draftReply: string;
  buyerNeeds: BuyerNeedsMemory;
  recommendedPicks: RecommendedPick[];
  orderDraft: OrderIntakeDraft | null;
  matchedProducts: MatchedProductContext[];
  matchedFaqs: MatchedFaqItem[];
  customerSummary: string | null;
  hasOverdueLayaway: boolean;
  detectedLifeNotes?: CustomerLifeClue[];
  customerQuestions?: string[];
  aboutPending?: boolean;
  escalationKind?: EscalationKind | null;
  pendingHandoff?: PendingHandoff | null;
  assuranceLines?: string[];
  silentNudge?: boolean;
  answerCheck?: ChatbotAnswerCheckResult | null;
  checkerBlocked?: boolean;
  outboundPhotos?: OutboundProductPhoto[];
}
