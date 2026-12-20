import type { SupabaseClient } from '@supabase/supabase-js';
import type { GoldKnowledgeItem, MatchedFaqItem, PendingFaqItem } from '@/types';
import { normalizeVector, toPgVector } from '@/lib/services/product-image-embedding-service';
import { CORE_STORE_FAQS, scoreFaqKeywordMatch } from './chatbot-core-faqs';

export { CORE_STORE_FAQS };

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

  // Keyword & intent fallback across verified FAQs (covers NULL embeddings or low-threshold queries).
  const { data: allVerified } = await supabase
    .from('gold_standard_knowledge')
    .select('id, question, answer')
    .eq('is_verified', true)
    .limit(150);

  for (const row of allVerified || []) {
    const id = String(row.id);
    const question = String(row.question || '');
    const answer = String(row.answer || '');
    const score = scoreFaqKeywordMatch(queryText, { question, answer });
    if (score < 0.58) continue;

    const existing = byId.get(id);
    if (existing) {
      existing.similarity = Math.max(existing.similarity, score);
    } else {
      byId.set(id, { id, question, answer, similarity: score });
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
