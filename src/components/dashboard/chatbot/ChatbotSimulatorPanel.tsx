'use client';

import React, { useState } from 'react';
import {
  Bot,
  Image as ImageIcon,
  RefreshCw,
  Send,
  Sparkles,
  User,
  X,
  AlertTriangle,
  BookmarkPlus,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/hooks/use-toast';
import { ChatbotBrainInspector } from './ChatbotBrainInspector';
import type {
  BuyerNeedsMemory,
  ChatbotSimulateTurn,
  ChatbotSimulationResult,
  MetaTransferReason,
  OrderIntakeDraft,
  PendingHandoff,
} from '@/types';

interface CustomerSearchOption {
  id: string;
  full_name: string | null;
  mobile_number: string | null;
  suki_tier: string | null;
  stove_type: string | null;
  family_size: string | null;
}

interface Props {
  onSaveFaq: (input: { question: string; answer: string }) => Promise<void>;
}

const PRESET_TESTS = [
  { label: 'Specific Wok Price', text: 'Magkano po yung Stainless Wokpan ni Ms. D?' },
  { label: 'Vague Gift Need', text: 'Ano po magandang set ng kaldero pang-regalo sa nanay ko?' },
  { label: 'Rice Barrel Size', text: 'May rice barrel po ba kayo? Maliit lang kusina namin eh.' },
  { label: 'Order Status', text: 'Nasaan na po yung order ko?' },
  { label: 'Life Moment (Negosyo)', text: 'Kaya ako tumitingin-tingin, magbubukas kasi ako ng maliit na karinderya sa Lunes.' },
  { label: 'Sensitive / Healthy', text: 'Gusto ko po sana ng steamer o air fryer, bawal na kasi sa mantika dahil may diabetes si tatay.' },
];

export function ChatbotSimulatorPanel({ onSaveFaq }: Props) {
  const { toast } = useToast();
  const [turns, setTurns] = useState<Array<ChatbotSimulateTurn & { meta?: ChatbotSimulationResult }>>([]);
  const [inputText, setInputText] = useState('');
  const [imageDataUri, setImageDataUri] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [sessionNeeds, setSessionNeeds] = useState<BuyerNeedsMemory>({});
  const [sessionOrderDraft, setSessionOrderDraft] = useState<OrderIntakeDraft | null>(null);
  const [sessionPendingHandoff, setSessionPendingHandoff] = useState<PendingHandoff | null>(null);
  const [latestResult, setLatestResult] = useState<ChatbotSimulationResult | null>(null);

  const [customerQuery, setCustomerQuery] = useState('');
  const [customerResults, setCustomerResults] = useState<CustomerSearchOption[]>([]);
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerSearchOption | null>(null);
  const [transferReason, setTransferReason] = useState<MetaTransferReason | ''>('');

  const searchCustomers = async (q: string) => {
    setCustomerQuery(q);
    if (q.trim().length < 2) {
      setCustomerResults([]);
      return;
    }
    const res = await fetch(`/api/chatbot/simulate?q=${encodeURIComponent(q.trim())}`);
    if (res.ok) {
      const json = (await res.json()) as { customers?: CustomerSearchOption[] };
      setCustomerResults(json.customers || []);
    }
  };

  const handleImagePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setImageDataUri(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const resetChat = () => {
    setTurns([]);
    setSessionNeeds({});
    setSessionOrderDraft(null);
    setSessionPendingHandoff(null);
    setLatestResult(null);
    setImageDataUri(null);
  };

  const sendMessage = async (overrideText?: string) => {
    const text = (overrideText ?? inputText).trim();
    if ((!text && !imageDataUri) || loading) return;

    const nextHistory: ChatbotSimulateTurn[] = [
      ...turns.map((t) => ({ role: t.role, text: t.text, hasImage: t.hasImage })),
    ];
    setTurns((prev) => [...prev, { role: 'customer', text: text || '[Sent a photo]', hasImage: Boolean(imageDataUri) }]);
    if (!overrideText) setInputText('');
    const activeImg = imageDataUri;
    setImageDataUri(null);
    setLoading(true);

    try {
      const res = await fetch('/api/chatbot/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          imageDataUri: activeImg,
          history: nextHistory,
          sessionNeeds,
          sessionOrderDraft,
          sessionPendingHandoff,
          customerId: selectedCustomer?.id || null,
          simulateTransferReason: transferReason || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Simulation failed');
      const sim = data as ChatbotSimulationResult;
      setLatestResult(sim);
      setSessionNeeds(sim.buyerNeeds || {});
      setSessionOrderDraft(sim.orderDraft ?? null);
      setSessionPendingHandoff(sim.pendingHandoff ?? null);
      setTurns((prev) => [...prev, { role: 'bot', text: sim.draftReply, meta: sim }]);
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Simulation error',
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setLoading(false);
    }
  };

  const saveTurnAsFaq = async (idx: number) => {
    const botTurn = turns[idx];
    const prevCust = [...turns.slice(0, idx)].reverse().find((t) => t.role === 'customer');
    if (!botTurn || !prevCust) return;
    try {
      await onSaveFaq({ question: prevCust.text, answer: botTurn.text });
      toast({ title: 'Saved to Verified Knowledge Base' });
    } catch (err) {
      toast({ variant: 'destructive', title: 'Save failed', description: err instanceof Error ? err.message : String(err) });
    }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
      {/* Left: Multi-turn Chat Simulator */}
      <Card className="flex flex-col min-h-[560px] max-h-[700px] overflow-hidden">
        <div className="px-4 py-3 border-b border-border flex flex-wrap items-center justify-between gap-2 bg-muted/30">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <input
                type="text"
                value={selectedCustomer ? `${selectedCustomer.full_name || 'Customer'}` : customerQuery}
                onChange={(e) => {
                  if (selectedCustomer) setSelectedCustomer(null);
                  void searchCustomers(e.target.value);
                }}
                placeholder="Test as customer (optional)..."
                className="text-xs px-3 py-1.5 rounded-lg border border-input bg-background w-52"
              />
              {selectedCustomer && (
                <button
                  type="button"
                  onClick={() => { setSelectedCustomer(null); setCustomerQuery(''); setCustomerResults([]); }}
                  className="absolute right-2 top-1.5 text-muted-foreground hover:text-foreground"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
              {!selectedCustomer && customerResults.length > 0 && (
                <div className="absolute z-20 mt-1 w-64 bg-popover border border-border rounded-xl shadow-lg max-h-48 overflow-y-auto">
                  {customerResults.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => { setSelectedCustomer(c); setCustomerResults([]); }}
                      className="w-full text-left px-3 py-2 text-xs hover:bg-muted border-b border-border/40 last:border-0"
                    >
                      <div className="font-semibold">{c.full_name || 'Unnamed'}</div>
                      <div className="text-[10px] text-muted-foreground">
                        {c.mobile_number || 'No phone'} {c.stove_type ? `• ${c.stove_type}` : ''}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <select
              value={transferReason}
              onChange={(e) => setTransferReason(e.target.value as MetaTransferReason | '')}
              className="text-xs px-2.5 py-1.5 rounded-lg border border-input bg-background"
            >
              <option value="">Direct Inquiry (No Meta Tag)</option>
              <option value="teach_ai">Meta Transfer: Teach AI</option>
              <option value="ready_to_buy">Meta Transfer: Ready to Buy</option>
              <option value="general">Meta Transfer: General</option>
              <option value="payment_completed">Meta Transfer: Payment Completed</option>
            </select>
          </div>

          <Button variant="ghost" size="sm" onClick={resetChat}>
            <RefreshCw className="w-3.5 h-3.5 mr-1" /> Reset
          </Button>
        </div>

        {/* Preset Quick Tests */}
        <div className="px-4 py-2 border-b border-border/60 flex items-center gap-1.5 overflow-x-auto bg-background">
          <span className="text-[10px] font-bold uppercase text-muted-foreground shrink-0">Quick test:</span>
          {PRESET_TESTS.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => void sendMessage(p.text)}
              className="text-[11px] px-2.5 py-1 rounded-full bg-muted hover:bg-muted/80 shrink-0 transition-colors"
            >
              {p.label}
            </button>
          ))}
        </div>

        {/* Transcript */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {turns.length === 0 && (
            <div className="h-full flex flex-col items-center justify-center text-center text-muted-foreground py-12">
              <Sparkles className="w-8 h-8 mb-2 text-blue-500 opacity-70" />
              <div className="font-semibold text-sm text-foreground">Wais na Nanay Buying Assistant Sandbox</div>
              <p className="text-xs max-w-md mt-1">
                Ask product questions, upload a product photo, test probing conversations, or select a real customer above. Nothing here sends to Facebook.
              </p>
            </div>
          )}

          {turns.map((t, idx) => (
            <div key={idx} className={`flex gap-2.5 ${t.role === 'customer' ? 'justify-end' : 'justify-start'}`}>
              {t.role === 'bot' && (
                <div className="w-8 h-8 rounded-full bg-blue-600 text-white flex items-center justify-center shrink-0">
                  <Bot className="w-4 h-4" />
                </div>
              )}
              <div className={`max-w-[82%] space-y-1.5 ${t.role === 'customer' ? 'items-end' : 'items-start'}`}>
                <div
                  className={`rounded-2xl px-3.5 py-2.5 text-xs whitespace-pre-wrap leading-relaxed ${
                    t.role === 'customer'
                      ? 'bg-blue-600 text-white rounded-tr-none'
                      : 'bg-muted/70 border border-border text-foreground rounded-tl-none'
                  }`}
                >
                  {t.meta?.silentNudge ? (
                    <span className="italic text-muted-foreground">
                      [No message sent — already reassured about pending question]
                    </span>
                  ) : (
                    t.text
                  )}
                </div>
                {t.role === 'bot' && t.meta && (
                  <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                    <Badge variant="outline">{t.meta.topic}</Badge>
                    <Badge variant="secondary">{Math.round(t.meta.confidence * 100)}% conf</Badge>
                    {t.meta.escalationKind === 'soft' && (
                      <Badge variant="outline" className="border-amber-500/40 text-amber-700 dark:text-amber-300">
                        Soft handoff
                      </Badge>
                    )}
                    {t.meta.escalationKind === 'hard' && (
                      <Badge variant="destructive" className="gap-1">
                        <AlertTriangle className="w-3 h-3" /> Hard handoff
                      </Badge>
                    )}
                    {t.meta.silentNudge && (
                      <Badge variant="outline" className="text-muted-foreground">
                        Silent nudge
                      </Badge>
                    )}
                    {!t.meta.escalationKind && t.meta.shouldEscalate && (
                      <Badge variant="destructive" className="gap-1">
                        <AlertTriangle className="w-3 h-3" /> Escalate
                      </Badge>
                    )}
                    <button
                      type="button"
                      onClick={() => void saveTurnAsFaq(idx)}
                      className="text-blue-600 hover:underline flex items-center gap-1 ml-1"
                    >
                      <BookmarkPlus className="w-3 h-3" /> Save to FAQs
                    </button>
                  </div>
                )}
              </div>
              {t.role === 'customer' && (
                <div className="w-8 h-8 rounded-full bg-muted border border-border flex items-center justify-center shrink-0">
                  <User className="w-4 h-4" />
                </div>
              )}
            </div>
          ))}

          {loading && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Bot className="w-4 h-4 animate-bounce text-blue-600" />
              Thinking like a Wais na Nanay...
            </div>
          )}
        </div>

        {/* Input */}
        <div className="p-3 border-t border-border bg-card space-y-2">
          {imageDataUri && (
            <div className="flex items-center gap-2 text-xs bg-muted/60 px-2.5 py-1.5 rounded-lg w-fit">
              <img src={imageDataUri} alt="Upload preview" className="w-8 h-8 object-cover rounded" />
              <span>Photo attached (visual search)</span>
              <button type="button" onClick={() => setImageDataUri(null)} className="text-muted-foreground hover:text-foreground">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          <div className="flex items-center gap-2">
            <label className="p-2 rounded-xl border border-input hover:bg-muted cursor-pointer" title="Attach product photo">
              <ImageIcon className="w-4 h-4 text-muted-foreground" />
              <input type="file" accept="image/*" onChange={handleImagePick} className="hidden" />
            </label>
            <input
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void sendMessage()}
              placeholder="Type a simulated customer inquiry in Taglish/English..."
              className="flex-1 text-xs px-3 py-2.5 rounded-xl border border-input bg-background focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
            <Button size="sm" onClick={() => void sendMessage()} disabled={loading || (!inputText.trim() && !imageDataUri)}>
              <Send className="w-4 h-4" />
            </Button>
          </div>
        </div>
      </Card>

      <ChatbotBrainInspector
        latestResult={latestResult}
        sessionNeeds={sessionNeeds}
        sessionOrderDraft={sessionOrderDraft}
        sessionPendingHandoff={sessionPendingHandoff}
      />
    </div>
  );
}
