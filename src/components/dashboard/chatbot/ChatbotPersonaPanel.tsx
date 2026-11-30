'use client';

import React, { useEffect, useState } from 'react';
import { Plus, Save, Trash2, UserCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';
import type { ChatbotSettings, PersonaExampleDialogue, ProbingPlaybook, ProbingStyle } from '@/types';

interface Props {
  settings: ChatbotSettings;
  busy: boolean;
  onSave: (patch: Partial<ChatbotSettings>) => Promise<void>;
}

export function ChatbotPersonaPanel({ settings, busy, onSave }: Props) {
  const { toast } = useToast();
  const [personaName, setPersonaName] = useState(settings.personaName);
  const [defaultHonorific, setDefaultHonorific] = useState(settings.defaultHonorific);
  const [probingStyle, setProbingStyle] = useState<ProbingStyle>(settings.probingStyle);
  const [maxQuestions, setMaxQuestions] = useState(settings.maxQuestionsPerTurn);
  const [voicePrompt, setVoicePrompt] = useState(settings.personaVoicePrompt);
  const [playbooks, setPlaybooks] = useState<ProbingPlaybook[]>(settings.probingPlaybooks);
  const [examples, setExamples] = useState<PersonaExampleDialogue[]>(settings.exampleDialogues);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- resets the form when saved settings arrive
    setPersonaName(settings.personaName);
    setDefaultHonorific(settings.defaultHonorific);
    setProbingStyle(settings.probingStyle);
    setMaxQuestions(settings.maxQuestionsPerTurn);
    setVoicePrompt(settings.personaVoicePrompt);
    setPlaybooks(settings.probingPlaybooks);
    setExamples(settings.exampleDialogues);
  }, [settings]);

  const handleSave = async () => {
    try {
      await onSave({
        personaName,
        defaultHonorific,
        probingStyle,
        maxQuestionsPerTurn: maxQuestions,
        personaVoicePrompt: voicePrompt,
        probingPlaybooks: playbooks,
        exampleDialogues: examples,
      });
      toast({ title: 'Wais na Nanay Persona saved' });
    } catch (err) {
      toast({ variant: 'destructive', title: 'Save failed', description: err instanceof Error ? err.message : String(err) });
    }
  };

  return (
    <div className="space-y-4">
      <Card className="p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-bold text-sm flex items-center gap-1.5">
              <UserCheck className="w-4 h-4 text-blue-600" />
              Wais na Nanay Buying Assistant Persona
            </h3>
            <p className="text-xs text-muted-foreground">
              Defines how the bot speaks, asks practical probing questions, and recommends sulit options.
            </p>
          </div>
          <Button size="sm" onClick={() => void handleSave()} disabled={busy}>
            <Save className="w-3.5 h-3.5 mr-1.5" /> Save Persona
          </Button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="space-y-1 text-xs">
            <span className="font-semibold">Brand / Assistant Identity</span>
            <input
              type="text"
              value={personaName}
              onChange={(e) => setPersonaName(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-input bg-background"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-semibold">Default Honorific</span>
            <input
              type="text"
              value={defaultHonorific}
              onChange={(e) => setDefaultHonorific(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-input bg-background"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-semibold">Probing Strategy</span>
            <select
              value={probingStyle}
              onChange={(e) => setProbingStyle(e.target.value as ProbingStyle)}
              className="w-full px-3 py-2 rounded-xl border border-input bg-background"
            >
              <option value="smart_hybrid">Smart Hybrid (Recommended)</option>
              <option value="probe_first">Always Probe First</option>
              <option value="direct_recommend">Direct Recommend + 1 Follow-up</option>
            </select>
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-semibold">Max Questions Per Turn</span>
            <input
              type="number"
              min={1}
              max={3}
              value={maxQuestions}
              onChange={(e) => setMaxQuestions(Number(e.target.value) || 2)}
              className="w-full px-3 py-2 rounded-xl border border-input bg-background"
            />
          </label>
        </div>

        <label className="block space-y-1 text-xs">
          <span className="font-semibold">Voice &amp; Mindset Prompt</span>
          <textarea
            value={voicePrompt}
            onChange={(e) => setVoicePrompt(e.target.value)}
            rows={5}
            className="w-full px-3 py-2 rounded-xl border border-input bg-background leading-relaxed"
          />
        </label>
      </Card>

      {/* Category Probing Playbooks */}
      <Card className="p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h4 className="font-bold text-sm">Category Probing Playbooks</h4>
            <p className="text-xs text-muted-foreground">
              Questions the assistant asks per product category (automatically skipped if already saved on the customer profile).
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              setPlaybooks((prev) => [
                ...prev,
                { category: 'New Category', keywords: [], questionsToAsk: [''], matchingTips: '' },
              ])
            }
          >
            <Plus className="w-3.5 h-3.5 mr-1" /> Add Playbook
          </Button>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          {playbooks.map((pb, idx) => (
            <div key={idx} className="p-3 rounded-xl border border-border space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <input
                  type="text"
                  value={pb.category}
                  onChange={(e) => {
                    const next = [...playbooks];
                    next[idx] = { ...pb, category: e.target.value };
                    setPlaybooks(next);
                  }}
                  className="font-semibold bg-background border border-input rounded-lg px-2 py-1 flex-1"
                />
                <button
                  type="button"
                  onClick={() => setPlaybooks((prev) => prev.filter((_, i) => i !== idx))}
                  className="text-muted-foreground hover:text-rose-600"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
              <textarea
                value={pb.questionsToAsk.join('\n')}
                onChange={(e) => {
                  const next = [...playbooks];
                  next[idx] = { ...pb, questionsToAsk: e.target.value.split('\n').filter(Boolean) };
                  setPlaybooks(next);
                }}
                rows={3}
                placeholder="One probing question per line..."
                className="w-full bg-background border border-input rounded-lg p-2"
              />
              <input
                type="text"
                value={pb.matchingTips}
                onChange={(e) => {
                  const next = [...playbooks];
                  next[idx] = { ...pb, matchingTips: e.target.value };
                  setPlaybooks(next);
                }}
                placeholder="Matching tips..."
                className="w-full bg-background border border-input rounded-lg px-2 py-1"
              />
            </div>
          ))}
        </div>
      </Card>

      {/* Few-Shot Example Dialogues */}
      <Card className="p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h4 className="font-bold text-sm">Few-Shot Style Examples</h4>
            <p className="text-xs text-muted-foreground">
              Real Taglish examples injected into Gemini so the tone stays natural and consistent.
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              setExamples((prev) => [{ label: 'New Example', customer: '', idealReply: '' }, ...prev])
            }
          >
            <Plus className="w-3.5 h-3.5 mr-1" /> Add Example
          </Button>
        </div>

        <div className="space-y-2.5">
          {examples.map((ex, idx) => (
            <div key={idx} className="p-3 rounded-xl border border-border space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <input
                  type="text"
                  value={ex.label}
                  onChange={(e) => {
                    const next = [...examples];
                    next[idx] = { ...ex, label: e.target.value };
                    setExamples(next);
                  }}
                  className="font-semibold bg-background border border-input rounded-lg px-2 py-1 flex-1"
                />
                <button
                  type="button"
                  onClick={() => setExamples((prev) => prev.filter((_, i) => i !== idx))}
                  className="text-muted-foreground hover:text-rose-600"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
              <input
                type="text"
                value={ex.customer}
                onChange={(e) => {
                  const next = [...examples];
                  next[idx] = { ...ex, customer: e.target.value };
                  setExamples(next);
                }}
                placeholder="Customer message..."
                className="w-full bg-background border border-input rounded-lg px-2 py-1.5"
              />
              <textarea
                value={ex.idealReply}
                onChange={(e) => {
                  const next = [...examples];
                  next[idx] = { ...ex, idealReply: e.target.value };
                  setExamples(next);
                }}
                rows={3}
                placeholder="Ideal Wais na Nanay reply..."
                className="w-full bg-background border border-input rounded-lg p-2"
              />
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
