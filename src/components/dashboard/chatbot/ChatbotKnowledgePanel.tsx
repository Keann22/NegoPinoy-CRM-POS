'use client';

import React, { useState } from 'react';
import { BookOpen, Check, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/hooks/use-toast';
import type { GoldKnowledgeItem, PendingFaqItem } from '@/types';

interface Props {
  verified: GoldKnowledgeItem[];
  pending: PendingFaqItem[];
  busyId: string | null;
  onSaveFaq: (input: { id?: string | null; pendingId?: string | null; question: string; answer: string }) => Promise<void>;
  onSeedDefaults: () => Promise<{ inserted: number; updatedEmbeddings: number }>;
  onDismissPending: (id: string) => Promise<void>;
  onDeleteVerified: (id: string) => Promise<void>;
}

export function ChatbotKnowledgePanel({
  verified,
  pending,
  busyId,
  onSaveFaq,
  onSeedDefaults,
  onDismissPending,
  onDeleteVerified,
}: Props) {
  const { toast } = useToast();
  const [newQ, setNewQ] = useState('');
  const [newA, setNewA] = useState('');
  const [editingPending, setEditingPending] = useState<Record<string, { q: string; a: string }>>({});

  const handleSeed = async () => {
    try {
      const res = await onSeedDefaults();
      toast({
        title: 'Store Policies Seeded',
        description: `Added ${res.inserted} new FAQs and embedded ${res.updatedEmbeddings} existing FAQs.`,
      });
    } catch (err) {
      toast({ variant: 'destructive', title: 'Seed failed', description: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleAdd = async () => {
    if (!newQ.trim() || !newA.trim()) return;
    try {
      await onSaveFaq({ question: newQ, answer: newA });
      setNewQ('');
      setNewA('');
      toast({ title: 'FAQ added & embedded' });
    } catch (err) {
      toast({ variant: 'destructive', title: 'Save failed', description: err instanceof Error ? err.message : String(err) });
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-bold text-sm flex items-center gap-1.5">
            <BookOpen className="w-4 h-4 text-blue-600" />
            Verified Store Knowledge ({verified.length}) &amp; Pending FAQs ({pending.length})
          </h3>
          <p className="text-xs text-muted-foreground">
            Native replacement for the old FAQ trainer. Approved entries are embedded into <code>gold_standard_knowledge</code>.
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={() => void handleSeed()} disabled={busyId === 'seed_faqs'}>
          <Sparkles className="w-3.5 h-3.5 mr-1.5" /> Seed Core Store Policies
        </Button>
      </div>

      {/* Add New FAQ */}
      <Card className="p-4 space-y-2.5">
        <div className="text-xs font-bold uppercase text-muted-foreground">Add New Verified FAQ</div>
        <div className="grid gap-2 md:grid-cols-2">
          <input
            type="text"
            value={newQ}
            onChange={(e) => setNewQ(e.target.value)}
            placeholder="Customer question (e.g. Pwede po ba lay-away?)..."
            className="text-xs px-3 py-2 rounded-xl border border-input bg-background"
          />
          <input
            type="text"
            value={newA}
            onChange={(e) => setNewA(e.target.value)}
            placeholder="Approved Taglish answer..."
            className="text-xs px-3 py-2 rounded-xl border border-input bg-background"
          />
        </div>
        <Button size="sm" onClick={() => void handleAdd()} disabled={!newQ.trim() || !newA.trim() || busyId === 'faq'}>
          <Plus className="w-3.5 h-3.5 mr-1" /> Save &amp; Embed FAQ
        </Button>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Verified List */}
        <Card className="p-4 space-y-2.5 max-h-[520px] overflow-y-auto">
          <div className="text-xs font-bold uppercase text-muted-foreground">
            Verified Knowledge ({verified.length})
          </div>
          {verified.map((v) => (
            <div key={v.id} className="p-3 rounded-xl border border-border space-y-1 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="font-semibold">{v.question}</div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <Badge variant={v.hasEmbedding ? 'secondary' : 'outline'} className="text-[9px]">
                    {v.hasEmbedding ? 'Embedded' : 'Keyword only'}
                  </Badge>
                  <button
                    type="button"
                    onClick={() => void onDeleteVerified(v.id)}
                    className="text-muted-foreground hover:text-rose-600"
                    disabled={busyId === v.id}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <div className="text-muted-foreground whitespace-pre-wrap">{v.answer}</div>
            </div>
          ))}
        </Card>

        {/* Pending Queue */}
        <Card className="p-4 space-y-2.5 max-h-[520px] overflow-y-auto">
          <div className="text-xs font-bold uppercase text-muted-foreground">
            Pending FAQ Suggestions ({pending.length})
          </div>
          {pending.length === 0 ? (
            <div className="text-xs text-muted-foreground py-8 text-center">No pending FAQs remaining.</div>
          ) : (
            pending.slice(0, 40).map((p) => {
              const draft = editingPending[p.id] || { q: p.suggestedQuestion, a: p.suggestedAnswer };
              return (
                <div key={p.id} className="p-3 rounded-xl border border-border space-y-2 text-xs">
                  <input
                    type="text"
                    value={draft.q}
                    onChange={(e) => setEditingPending((prev) => ({ ...prev, [p.id]: { ...draft, q: e.target.value } }))}
                    className="w-full font-semibold px-2 py-1 rounded border border-input bg-background"
                  />
                  <textarea
                    value={draft.a}
                    onChange={(e) => setEditingPending((prev) => ({ ...prev, [p.id]: { ...draft, a: e.target.value } }))}
                    rows={2}
                    className="w-full px-2 py-1 rounded border border-input bg-background"
                  />
                  <div className="flex gap-1.5">
                    <Button
                      size="sm"
                      disabled={busyId === p.id}
                      onClick={() => void onSaveFaq({ pendingId: p.id, question: draft.q, answer: draft.a })}
                    >
                      <Check className="w-3.5 h-3.5 mr-1" /> Approve &amp; Embed
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busyId === p.id}
                      onClick={() => void onDismissPending(p.id)}
                    >
                      <X className="w-3.5 h-3.5 mr-1" /> Dismiss
                    </Button>
                  </div>
                </div>
              );
            })
          )}
        </Card>
      </div>
    </div>
  );
}
