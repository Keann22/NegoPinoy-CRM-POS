import type { SupabaseClient } from '@supabase/supabase-js';
import type { PastAnswerExample } from '@/types';
import { normalizeVector, toPgVector } from '@/lib/services/product-image-embedding-service';

/**
 * Library of past answers: what customers asked on Messenger and what sales replied
 * (`chatbot_past_answers`, built by scripts/build-chatbot-answer-library.ts). The chatbot
 * gets the most similar pairs as examples of what and how our team answers. Prices in
 * them are old; the prompt says to quote only catalog prices.
 */

export const PAST_ANSWER_DIM = 768;
const EMBED_MODEL = 'gemini-embedding-001';

/** Batch-embeds texts (max 100) as 768-dim normalized vectors; null where it failed. */
export async function embedPastAnswerTexts(
  texts: string[],
  taskType: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY' = 'RETRIEVAL_DOCUMENT'
): Promise<Array<number[] | null>> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !texts.length) return texts.map(() => null);

  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${EMBED_MODEL}:batchEmbedContents?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requests: texts.map((t) => ({
            model: `models/${EMBED_MODEL}`,
            content: { parts: [{ text: t.slice(0, 2000) || '.' }] },
            taskType,
            outputDimensionality: PAST_ANSWER_DIM,
          })),
        }),
      }
    );
    if (res.ok) {
      const json = (await res.json()) as { embeddings?: Array<{ values?: number[] }> };
      return texts.map((_, i) => {
        const v = json.embeddings?.[i]?.values;
        return Array.isArray(v) && v.length === PAST_ANSWER_DIM ? normalizeVector(v) : null;
      });
    }
    if (![429, 500, 502, 503, 504].includes(res.status)) break;
    await new Promise((r) => setTimeout(r, 2000 * (attempt + 1) ** 2));
  }
  return texts.map(() => null);
}

/**
 * Finds the past exchanges most similar to the customer's message. One per distinct
 * answer, so a template sent 3,000 times shows once. Never throws: no examples on error.
 *
 * `excludePsid` leaves out that customer's own chats (used by the replay test so the
 * chatbot can't read the real reply it is graded against).
 */
export async function searchPastAnswers(
  supabase: SupabaseClient,
  queryText: string,
  opts: {
    limit?: number;
    excludePsid?: string | null;
    minSimilarity?: number;
    precomputedEmbedding?: number[] | null;
  } = {}
): Promise<PastAnswerExample[]> {
  const limit = opts.limit ?? 4;
  const minSimilarity = opts.minSimilarity ?? 0.62;
  if (!queryText.trim()) return [];
  try {
    let vec: number[] | null;
    if (opts.precomputedEmbedding !== undefined) {
      if (!opts.precomputedEmbedding || opts.precomputedEmbedding.length < PAST_ANSWER_DIM) return [];
      vec =
        opts.precomputedEmbedding.length === PAST_ANSWER_DIM
          ? opts.precomputedEmbedding
          : normalizeVector(opts.precomputedEmbedding.slice(0, PAST_ANSWER_DIM));
    } else {
      [vec] = await embedPastAnswerTexts([queryText], 'RETRIEVAL_QUERY');
    }
    if (!vec) return [];
    const { data, error } = await supabase.rpc('match_chatbot_past_answers', {
      query_embedding: toPgVector(vec),
      match_count: limit * 4,
      exclude_psid: opts.excludePsid ?? null,
    });
    if (error) throw error;

    const seenAnswers = new Set<string>();
    const out: PastAnswerExample[] = [];
    for (const r of (data ?? []) as Array<Record<string, unknown>>) {
      const similarity = Number(r.similarity ?? 0);
      const answerHash = String(r.answer_hash);
      if (similarity < minSimilarity || seenAnswers.has(answerHash)) continue;
      seenAnswers.add(answerHash);
      out.push({
        id: String(r.id),
        question: String(r.question),
        answer: String(r.answer),
        answeredAt: String(r.answered_at),
        answerUses: Number(r.answer_uses ?? 1),
        similarity,
      });
      if (out.length >= limit) break;
    }
    return out;
  } catch (err) {
    console.warn('[ChatbotPastAnswers] search skipped:', err);
    return [];
  }
}
