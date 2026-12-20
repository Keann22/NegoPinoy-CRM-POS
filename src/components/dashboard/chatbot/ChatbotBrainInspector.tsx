'use client';

import React from 'react';
import { ShoppingBag, HeartHandshake, Clock } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { CheckerVerdictBadge } from './CheckerVerdictBadge';
import type { BuyerNeedsMemory, ChatbotSimulationResult, OrderIntakeDraft, PendingHandoff } from '@/types';

interface Props {
  latestResult: ChatbotSimulationResult | null;
  sessionNeeds: BuyerNeedsMemory;
  sessionOrderDraft: OrderIntakeDraft | null;
  sessionPendingHandoff?: PendingHandoff | null;
}

/** Right side of the Live Simulator: what the bot knew and decided on the last turn. */
export function ChatbotBrainInspector({ latestResult, sessionNeeds, sessionOrderDraft, sessionPendingHandoff }: Props) {
  return (
    <Card className="p-4 space-y-4 max-h-[700px] overflow-y-auto">
      <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
        Live Brain Inspector
      </div>

      {latestResult?.customerSummary && (
        <div className="p-3 rounded-xl bg-blue-500/5 border border-blue-500/20 text-xs space-y-1">
          <div className="font-semibold text-blue-700 dark:text-blue-300">Customer Memory Loaded</div>
          <div>{latestResult.customerSummary}</div>
          {latestResult.hasOverdueLayaway && (
            <div className="text-rose-600 font-semibold">Overdue Installment active — pitching blocked</div>
          )}
        </div>
      )}

      {/* Captured Buyer Needs */}
      <div className="space-y-1.5">
        <div className="text-[11px] font-semibold">Probed Buyer Needs (Session Memory)</div>
        <div className="flex flex-wrap gap-1.5">
          {Object.entries(sessionNeeds)
            .filter(([k, v]) => k !== 'lifeNotes' && Boolean(v))
            .map(([k, v]) => (
              <Badge key={k} variant="secondary" className="text-[10px]">
                {k}: {String(v)}
              </Badge>
            ))}
          {Object.entries(sessionNeeds).every(([k, v]) => k === 'lifeNotes' || !v) && (
            <span className="text-xs text-muted-foreground">No buyer needs captured yet.</span>
          )}
        </div>
      </div>

      {/* Life & Suki Notes */}
      {((sessionNeeds.lifeNotes && sessionNeeds.lifeNotes.length > 0) ||
        (latestResult?.detectedLifeNotes && latestResult.detectedLifeNotes.length > 0)) && (
        <div className="p-2.5 rounded-xl border border-amber-500/25 bg-amber-500/5 space-y-1.5 text-xs">
          <div className="text-[11px] font-semibold flex items-center gap-1.5 text-amber-700 dark:text-amber-300">
            <HeartHandshake className="w-3.5 h-3.5" /> Life &amp; Suki Notes (Privacy-Safe)
          </div>
          <div className="space-y-1">
            {(sessionNeeds.lifeNotes?.length ? sessionNeeds.lifeNotes : latestResult?.detectedLifeNotes || []).map(
              (n, idx) => (
                <div key={idx} className="text-[11px] leading-snug flex flex-wrap items-center gap-1.5">
                  {n.kind && (
                    <Badge variant="outline" className="text-[9px] px-1.5 py-0">
                      {n.kind}
                    </Badge>
                  )}
                  <span className="font-medium text-foreground">{n.clue}</span>
                  {n.relevantUntil && (
                    <span className="text-[10px] text-muted-foreground">(until {n.relevantUntil})</span>
                  )}
                </div>
              )
            )}
          </div>
        </div>
      )}

      {/* Recommended Picks */}
      {latestResult && latestResult.recommendedPicks.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold">Curated Recommendations</div>
          <div className="space-y-1.5">
            {latestResult.recommendedPicks.map((p, i) => (
              <div key={i} className="p-2 rounded-lg border border-border text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">{p.productName}</span>
                  <Badge variant="outline" className="text-[10px]">{p.tier}</Badge>
                </div>
                <div className="text-emerald-600 font-semibold">₱{p.price.toLocaleString()}</div>
                <div className="text-[11px] text-muted-foreground">{p.reasonTaglish}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Order Intake Draft */}
      {sessionOrderDraft && (
        <div className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 space-y-1.5 text-xs">
          <div className="font-semibold flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300">
            <ShoppingBag className="w-3.5 h-3.5" />
            Order Intake Draft ({sessionOrderDraft.isComplete ? 'Ready' : 'Collecting'})
          </div>
          <div>Items: {sessionOrderDraft.items.map((i) => `${i.quantity}x ${i.productName}`).join(', ') || 'None'}</div>
          <div>Payment: {sessionOrderDraft.paymentMethod || 'Missing'}</div>
          <div>Receiver: {sessionOrderDraft.receiverName || 'Missing'} ({sessionOrderDraft.receiverPhone || 'No phone'})</div>
          <div>Address: {sessionOrderDraft.deliveryAddress || 'Missing'}</div>
          {sessionOrderDraft.missingFields.length > 0 && (
            <div className="text-[10px] text-amber-600">Missing: {sessionOrderDraft.missingFields.join(', ')}</div>
          )}
        </div>
      )}

      {/* Outbound Product Photos */}
      {latestResult?.outboundPhotos && latestResult.outboundPhotos.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold">
            Outbound Product Photos ({latestResult.outboundPhotos.length})
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {latestResult.outboundPhotos.map((ph) => (
              <div key={ph.productId} className="p-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/5 flex items-center gap-2">
                <img
                  src={ph.imageUrl}
                  alt={ph.productName}
                  className="w-12 h-12 rounded object-cover shrink-0 border border-border"
                />
                <span className="text-[10px] font-medium leading-tight line-clamp-3">{ph.productName}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Matched Catalog Products */}
      <div className="space-y-1.5">
        <div className="text-[11px] font-semibold">
          Matched Products ({latestResult?.matchedProducts.length ?? 0})
        </div>
        <div className="space-y-1.5 max-h-48 overflow-y-auto">
          {(latestResult?.matchedProducts || []).slice(0, 8).map((p) => (
            <div key={p.productId} className="p-2 rounded-lg bg-muted/40 border border-border/60 text-[11px]">
              <div className="font-medium truncate">{p.name}</div>
              <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[10px] text-muted-foreground">
                <span className="font-semibold text-foreground">₱{p.effectivePrice.toLocaleString()}</span>
                <span>Shelf: {p.shelfStock}</span>
                <span>• {p.availabilityStatus}</span>
                <span>• {p.matchSource}</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Pending with Sales Team */}
      {sessionPendingHandoff && sessionPendingHandoff.items.length > 0 && (
        <div className="p-3 rounded-xl border border-amber-500/30 bg-amber-500/5 space-y-1.5 text-xs">
          <div className="font-semibold flex items-center gap-1.5 text-amber-700 dark:text-amber-300">
            <Clock className="w-3.5 h-3.5" />
            Pending with Sales Team ({sessionPendingHandoff.items.length})
          </div>
          {sessionPendingHandoff.items.map((item, idx) => (
            <div key={idx} className="text-[11px] leading-snug">
              <span className="font-medium">&ldquo;{item.question}&rdquo;</span>{' '}
              <span className="text-muted-foreground">
                ({new Date(item.passedAt).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Manila' })} PHT)
              </span>
            </div>
          ))}
          <div className="text-[10px] text-muted-foreground">
            {sessionPendingHandoff.reassuredAt ? 'Reassured once' : 'Not yet reassured'}
          </div>
        </div>
      )}

      {/* Assurance Lines Added (Code) */}
      {latestResult?.assuranceLines && latestResult.assuranceLines.length > 0 && (
        <div className="p-2.5 rounded-xl border border-emerald-500/25 bg-emerald-500/5 space-y-1 text-xs">
          <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
            Assurance Lines Added (Code)
          </div>
          {latestResult.assuranceLines.map((line, i) => (
            <div key={i} className="text-[11px] text-foreground">{line}</div>
          ))}
        </div>
      )}

      {/* Answer Checker Preview */}
      {latestResult?.answerCheck && latestResult.answerCheck.source !== 'skipped' && (
        <div className="p-2.5 rounded-xl border border-border/70 bg-muted/30 space-y-1.5 text-xs">
          <div className="text-[11px] font-semibold">Answer Checker</div>
          <CheckerVerdictBadge
            verdict={latestResult.answerCheck.verdict}
            problems={latestResult.answerCheck.problems}
            source={latestResult.answerCheck.source}
            blocked={latestResult.checkerBlocked}
          />
          {latestResult.answerCheck.problems.length > 0 && (
            <div className="space-y-0.5 text-[11px] text-muted-foreground">
              {latestResult.answerCheck.problems.map((p, idx) => (
                <div key={`${p.code}-${idx}`}>
                  <span className="font-mono text-[10px] mr-1">[{p.code}]</span>
                  {p.detail}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* AI Reasoning */}
      {latestResult?.aiReasoning && (
        <div className="p-2.5 rounded-lg bg-muted/40 text-[11px] text-muted-foreground">
          <span className="font-semibold text-foreground">Reasoning: </span>
          {latestResult.aiReasoning}
        </div>
      )}
    </Card>
  );
}
