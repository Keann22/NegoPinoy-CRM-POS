/** Follow-ups inside Facebook's 24-hour window (owner, 2026-12-01). */

export type ChatFollowupStage = 1 | 2;
export type ChatFollowupReason = 'deciding' | 'budget' | 'thinking' | 'ready' | 'asked';
export type ChatFollowupStatus = 'open' | 'sent' | 'not_needed' | 'ordered' | 'replied' | 'expired';
export type ChatFollowupAnswer = 'sent' | 'not_needed' | 'ordered';

export interface ChatFollowup {
  id: string;
  customerPsid: string;
  customerName: string | null;
  stage: ChatFollowupStage;
  customerLastAt: string;
  windowClosesAt: string;
  dueAt: string;
  metaAgentName: string | null;
  /** True when it's this person's chat (Meta assigned it to them); false = any sales agent. */
  assignedToMe: boolean;
  reason: ChatFollowupReason;
  customerSaid: string;
  draft: string;
}
