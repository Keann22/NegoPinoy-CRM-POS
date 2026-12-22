'use client';

import React, { useEffect, useState } from 'react';
import { Award, PauseCircle, PlayCircle, Plus, Search, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  ACTION_TYPE_META,
  copilotMistakeLabel,
  type MessengerAiAccuracyRow,
  type MessengerAiActionType,
  type MessengerAiDashboardData,
  type VariantSearchResult,
} from '@/types';
import { isActionUrgentEligibleType, URGENCY_RULE_HINTS } from '@/lib/messenger-ai/urgency';

interface MessengerAiAccuracyPanelProps {
  data: MessengerAiDashboardData;
  section: 'rules' | 'lessons';
  focusSection?: 'lessons' | 'aliases' | null;
  onInspectActionChecked?: (actionType: MessengerAiActionType) => void;
  onInspectErrorCategory?: (category: string) => void;
  onUpdateRule: (actionType: MessengerAiActionType, patch: Record<string, unknown>) => Promise<void>;
  onToggleLesson: (lessonId: string, active: boolean) => Promise<void>;
  onDeleteLesson: (lessonId: string) => Promise<void>;
  onAddAlias: (phrase: string, productId: string, productName: string) => Promise<void>;
  onDeleteAlias: (aliasId: string) => Promise<void>;
}

export function MessengerAiAccuracyPanel({
  data,
  section,
  focusSection,
  onInspectActionChecked,
  onInspectErrorCategory,
  onUpdateRule,
  onToggleLesson,
  onDeleteLesson,
  onAddAlias,
  onDeleteAlias,
}: MessengerAiAccuracyPanelProps) {
  const [phrase, setPhrase] = useState('');
  const [varQuery, setVarQuery] = useState('');
  const [varResults, setVarResults] = useState<VariantSearchResult[]>([]);
  const [selectedVar, setSelectedVar] = useState<VariantSearchResult | null>(null);
  const [savingAlias, setSavingAlias] = useState(false);

  useEffect(() => {
    if (section !== 'lessons' || !focusSection) return;
    const id = focusSection === 'aliases' ? 'copilot-aliases' : 'copilot-lessons';
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [section, focusSection]);

  // Show to Sales OFF → ON asks whether Sales start clean (hide older dry-run cards, D4).
  const toggleShowToSales = (rule: MessengerAiDashboardData['rules'][number]) => {
    if (rule.showInSalesTasks) return void onUpdateRule(rule.actionType, { showInSalesTasks: false });
    const startFresh = window.confirm(
      'Start fresh from now? Click OK to hide older dry-run checks from Sales (recommended), or Cancel to show existing pending checks too.'
    );
    void onUpdateRule(rule.actionType, {
      showInSalesTasks: true,
      salesVisibleSince: startFresh ? new Date().toISOString() : null,
    });
  };

  const accuracyMap = new Map<MessengerAiActionType, MessengerAiAccuracyRow>(
    data.accuracyByAction.map((a) => [a.actionType, a])
  );

  const searchVariants = async (q: string) => {
    setVarQuery(q);
    if (!q.trim()) {
      setVarResults([]);
      return;
    }
    const res = await fetch(`/api/messenger-ai?view=variants&q=${encodeURIComponent(q.trim())}`);
    if (res.ok) {
      const json = (await res.json()) as { variants?: VariantSearchResult[] };
      setVarResults(json.variants || []);
    }
  };

  const handleAddAlias = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!phrase.trim() || !selectedVar) return;
    setSavingAlias(true);
    try {
      await onAddAlias(phrase.trim(), selectedVar.id, selectedVar.name);
      setPhrase('');
      setVarQuery('');
      setSelectedVar(null);
      setVarResults([]);
    } finally {
      setSavingAlias(false);
    }
  };

  if (section === 'rules') {
    return (
      <div className="space-y-4">
        <div className="border border-border rounded-2xl overflow-hidden bg-card">
          <div className="p-4 border-b border-border flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-bold text-sm">Action Rules &amp; Accuracy Scoreboard</h3>
              <p className="text-xs text-muted-foreground">
                <b>Show to Sales</b> puts a check type on Sales&apos; Messenger Desk and Tasks page (check-only, except form-backed cards). <b>Urgent Pop-up</b> also interrupts Sales, only for cards that meet the urgency rule below. Graduate to Auto-Apply at 95%+ accuracy (100+ checks; payments, cancels, edits &amp; new orders always use forms).
              </p>
            </div>
          </div>
          <div className="divide-y divide-border">
            {data.rules.map((rule) => {
              const acc = accuracyMap.get(rule.actionType);
              const meta = ACTION_TYPE_META[rule.actionType];
              const pct = acc && acc.totalReviewed > 0 ? Math.round(acc.accuracyRate * 100) : null;
              return (
                <div key={rule.actionType} className="p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="space-y-1 min-w-[220px] flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${meta?.badgeClass || ''}`}>
                        Phase {rule.phase}
                      </span>
                      <span className="font-bold text-foreground">{rule.label}</span>
                      {acc?.graduationReady && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25">
                          <Award className="w-3 h-3" /> Ready for Auto-Apply
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {acc && acc.totalReviewed > 0 ? (
                        <button
                          type="button"
                          onClick={() => onInspectActionChecked?.(rule.actionType)}
                          className="hover:text-foreground hover:underline inline-flex flex-wrap items-center gap-1 cursor-pointer text-left"
                        >
                          <span>
                            <b>{pct}%</b> accurate ({acc.correctCount} ✓, {acc.editedCount} ✎, {acc.rejectedCount} ✗ of {acc.totalReviewed})
                          </span>
                          <span className="text-primary font-semibold">View checked →</span>
                        </button>
                      ) : (
                        <span>No reviewed checks yet • {meta?.description}</span>
                      )}
                    </div>
                    <div className="text-[10px] text-muted-foreground break-words">
                      {URGENCY_RULE_HINTS[rule.actionType]}
                      {rule.showInSalesTasks && rule.salesVisibleSince
                        ? ` • Sales see checks from ${new Date(rule.salesVisibleSince).toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`
                        : ''}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {rule.actionType === 'chatbot_escalation' ? (
                      <span className="px-2.5 py-1 rounded-lg border border-indigo-500/25 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 text-[11px] font-semibold">
                        From Chatbot
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void onUpdateRule(rule.actionType, { enabled: !rule.enabled })}
                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${
                          rule.enabled
                            ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25'
                            : 'bg-muted text-muted-foreground border-border'
                        }`}
                      >
                        {rule.enabled ? 'Scanner ON' : 'Scanner OFF'}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => toggleShowToSales(rule)}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${
                        rule.showInSalesTasks
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-background text-muted-foreground border-border hover:bg-muted'
                      }`}
                    >
                      {rule.showInSalesTasks ? 'Show to Sales: ON' : 'Show to Sales: OFF'}
                    </button>

                    <button
                      type="button"
                      disabled={!isActionUrgentEligibleType(rule.actionType)}
                      onClick={() => void onUpdateRule(rule.actionType, { showSalesPopup: !rule.showSalesPopup })}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold disabled:opacity-50 ${
                        rule.showSalesPopup && isActionUrgentEligibleType(rule.actionType)
                          ? 'bg-rose-600 text-white border-rose-600'
                          : 'bg-background text-muted-foreground border-border hover:bg-muted'
                      }`}
                    >
                      {!isActionUrgentEligibleType(rule.actionType)
                        ? 'Checklist only'
                        : rule.showSalesPopup
                          ? 'Urgent Pop-up: ON'
                          : 'Urgent Pop-up: OFF'}
                    </button>

                    {(() => {
                      const isEscalation = rule.actionType === 'chatbot_escalation';
                      const isPaymentProof = rule.actionType === 'payment_proof';
                      const formOnlyRule = ['order_cancel', 'order_edit_items', 'order_create'].includes(rule.actionType);
                      return (
                        <button
                          type="button"
                          disabled={(!isPaymentProof && rule.phase > 1) || formOnlyRule || isEscalation}
                          title={
                            isEscalation
                              ? 'Always opens an inline reply box — never auto-applied.'
                              : isPaymentProof
                                ? 'Guarded Auto-Log: auto-inserts Pending ONLY when 1 unpaid open order + real receipt photo + verified official receiver + valid ref # + amount ≤ balance due + no duplicate. Everything else stays Approval First.'
                                : formOnlyRule
                                  ? 'Always opens the real CRM form — never auto-applied.'
                                  : undefined
                          }
                          onClick={() =>
                            void onUpdateRule(rule.actionType, {
                              mode: rule.mode === 'stage_confirm' ? 'auto_apply' : 'stage_confirm',
                            })
                          }
                          className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold disabled:opacity-40 ${
                            isPaymentProof && rule.mode === 'auto_apply'
                              ? 'bg-emerald-600 text-white border-emerald-600'
                              : 'border-border bg-background hover:bg-muted'
                          }`}
                        >
                          {isEscalation
                            ? 'Reply only'
                            : formOnlyRule
                              ? 'Form only'
                              : isPaymentProof
                                ? rule.mode === 'auto_apply'
                                  ? 'Guarded Auto-Log'
                                  : 'Approval First'
                                : rule.mode === 'auto_apply'
                                  ? 'Auto-Apply'
                                  : 'Approval First'}
                        </button>
                      );
                    })()}

                    {rule.actionType !== 'payment_proof' && rule.actionType !== 'bus_shipping_request' && rule.actionType !== 'chatbot_escalation' && (
                      <button
                        type="button"
                        title="Card Guard: close a card at once when the checker says the customer only asked or is still deciding. Off = the card only gets a label."
                        onClick={() => void onUpdateRule(rule.actionType, { guardAutoClose: !rule.guardAutoClose })}
                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${
                          rule.guardAutoClose
                            ? 'bg-orange-600 text-white border-orange-600'
                            : 'bg-background text-muted-foreground border-border hover:bg-muted'
                        }`}
                      >
                        {rule.guardAutoClose ? 'Checker auto-close: ON' : 'Checker auto-close: OFF'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {data.topErrorCategories.length > 0 && (
          <div className="border border-border rounded-2xl p-4 bg-card space-y-2">
            <h4 className="font-bold text-xs uppercase tracking-wider text-muted-foreground">Top Mistake Reasons</h4>
            <div className="flex flex-wrap gap-2">
              {data.topErrorCategories.map((e) => {
                const label = copilotMistakeLabel(e.category);
                return (
                  <button
                    key={e.category}
                    type="button"
                    onClick={() => onInspectErrorCategory?.(e.category)}
                    className="text-xs px-3 py-1 rounded-full bg-rose-500/10 hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-500/20 font-medium transition-colors cursor-pointer"
                  >
                    {label}: <b>{e.count}</b>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {/* Mistake Lessons */}
      <div
        id="copilot-lessons"
        className={`border rounded-2xl bg-card p-4 space-y-3 transition-all ${
          focusSection === 'lessons' ? 'ring-2 ring-primary/40 border-primary/50' : 'border-border'
        }`}
      >
        <div>
          <h3 className="font-bold text-sm">Mistake Lessons ({data.lessons.length})</h3>
          <p className="text-xs text-muted-foreground">
            Automatically saved when staff edit or reject a proposal. Active lessons are injected into future AI checks.
          </p>
        </div>
        {data.lessons.length === 0 ? (
          <p className="text-xs text-muted-foreground py-6 text-center">No mistake lessons recorded yet.</p>
        ) : (
          <div className="space-y-2 max-h-[420px] overflow-y-auto">
            {data.lessons.map((l) => (
              <div key={l.id} className={`border rounded-xl p-2.5 text-xs space-y-1.5 ${l.active ? 'border-border bg-background' : 'border-border/50 bg-muted/30 opacity-60'}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[11px]">{ACTION_TYPE_META[l.actionType]?.shortLabel || l.actionType} • {l.verdict}</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void onToggleLesson(l.id, !l.active)}
                      className="p-1 hover:bg-muted rounded"
                      title={l.active ? 'Pause lesson' : 'Activate lesson'}
                    >
                      {l.active ? <PauseCircle className="w-3.5 h-3.5 text-amber-500" /> : <PlayCircle className="w-3.5 h-3.5 text-emerald-500" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => void onDeleteLesson(l.id)}
                      className="p-1 hover:bg-muted rounded text-rose-500"
                      title="Delete lesson"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <p className="text-[11px] text-foreground/90">{l.lessonText}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Product Slang Aliases */}
      <div
        id="copilot-aliases"
        className={`border rounded-2xl bg-card p-4 space-y-3 transition-all ${
          focusSection === 'aliases' ? 'ring-2 ring-primary/40 border-primary/50' : 'border-border'
        }`}
      >
        <div>
          <h3 className="font-bold text-sm">Learned Product Aliases ({data.aliases.length})</h3>
          <p className="text-xs text-muted-foreground">
            Maps customer slang or nicknames directly to an exact product variant.
          </p>
        </div>

        <form onSubmit={handleAddAlias} className="space-y-2 border border-border rounded-xl p-2.5 bg-muted/20 text-xs">
          <div className="font-semibold text-[11px]">Teach New Slang Alias</div>
          <Input
            value={phrase}
            onChange={(e) => setPhrase(e.target.value)}
            placeholder='Customer phrase (e.g. "malaking kaldero")'
            className="h-8 text-xs"
          />
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-muted-foreground" />
            <Input
              value={selectedVar ? selectedVar.name : varQuery}
              onChange={(e) => {
                setSelectedVar(null);
                void searchVariants(e.target.value);
              }}
              placeholder="Search exact variant..."
              className="h-8 text-xs pl-8"
            />
          </div>
          {varResults.length > 0 && !selectedVar && (
            <div className="max-h-28 overflow-y-auto border border-border rounded-lg bg-background divide-y">
              {varResults.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => {
                    setSelectedVar(v);
                    setVarResults([]);
                  }}
                  className="w-full text-left px-2.5 py-1.5 hover:bg-muted text-[11px]"
                >
                  {v.name} (₱{v.sellingPrice})
                </button>
              ))}
            </div>
          )}
          <Button type="submit" size="sm" disabled={savingAlias || !phrase.trim() || !selectedVar} className="w-full h-7 text-xs">
            <Plus className="w-3.5 h-3.5 mr-1" /> Save Alias
          </Button>
        </form>

        <div className="space-y-1.5 max-h-[260px] overflow-y-auto">
          {data.aliases.map((a) => (
            <div key={a.id} className="flex items-center justify-between gap-2 border border-border/70 rounded-lg px-2.5 py-1.5 text-xs">
              <div className="min-w-0">
                <div className="font-semibold truncate">&ldquo;{a.phraseNormalized}&rdquo; → {a.productName}</div>
                <div className="text-[10px] text-muted-foreground">{a.source} • {a.hitCount} hit(s)</div>
              </div>
              <button
                type="button"
                onClick={() => void onDeleteAlias(a.id)}
                className="text-rose-500 hover:bg-muted p-1 rounded shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
