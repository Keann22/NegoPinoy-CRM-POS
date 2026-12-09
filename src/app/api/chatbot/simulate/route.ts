import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import type {
  BuyerNeedsMemory,
  ChatbotSimulateTurn,
  ChatbotSimulationResult,
  MetaTransferReason,
  OrderIntakeDraft,
} from '@/types';
import { ChatbotError } from '@/lib/services/chatbot/chatbot-knowledge-service';
import { generateChatbotReply } from '@/lib/services/chatbot/chatbot-reply-engine';
import { retrieveChatbotContext } from '@/lib/services/chatbot/chatbot-retrieval-service';
import { loadChatbotSettingsAndRules } from '@/lib/services/chatbot/chatbot-settings-service';
import { getTaskCaller } from '@/lib/services/staff-tasks/task-caller';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export async function GET(req: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller || !caller.isManagement) {
      return NextResponse.json({ error: 'Owners only' }, { status: 403 });
    }
    const q = new URL(req.url).searchParams.get('q')?.trim() || '';
    let query = supabase
      .from('customers')
      .select('id, full_name, mobile_number, suki_tier, stove_type, family_size')
      .order('created_at', { ascending: false })
      .limit(15);
    if (q) {
      query = query.or(`full_name.ilike.%${q}%,mobile_number.ilike.%${q}%`);
    }
    const { data, error } = await query;
    if (error) throw error;
    return NextResponse.json({ customers: data || [] });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller || !caller.isManagement) {
      return NextResponse.json({ error: 'Owners only' }, { status: 403 });
    }

    const body = (await req.json()) as {
      message?: string;
      imageDataUri?: string | null;
      history?: ChatbotSimulateTurn[];
      sessionNeeds?: BuyerNeedsMemory;
      sessionOrderDraft?: OrderIntakeDraft | null;
      customerId?: string | null;
      simulateTransferReason?: MetaTransferReason | null;
    };

    const message = String(body.message || '').trim();
    if (!message && !body.imageDataUri) {
      return NextResponse.json({ error: 'Type a test message or attach a photo.' }, { status: 400 });
    }

    const { settings, rules } = await loadChatbotSettingsAndRules(supabase);
    const enabledTopics = rules.filter((r) => r.enabled).map((r) => r.topic);

    const history = Array.isArray(body.history) ? body.history : [];
    const transcriptText = history
      .slice(-12)
      .map((t) => `[${t.role === 'customer' ? 'CUSTOMER' : 'BOT'}]: ${t.text}${t.hasImage ? ' [photo]' : ''}`)
      .join('\n');

    // Combine recent customer turns for retrieval so multi-turn follow-ups still remember the product!
    const recentCustomerWords = [
      ...history.filter((h) => h.role === 'customer').slice(-3).map((h) => h.text),
      message || '[Sent a photo]',
    ].join(' ');

    const context = await retrieveChatbotContext(supabase, {
      psid: '',
      customerId: body.customerId || null,
      searchText: recentCustomerWords,
      imageDataUri: body.imageDataUri || null,
    });

    const generated = await generateChatbotReply({
      settings,
      enabledTopics,
      context,
      prevBuyerNeeds: body.sessionNeeds || {},
      prevOrderDraft: body.sessionOrderDraft || null,
      transferReason: body.simulateTransferReason || null,
      transcriptText,
      latestCustomerText: message || '[Sent a photo]',
      imageDataUri: body.imageDataUri || null,
    });

    const customerSummary = context.customer
      ? `${context.customer.fullName || 'Customer'} (${context.customer.sukiTier || 'Regular'}${context.customer.stoveType ? ` • ${context.customer.stoveType}` : ''}${context.customer.familySize ? ` • ${context.customer.familySize}` : ''} • ${context.customer.orders.length} orders)`
      : null;

    const result: ChatbotSimulationResult = {
      topic: generated.topic,
      confidence: generated.confidence,
      shouldEscalate: generated.shouldEscalate,
      escalationReason: generated.escalationReason,
      aiReasoning: generated.aiReasoning,
      draftReply: generated.draftReply,
      buyerNeeds: generated.buyerNeeds,
      recommendedPicks: generated.recommendedPicks,
      orderDraft: generated.orderDraft,
      matchedProducts: context.matchedProducts,
      matchedFaqs: context.matchedFaqs,
      customerSummary,
      hasOverdueLayaway: Boolean(context.customer?.hasOverdueLayaway),
      detectedLifeNotes: generated.detectedLifeNotes,
    };

    return NextResponse.json(result);
  } catch (err) {
    const status = err instanceof ChatbotError ? err.status : 500;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status }
    );
  }
}
