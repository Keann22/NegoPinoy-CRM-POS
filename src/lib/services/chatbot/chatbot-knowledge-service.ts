import type { SupabaseClient } from '@supabase/supabase-js';
import type { GoldKnowledgeItem, MatchedFaqItem, PendingFaqItem } from '@/types';
import { normalizeVector, toPgVector } from '@/lib/services/product-image-embedding-service';

export class ChatbotError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

const KNOWLEDGE_DIM = 3072;

/**
 * Generates a normalized 3072-dim text embedding matching `gold_standard_knowledge.embedding` (`vector(3072)`).
 * Returns null if credits are depleted or embedding fails so keyword fallback can still work.
 */
export async function embedKnowledgeText(
  text: string,
  taskType: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY' = 'RETRIEVAL_QUERY'
): Promise<number[] | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !text.trim()) return null;

  const models = ['gemini-embedding-001', 'gemini-embedding-2-preview'];
  for (const model of models) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:embedContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: `models/${model}`,
            content: { parts: [{ text: text.slice(0, 4000) }] },
            taskType,
            outputDimensionality: KNOWLEDGE_DIM,
          }),
        }
      );
      if (res.status === 402) throw new ChatbotError('Gemini prepayment credits depleted (HTTP 402).', 402);
      if (!res.ok) continue;
      const json = (await res.json()) as { embedding?: { values?: number[] } };
      const vals = json?.embedding?.values;
      if (Array.isArray(vals) && vals.length === KNOWLEDGE_DIM) {
        return normalizeVector(vals);
      }
    } catch (err) {
      if (err instanceof ChatbotError) throw err;
    }
  }
  return null;
}

/**
 * Searches verified FAQs via `match_knowledge` vector RPC AND keyword fallback
 * (ensuring existing rows whose `embedding` is still NULL are still found).
 */
export async function searchVerifiedFaqs(
  supabase: SupabaseClient,
  queryText: string,
  limit = 4
): Promise<MatchedFaqItem[]> {
  const byId = new Map<string, MatchedFaqItem>();

  try {
    const vec = await embedKnowledgeText(queryText, 'RETRIEVAL_QUERY');
    if (vec) {
      const { data } = await supabase.rpc('match_knowledge', {
        query_embedding: toPgVector(vec),
        match_count: limit,
        match_threshold: 0.58,
      });
      for (const row of (data as Array<{ id: string; question: string; answer: string; similarity: number }>) || []) {
        byId.set(String(row.id), {
          id: String(row.id),
          question: String(row.question),
          answer: String(row.answer),
          similarity: Number(row.similarity || 0),
        });
      }
    }
  } catch (err) {
    if (err instanceof ChatbotError && err.status === 402) throw err;
    console.warn('[ChatbotKnowledge] Vector search skipped:', err);
  }

  // Keyword fallback across verified FAQs (covers NULL embeddings or low-threshold queries).
  const words = queryText
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3)
    .slice(0, 6);

  const { data: allVerified } = await supabase
    .from('gold_standard_knowledge')
    .select('id, question, answer')
    .eq('is_verified', true)
    .limit(100);

  for (const row of allVerified || []) {
    const id = String(row.id);
    if (byId.has(id)) continue;
    const hay = `${row.question || ''} ${row.answer || ''}`.toLowerCase();
    const hits = words.filter((w) => hay.includes(w)).length;
    if (hits >= 1) {
      byId.set(id, {
        id,
        question: String(row.question || ''),
        answer: String(row.answer || ''),
        similarity: Math.min(0.89, 0.55 + hits * 0.1),
      });
    }
  }

  return Array.from(byId.values())
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, limit);
}

export async function listKnowledgeData(
  supabase: SupabaseClient
): Promise<{ verified: GoldKnowledgeItem[]; pending: PendingFaqItem[] }> {
  const [verifiedRes, pendingRes] = await Promise.all([
    supabase.from('gold_standard_knowledge').select('id, question, answer, is_verified, embedding').limit(200),
    supabase
      .from('pending_faqs')
      .select('id, suggested_question, suggested_answer, status, created_at')
      .eq('status', 'pending')
      .order('created_at', { ascending: false })
      .limit(200),
  ]);
  if (verifiedRes.error) throw verifiedRes.error;
  if (pendingRes.error) throw pendingRes.error;

  return {
    verified: (verifiedRes.data || []).map((r) => ({
      id: String(r.id),
      question: String(r.question || ''),
      answer: String(r.answer || ''),
      isVerified: Boolean(r.is_verified),
      hasEmbedding: Boolean(r.embedding),
    })),
    pending: (pendingRes.data || []).map((r) => ({
      id: String(r.id),
      suggestedQuestion: String(r.suggested_question || ''),
      suggestedAnswer: String(r.suggested_answer || ''),
      status: String(r.status || 'pending'),
      createdAt: String(r.created_at),
    })),
  };
}

export async function saveVerifiedFaq(
  supabase: SupabaseClient,
  input: { id?: string | null; pendingId?: string | null; question: string; answer: string }
): Promise<GoldKnowledgeItem> {
  const q = input.question.trim();
  const a = input.answer.trim();
  if (!q || !a) throw new ChatbotError('Question and answer are required.');

  const vec = await embedKnowledgeText(`${q}\n${a}`, 'RETRIEVAL_DOCUMENT').catch(() => null);
  const payload = {
    question: q,
    answer: a,
    content: `${q}\n${a}`,
    is_verified: true,
    embedding: vec ? toPgVector(vec) : null,
  };

  let savedRow: Record<string, unknown>;
  if (input.id) {
    const { data, error } = await supabase
      .from('gold_standard_knowledge')
      .update(payload)
      .eq('id', input.id)
      .select('id, question, answer, is_verified, embedding')
      .single();
    if (error) throw error;
    savedRow = data as Record<string, unknown>;
  } else {
    const { data, error } = await supabase
      .from('gold_standard_knowledge')
      .insert(payload)
      .select('id, question, answer, is_verified, embedding')
      .single();
    if (error) throw error;
    savedRow = data as Record<string, unknown>;
  }

  if (input.pendingId) {
    await supabase.from('pending_faqs').update({ status: 'verified' }).eq('id', input.pendingId);
  }

  return {
    id: String(savedRow.id),
    question: String(savedRow.question),
    answer: String(savedRow.answer),
    isVerified: Boolean(savedRow.is_verified),
    hasEmbedding: Boolean(savedRow.embedding),
  };
}

export async function dismissPendingFaq(supabase: SupabaseClient, pendingId: string): Promise<void> {
  const { error } = await supabase.from('pending_faqs').update({ status: 'dismissed' }).eq('id', pendingId);
  if (error) throw error;
}

export async function deleteVerifiedFaq(supabase: SupabaseClient, id: string): Promise<void> {
  const { error } = await supabase.from('gold_standard_knowledge').delete().eq('id', id);
  if (error) throw error;
}

export const CORE_STORE_FAQS: Array<{ question: string; answer: string }> = [
  {
    question: 'Ano po ang official GCash numbers ninyo?',
    answer: 'Ito lang po ang official GCash accounts ng Negosyanteng Pinoy: 0917 186 9554 (Keneth Ornos) at 0923 290 2128 (Danna Ornos). Huwag po magsend sa ibang number, at pakisend po ng screenshot ng receipt pagkatapos magbayad para ma-verify agad.',
  },
  {
    question: 'Paano po ang Lay-away o Hulugan?',
    answer: 'Sa Lay-away po, 20% down payment lang ang kailangan para ma-reserve ang item. Pagkatapos, kayo na po ang bahala kung kailan at magkano ang huhulugan, walang interes — ipapadala po namin ang items kapag fully paid na. Paalala po: no cancellation at non-refundable ang lay-away.',
  },
  {
    question: 'Pwede po ba ang Cash on Delivery (COD) at gaano katagal ang delivery?',
    answer: 'Opo, pwede ang COD nationwide via SPX Express! Metro Manila delivery ay usually 2-3 days, at Provincial ay 4-7 days. Paalala lang po na may "No Open Parcel" policy ang courier bago magbayad.',
  },
  {
    question: 'Paano po ang Bus Shipping at sino ang nagbabayad ng shipping fee?',
    answer: 'Para sa malalaking orders o rush provincial delivery, pwede po ang Bus Shipping (Victory Liner, Five Star, Partas, Florida, etc.). Kailangan po ay bayad muna ang items bago ipadala dahil walang COD sa bus, at ang actual terminal shipping fee ay ise-send namin sa inyo pagkabook.',
  },
  {
    question: 'Ano ang requirements kung mag-aapply ng Installment?',
    answer: 'Para sa Installment plan, kailangan lang po i-fill out ang form (Complete Name, Contact Number, Complete Address, FB Account, Birthday, Gmail, plus 2 Character References) at magsend ng photo ng valid ID.',
  },
  // 2026-12-01, from sales' standard replies in the answer library (shipping fee 256x, warranty).
  {
    question: 'Magkano ang shipping fee?',
    answer: 'System generated po ang shipping fee ng courier, kaya makikita po ang exact amount pagka-book ng order ninyo (depende sa location at laki ng item). COD nationwide po, at sa rider na po babayaran ang shipping fee pagdating ng order.',
  },
  {
    question: 'May warranty po ba ang mga items?',
    answer: 'Opo, may 7 days replacement warranty po. Kung may sira o depekto pagdating, kunan lang po ng photo o video at i-message agad sa amin para maayos po namin.',
  },
  // Owner approved 2026-11-30; repeat-installment cash-price rule confirmed 2026-12-19.
  {
    question: 'Paano po ang Installment? Magkano ang down payment at ilang buwan?',
    answer: 'Sa Installment po, makukuha niyo agad ang item. Sa 1st installment, may sariling installment price po ang bawat item (medyo mas mataas sa cash price). Kapag naka-avail at fully paid na po ang inyong unang installment, sa 2nd o susunod ninyong installment ay cash price na po (0% interest / walang tubo — hindi pa po kabilang ang dating COD o Lay-away order). Lahat po ng installment (1st man o 2nd+) ay may half (50%) down payment via COD pagdating ng items, at ang natitirang balance ay huhulugan monthly sa loob ng 3 buwan via GCash. Halimbawa (1st installment): installment price ₱6,500 → ₱3,250 down payment (COD), tapos mga ₱1,085 kada buwan for 3 months. Kailangan lang po munang ipasa ang installment requirements (complete details, 2 character references, valid ID).',
  },
  {
    question: 'Sa susunod o 2nd installment po ba, walang interest na at same na sa cash price? Lahat po ba ng installment may down payment?',
    answer: 'Opo! Sa unang installment lang po may maliit na interest (installment price). Kapag naka-avail at fully paid na po ang inyong unang installment, sa susunod (2nd+) ninyong installment ay cash price na po (0% interest / walang tubo). Paalala lang po na hindi pa kabilang ang dating COD o Lay-away order — kailangan pong matapos muna ang unang installment. At opo, lahat po ng installment (1st man o 2nd+) ay may 50% down payment (COD pagdating ng parcel), tapos ang natitirang kalahati ay huhulugan monthly sa loob ng 3 buwan via GCash.',
  },
  // From the staff's own order-confirmation message (2026-11-30): May test FAQs said
  // "pwede buksan bago bayaran", which is wrong.
  {
    question: 'Pwede po bang buksan muna ang parcel bago magbayad?',
    answer: 'Pasensya na po, hindi po pwede: "Strictly No Payment, No Unboxing" po ang policy ng courier, kaya bayaran muna po ang rider bago buksan. Kung may sira o kulang pagbukas, kunan po ng photo o video at i-message agad sa amin para maayos po namin.',
  },
  {
    question: 'Anong oras po ang office hours ninyo?',
    answer: 'Monday to Saturday po ang office hours namin, 8am-5pm. Pwede po kayong mag-message anytime; sasagutin po namin pagbalik ng office hours.',
  },
];

export async function seedDefaultStoreFaqs(supabase: SupabaseClient): Promise<{ inserted: number; updatedEmbeddings: number }> {
  const { data: existing } = await supabase.from('gold_standard_knowledge').select('id, question, answer, embedding');
  const existingMap = new Map((existing || []).map((r) => [String(r.question).trim().toLowerCase(), r]));

  let inserted = 0;
  let updatedEmbeddings = 0;

  for (const faq of CORE_STORE_FAQS) {
    const match = existingMap.get(faq.question.toLowerCase());
    if (!match) {
      await saveVerifiedFaq(supabase, faq);
      inserted++;
    } else if (!match.embedding) {
      await saveVerifiedFaq(supabase, { id: String(match.id), question: String(match.question), answer: String(match.answer) });
      updatedEmbeddings++;
    }
  }

  // Also backfill NULL embeddings on the initial existing rows so vector search finds them.
  for (const row of existing || []) {
    if (!row.embedding) {
      const vec = await embedKnowledgeText(`${row.question}\n${row.answer}`, 'RETRIEVAL_DOCUMENT').catch(() => null);
      if (vec) {
        await supabase.from('gold_standard_knowledge').update({ embedding: toPgVector(vec) }).eq('id', row.id);
        updatedEmbeddings++;
      }
    }
  }

  return { inserted, updatedEmbeddings };
}
