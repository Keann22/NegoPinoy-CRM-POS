/**
 * messenger-ai.types.ts
 * Centralized types for the Messenger AI Sales Copilot (native Next.js + Supabase + Gemini).
 */
import type { PendingHandoffItem } from './chatbot.types';

export type MessengerAiActionType =
  | 'order_create'
  | 'order_edit_items'
  | 'order_hold_or_reschedule'
  | 'order_cancel'
  | 'payment_proof'
  | 'payment_promise'
  | 'bus_shipping_request'
  | 'damage_or_complaint'
  | 'waiting_prompt_reply'
  | 'delivery_or_order_note'
  | 'chatbot_escalation';

export type MessengerAiExecutionMode = 'stage_confirm' | 'auto_apply';

export type MessengerAiActionStatus =
  | 'pending_confirm'
  | 'auto_applied_pending_check'
  | 'confirmed'
  | 'edited_and_applied'
  | 'rejected'
  | 'undone'
  | 'auto_superseded';

export type MessengerAiVerdict = 'correct' | 'edited' | 'rejected';

export type MessengerAiErrorCategory =
  | 'inquiry_only'
  | 'wrong_variant'
  | 'wrong_order'
  | 'wrong_amount'
  | 'already_done'
  | 'other';

export interface CopilotOpenOrderItem {
  productId: string;
  productName: string;
  quantity: number;
  unitPrice: number;
}

export interface CopilotOpenOrderOption {
  id: string;
  shortId: string;
  status: string;
  orderDate: string;
  paymentMethod: string;
  totalAmount: number;
  balanceDue: number;
  isPrinted: boolean;
  itemsSummary: string;
  items: CopilotOpenOrderItem[];
  /** Set on orders found by search (they may belong to another customer record). */
  customerName?: string;
}

export interface OrderEditItemChange {
  op: 'add' | 'remove' | 'set_qty' | 'swap';
  productId?: string | null;
  productName: string;
  replaceProductId?: string | null;
  replaceProductName?: string | null;
  quantity: number;
  unitPrice?: number;
  phraseUsed?: string | null;
}

export interface OrderEditItemsPayload {
  kind: 'order_edit_items';
  orderId: string | null;
  createNewOrder: boolean;
  newOrderPaymentType?: 'COD' | 'Lay-away' | 'Full Payment' | 'Installment';
  items: OrderEditItemChange[];
  note?: string | null;
}

export interface ShipHoldPayload {
  kind: 'order_hold_or_reschedule';
  orderId: string | null;
  holdKind: 'with_orders' | 'payment' | 'adding' | 'date' | 'other';
  shipVia: 'courier' | 'bus';
  checkOn: string;
  withOrderIds: string[];
  note: string;
}

export interface OrderCancelPayload {
  kind: 'order_cancel';
  orderId: string | null;
  reason: string;
}

export interface PaymentSplitShare {
  orderId: string;
  amount: number;
}

export interface PaymentProofPayload {
  kind: 'payment_proof';
  orderId: string | null;
  totalAmount: number;
  paymentMethod: 'GCash' | 'Bank Transfer' | 'Cash' | 'Other';
  referenceNumber: string | null;
  receiverVerified?: boolean | null;
  receiverNote?: string | null;
  /** Text the AI read on the screenshot (phones, ref); only set when there was a photo. Used for the GCash receiver check. */
  receiptText?: string | null;
  shares: PaymentSplitShare[];
  note?: string | null;
}

export interface PaymentPromisePayload {
  kind: 'payment_promise';
  orderId: string | null;
  promisedDate: string;
  promisedAmount?: number | null;
  note: string;
}

export interface CopilotWaitingPrompt {
  promptType: 'rts' | 'supplier_stock' | 'ship_hold';
  promptId: string;
  orderId: string;
  shortOrderId: string;
  summary: string;
  allowedChoices: string[];
}

export interface BusShippingRequestPayload {
  kind: 'bus_shipping_request';
  orderId: string | null;
  orderIds: string[];
  busCompany: string;
  destination: string;
  note?: string | null;
}

export type DamageComplaintSource = 'damage_report' | 'shipped_back';
export type DamageComplaintReason =
  | 'Damaged in transit'
  | 'Defective / not working'
  | 'Wrong item'
  | 'Missing item or part'
  | 'Other';

export interface DamageOrComplaintPayload {
  kind: 'damage_or_complaint';
  orderId: string | null;
  source: DamageComplaintSource;
  reason: DamageComplaintReason;
  items: Array<{ productName: string; quantity: number }>;
  notes: string;
  attachPhoto: boolean;
}

export interface WaitingPromptReplyPayload {
  kind: 'waiting_prompt_reply';
  orderId: string | null;
  promptType: 'rts' | 'supplier_stock' | 'ship_hold';
  promptId: string | null;
  choice: string;
  checkOn?: string | null;
  shippingPayer?: 'us' | 'customer' | null;
  note?: string | null;
}

export interface DeliveryOrOrderNotePayload {
  kind: 'delivery_or_order_note';
  orderId: string | null;
  deliveryNote: string;
  receiverName?: string | null;
  receiverPhone?: string | null;
}

export interface ChatbotEscalationPayload {
  kind: 'chatbot_escalation';
  orderId: string | null;
  chatbotReplyId: string | null;
  topic: string;
  escalationReason: string;
  holdingReplySent: boolean;
  suggestedReply: string | null;
}

export type CopilotActionPayload =
  | OrderEditItemsPayload
  | ShipHoldPayload
  | OrderCancelPayload
  | PaymentProofPayload
  | PaymentPromisePayload
  | BusShippingRequestPayload
  | DamageOrComplaintPayload
  | WaitingPromptReplyPayload
  | DeliveryOrOrderNotePayload
  | ChatbotEscalationPayload;

export interface MessengerAiRule {
  actionType: MessengerAiActionType;
  label: string;
  phase: number;
  mode: MessengerAiExecutionMode;
  enabled: boolean;
  /** Show to Sales: card is on the AI Checks list / Tasks page. */
  showInSalesTasks: boolean;
  /** Urgent Pop-up: urgent cards interrupt Sales (needs showInSalesTasks). */
  showSalesPopup: boolean;
  /** Sales only see cards made on/after this time ("Start fresh from now"). */
  salesVisibleSince: string | null;
  minConfidence: number;
  /** Card Guard: a card the checker calls "not an action" is closed at once (default off: shadow). */
  guardAutoClose?: boolean;
  updatedAt: string;
  updatedByName: string | null;
}

export interface CopilotFoldedHandoff {
  cardId: string;
  reason: string | null;
  agentRepliedAt: string | null;
  pendingItems: PendingHandoffItem[];
  chatbotReplyId?: string | null;
  suggestedReply?: string | null;
  /** Another open payment / cancel / damage card (or hard escalation) in this chat blocks "Bot can continue". */
  botContinueBlocked?: boolean;
}

export interface MessengerAiAction {
  id: string;
  psid: string;
  customerId: string | null;
  customerName: string | null;
  orderId: string | null;
  sourceLogIds: string[];
  chatExcerpt: string;
  attachmentUrl: string | null;
  actionType: MessengerAiActionType;
  executionMode: MessengerAiExecutionMode;
  confidence: number;
  ambiguousOrder: boolean;
  aiReasoning: string;
  summaryTaglish: string;
  draftReply: string | null;
  beforeSnapshot: Record<string, unknown>;
  proposedPayload: CopilotActionPayload;
  finalPayload: CopilotActionPayload | null;
  openOrdersSnapshot: CopilotOpenOrderOption[];
  status: MessengerAiActionStatus;
  assigneeIds: string[];
  assigneeName: string | null;
  verdict: MessengerAiVerdict | null;
  errorCategory: MessengerAiErrorCategory | null;
  diffFields: string[] | null;
  staffNote: string | null;
  appliedSummary: string | null;
  reviewedById?: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  createdAt: string;
  /** Sales agents (account ids) who tapped "No, not mine" on this unassigned card. */
  notMineIds?: string[];
  /** No sales agent owns this customer yet: Sales see "Is this your customer?". */
  needsOwner?: boolean;
  /** Handoff card: when the agent replied in the chat (the card then asks "Bot can continue?"). */
  agentRepliedAt?: string | null;
  /** Card Guard checker (layer 2): 'ok' | 'check' | 'not_an_action'; null = not checked. */
  guardVerdict?: CopilotGuardVerdict | null;
  /** What the checker thinks is wrong ("Chat says 23cm, card has 25cm"). */
  guardNotes?: string[];
  /** Last time the Card Guard (layer 1) re-checked this pending card. */
  guardCheckedAt?: string | null;
  /** Server-computed: true when the card's type has Urgent Pop-up ON and meets urgency rules. */
  urgentPopup?: boolean;
  /** Queue-only: open chatbot handoff folded onto this customer's most urgent Copilot card. */
  foldedHandoff?: CopilotFoldedHandoff | null;
  /** Queue-only: active (unanswered, < 12h) pending questions for standalone handoff cards. */
  pendingHandoffItems?: PendingHandoffItem[];
}

export type CopilotGuardVerdict = 'ok' | 'check' | 'not_an_action';

export interface MessengerAiLesson {
  id: string;
  actionId: string | null;
  actionType: MessengerAiActionType;
  verdict: 'edited' | 'rejected';
  errorCategory: string | null;
  chatExcerpt: string;
  whatAiDid: Record<string, unknown>;
  whatWasRight: Record<string, unknown>;
  lessonText: string;
  active: boolean;
  createdByName: string | null;
  createdAt: string;
}

export interface MessengerProductAlias {
  id: string;
  phraseNormalized: string;
  productId: string;
  productName: string;
  source: 'staff_correction' | 'confirmed_ai' | 'manual';
  hitCount: number;
  updatedAt: string;
}

export interface MessengerAiAccuracyRow {
  actionType: MessengerAiActionType;
  label: string;
  totalReviewed: number;
  correctCount: number;
  editedCount: number;
  rejectedCount: number;
  accuracyRate: number;
  graduationReady: boolean;
}

export interface MessengerAiDashboardData {
  autoScanEnabled: boolean;
  lastAutoScanAt: string | null;
  rules: MessengerAiRule[];
  accuracyByAction: MessengerAiAccuracyRow[];
  topErrorCategories: Array<{ category: string; count: number }>;
  pendingActions: MessengerAiAction[];
  recentReviewed: MessengerAiAction[];
  recentHandled: MessengerAiAction[];
  /** All cards self-checked by their assigned sales agent in the last 7 days (matches agentStats.checkedLast7dCount). */
  agentCheckedLast7d?: MessengerAiAction[];
  lessons: MessengerAiLesson[];
  aliases: MessengerProductAlias[];
  agentStats: MessengerAiAgentStat[];
}

/** Who a card is shown to: Sales get check-only cards, owners get Apply/Edit + Draft Reply. */
export type CopilotCardAudience = 'sales' | 'owner';

export interface MessengerAiAgentStat {
  assigneeName: string;
  pendingCount: number;
  urgentCount: number;
  checkedLast7dCount: number;
  oldestPendingAt?: string | null;
}

export interface VariantSearchResult {
  id: string;
  name: string;
  sellingPrice: number;
  shelfStock: number;
  visualSimilarity?: number;
  fromChatbotDraft?: boolean;
}

export {
  ACTION_TYPE_META,
  ERROR_CATEGORY_META,
  REJECT_DIALOG_CATEGORIES,
  copilotMistakeLabel,
  HANDLED_REASONS,
  type HandledReason,
} from './messenger-ai-meta';
