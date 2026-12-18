'use client';

import React, { useState } from 'react';
import {
  Check,
  Copy,
  Edit3,
  XCircle,
  AlertTriangle,
  ShoppingCart,
  MessageSquareText,
  Sparkles,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/hooks/use-toast';
import type { ChatbotCheckerStats7d, ChatbotReply, ChatbotTopicAccuracy, ChatbotVerdict } from '@/types';
import { CheckerVerdictBadge } from './CheckerVerdictBadge';

interface Props {
  replies: ChatbotReply[];
  accuracyByTopic: ChatbotTopicAccuracy[];
  checkerStats7d?: ChatbotCheckerStats7d;
  busyId: string | null;
  onCopy: (reply: ChatbotReply) => Promise<void>;
  onCreateOrder: (replyId: string) => Promise<void>;
  onReview: (input: {
    replyId: string;
    verdict: ChatbotVerdict;
    editedReply?: string | null;
    reviewNote?: string | null;
    saveAsFaq?: boolean;
    saveAsExample?: boolean;
  }) => Promise<void>;
}

const TRANSFER_LABELS: Record<string, string> = {
  ready_to_buy: 'Meta: Ready to Buy',
  teach_ai: 'Meta: Teach AI',
  payment_completed: 'Meta: Payment Completed',
  community_standards: 'Meta: Community Standards',
  general: 'Meta: Transferred',
};

export function ChatbotShadowQueuePanel({
  replies,
  accuracyByTopic,
  checkerStats7d,
  busyId,
  onCopy,
  onCreateOrder,
  onReview,
}: Props) {
  const { toast } = useToast();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [saveFaq, setSaveFaq] = useState(false);
  const [saveExample, setSaveExample] = useState(true);
  const [filter, setFilter] = useState<'unreviewed' | 'all' | 'shadow_paired'>('unreviewed');

  const filtered = replies.filter((r) => {
    if (r.status === 'dismissed') return false;
    if (filter === 'unreviewed') return !r.verdict;
    if (filter === 'shadow_paired') return Boolean(r.actualStaffReply);
    return true;
  });

  const startEdit = (r: ChatbotReply) => {
    setEditingId(r.id);
    setEditDraft(r.editedReply || r.draftReply);
    setSaveFaq(false);
    setSaveExample(true);
  };

  const submitEdit = async (r: ChatbotReply) => {
    try {
      await onReview({
        replyId: r.id,
        verdict: 'edited',
        editedReply: editDraft,
        saveAsFaq: saveFaq,
        saveAsExample: saveExample,
      });
      setEditingId(null);
      toast({ title: 'Correction saved for training' });
    } catch (err) {
      toast({ variant: 'destructive', title: 'Error', description: err instanceof Error ? err.message : String(err) });
    }
  };

  return (
    <div className="space-y-4">
      {/* Per-Topic Accuracy Cards */}
      <div className="grid gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        {accuracyByTopic.map((t) => (
          <Card key={t.topic} className="p-3 space-y-1">
            <div className="text-[11px] font-semibold truncate" title={t.label}>{t.label}</div>
            <div className="text-lg font-bold">
              {t.accuracyPct !== null ? `${t.accuracyPct}%` : '—'}
            </div>
            <div className="flex items-center justify-between text-[10px] text-muted-foreground">
              <span>{t.totalReviewed} graded</span>
              <Badge variant="outline" className="text-[9px] px-1.5 py-0">
                {t.mode === 'auto_send' ? 'Auto' : 'Draft'}
              </Badge>
            </div>
          </Card>
        ))}
      </div>

      {/* 7-Day Answer Checker Summary */}
      {checkerStats7d && (
        <div className="rounded-xl border border-border/70 bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground">
          <b>Answer Checker (7d):</b> {checkerStats7d.checkedCount} checked · {checkerStats7d.heldCount} held ·{' '}
          {checkerStats7d.fixCount} fix · {checkerStats7d.aiCallsCount} AI calls ·{' '}
          {checkerStats7d.tokensIn.toLocaleString('en-PH')} in / {checkerStats7d.tokensOut.toLocaleString('en-PH')} out
          tokens · est. ₱{checkerStats7d.estimatedCostPhp.toFixed(2)}
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex items-center gap-2">
        {[
          { k: 'unreviewed' as const, label: `Needs Review (${replies.filter((r) => !r.verdict && r.status !== 'dismissed').length})` },
          { k: 'shadow_paired' as const, label: `Bot vs Staff Paired (${replies.filter((r) => Boolean(r.actualStaffReply)).length})` },
          { k: 'all' as const, label: `All (${replies.filter((r) => r.status !== 'dismissed').length})` },
        ].map((f) => (
          <button
            key={f.k}
            type="button"
            onClick={() => setFilter(f.k)}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
              filter === f.k ? 'bg-primary text-primary-foreground' : 'bg-muted/60 hover:bg-muted text-muted-foreground'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <Card className="p-10 text-center text-xs text-muted-foreground">
          <Sparkles className="w-8 h-8 mx-auto mb-2 opacity-40" />
          No drafts in this view yet. Click <b>Scan Transferred Chats</b> above to generate Wais na Nanay drafts from Meta-transferred threads.
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {filtered.map((r) => {
            const busy = busyId === r.id;
            const isEditing = editingId === r.id;
            return (
              <Card key={r.id} className="p-4 space-y-3 flex flex-col justify-between">
                <div className="space-y-2.5">
                  {/* Top Metadata */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-sm">{r.customerName || `PSID-${r.psid.slice(-4)}`}</div>
                      <div className="text-[10px] text-muted-foreground">
                        {new Date(r.createdAt).toLocaleString('en-PH', { timeZone: 'Asia/Manila' })} PHT{' '}
                        {r.assignedAgentName ? `• Assigned: ${r.assignedAgentName}` : ''}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {r.metaTransferReason && (
                        <Badge variant="outline" className="text-[10px]">
                          {TRANSFER_LABELS[r.metaTransferReason] || r.metaTransferReason}
                        </Badge>
                      )}
                      <Badge variant="secondary" className="text-[10px]">{r.topic}</Badge>
                      <Badge variant="outline" className="text-[10px]">{Math.round(r.confidence * 100)}%</Badge>
                      {r.shouldEscalate && (
                        <Badge variant="destructive" className="text-[10px] gap-1">
                          <AlertTriangle className="w-3 h-3" /> Escalate
                        </Badge>
                      )}
                      {r.handoffMeta?.escalationKind === 'soft' && (
                        <Badge variant="outline" className="text-[10px] border-amber-500/40 text-amber-700 dark:text-amber-300">
                          Soft handoff
                        </Badge>
                      )}
                      {r.handoffMeta?.escalationKind === 'hard' && (
                        <Badge variant="destructive" className="text-[10px]">
                          Hard handoff
                        </Badge>
                      )}
                      {r.handoffMeta?.silentNudge && (
                        <Badge variant="outline" className="text-[10px] text-muted-foreground">
                          Silent nudge
                        </Badge>
                      )}
                      {r.handoffSentAt && (
                        <Badge variant="outline" className="text-[10px] bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/25">
                          Handoff sent
                        </Badge>
                      )}
                      <CheckerVerdictBadge
                        verdict={r.checkerVerdict}
                        problems={r.checkerProblems}
                        source={r.checkerSource}
                        blocked={r.checkerBlocked}
                      />
                    </div>
                  </div>

                  {/* Customer Message */}
                  <div className="p-2.5 rounded-xl bg-muted/50 border border-border/60 text-xs">
                    <div className="text-[10px] font-bold uppercase text-muted-foreground mb-0.5">Customer Inquiry</div>
                    <div className="whitespace-pre-wrap">{r.customerMessageExcerpt}</div>
                    {r.attachmentUrl && (
                      <a href={r.attachmentUrl} target="_blank" rel="noreferrer" className="text-[10px] text-blue-600 underline mt-1 inline-block">
                        View attached photo
                      </a>
                    )}
                  </div>

                  {/* Bot Draft Reply */}
                  <div className="p-2.5 rounded-xl bg-blue-500/5 border border-blue-500/20 text-xs space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold uppercase text-blue-700 dark:text-blue-300">
                        Wais na Nanay Draft Reply
                      </span>
                      <button
                        type="button"
                        onClick={() => void onCopy(r)}
                        className="text-[11px] font-semibold text-blue-600 hover:underline flex items-center gap-1"
                      >
                        <Copy className="w-3 h-3" /> Copy for Business Suite
                      </button>
                    </div>
                    {isEditing ? (
                      <div className="space-y-2">
                        <textarea
                          value={editDraft}
                          onChange={(e) => setEditDraft(e.target.value)}
                          rows={4}
                          className="w-full text-xs p-2 rounded-lg border border-input bg-background"
                        />
                        <div className="flex flex-wrap gap-3 text-[11px]">
                          <label className="flex items-center gap-1.5">
                            <input type="checkbox" checked={saveExample} onChange={(e) => setSaveExample(e.target.checked)} />
                            Save as Persona Example
                          </label>
                          <label className="flex items-center gap-1.5">
                            <input type="checkbox" checked={saveFaq} onChange={(e) => setSaveFaq(e.target.checked)} />
                            Also save to Verified FAQs
                          </label>
                        </div>
                        <div className="flex gap-2">
                          <Button size="sm" onClick={() => void submitEdit(r)} disabled={busy}>Save Correction</Button>
                          <Button size="sm" variant="ghost" onClick={() => setEditingId(null)}>Cancel</Button>
                        </div>
                      </div>
                    ) : (
                      <div className="whitespace-pre-wrap">{r.editedReply || r.draftReply}</div>
                    )}
                  </div>

                  {/* Shadow Mode Actual Staff Reply */}
                  {r.actualStaffReply && (
                    <div className="p-2.5 rounded-xl bg-emerald-500/5 border border-emerald-500/20 text-xs">
                      <div className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-300 flex items-center gap-1 mb-0.5">
                        <MessageSquareText className="w-3 h-3" /> Actual Staff Reply (Business Suite)
                      </div>
                      <div className="whitespace-pre-wrap">{r.actualStaffReply}</div>
                    </div>
                  )}

                  {/* Life Notes Captured */}
                  {r.buyerNeedsSnapshot?.lifeNotes && r.buyerNeedsSnapshot.lifeNotes.length > 0 && (
                    <div className="p-2 rounded-xl bg-amber-500/5 border border-amber-500/20 text-[11px] flex flex-wrap items-center gap-1.5">
                      <span className="font-bold uppercase text-[10px] text-amber-700 dark:text-amber-300">
                        Life Notes:
                      </span>
                      {r.buyerNeedsSnapshot.lifeNotes.map((n, idx) => (
                        <Badge key={idx} variant="outline" className="text-[10px] bg-background">
                          {n.kind ? `${n.kind}: ` : ''}{n.clue}
                        </Badge>
                      ))}
                    </div>
                  )}

                  {/* Order Intake Draft */}
                  {r.orderDraft && r.orderDraft.items.length > 0 && (
                    <div className="p-2.5 rounded-xl bg-amber-500/5 border border-amber-500/20 text-xs flex items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-[11px]">
                          Order Intake ({r.orderDraft.paymentMethod || 'Payment?'}) • {r.orderDraft.items.map((i) => `${i.quantity}x ${i.productName}`).join(', ')}
                        </div>
                        <div className="text-[10px] text-muted-foreground">
                          {r.orderDraft.receiverName || 'No name'} • {r.orderDraft.deliveryAddress || 'No address'}
                        </div>
                      </div>
                      {r.createdOrderId ? (
                        <Badge variant="secondary">Order Created</Badge>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy || !r.orderDraft.isComplete}
                          onClick={() => void onCreateOrder(r.id)}
                        >
                          <ShoppingCart className="w-3.5 h-3.5 mr-1" /> Create Order
                        </Button>
                      )}
                    </div>
                  )}
                </div>

                {/* Grading Actions */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border">
                  <div className="text-[10px] text-muted-foreground">
                    {r.verdict ? `Graded: ${r.verdict.toUpperCase()} by ${r.reviewedByName || 'Staff'}` : 'Grade this draft:'}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant={r.verdict === 'good' ? 'default' : 'outline'}
                      disabled={busy}
                      onClick={() => void onReview({ replyId: r.id, verdict: 'good' })}
                    >
                      <Check className="w-3.5 h-3.5 mr-1" /> Good
                    </Button>
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => startEdit(r)}>
                      <Edit3 className="w-3.5 h-3.5 mr-1" /> Fix & Train
                    </Button>
                    <Button
                      size="sm"
                      variant={r.verdict === 'wrong' ? 'destructive' : 'outline'}
                      disabled={busy}
                      onClick={() => void onReview({ replyId: r.id, verdict: 'wrong' })}
                    >
                      <XCircle className="w-3.5 h-3.5 mr-1" /> Wrong
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
