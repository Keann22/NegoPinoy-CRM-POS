export interface SplitPrompt {
  systemInstruction: string;
  userPrompt: string;
}

export interface GeminiUsageMetadata {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  cachedContentTokenCount?: number;
}

/** Logs implicit context-cache hits when Gemini returns `cachedContentTokenCount > 0`. */
export function logGeminiCacheHit(tag: string, usage?: GeminiUsageMetadata | null): void {
  const cached = usage?.cachedContentTokenCount ?? 0;
  if (cached > 0) {
    const prompt = usage?.promptTokenCount ?? 0;
    console.info(`[GeminiCache] ${tag}: cached=${cached}/${prompt} tokens`);
  }
}
