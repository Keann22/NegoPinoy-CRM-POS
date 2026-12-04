/**
 * Optional Google Colab (Ollama + cloudflared) LLM router for local testing,
 * benchmarks, and replays. When `COLAB_LLM_URL` is set, callers route here
 * instead of spending `GEMINI_API_KEY` credits.
 */

export interface ColabLlmConfig {
  baseUrl: string;
  model: string;
}

export function getColabLlmConfig(): ColabLlmConfig | null {
  const raw = process.env.COLAB_LLM_URL?.trim();
  if (!raw) return null;
  return {
    baseUrl: raw.replace(/\/+$/, ''),
    model: process.env.COLAB_LLM_MODEL?.trim() || 'qwen2.5:7b',
  };
}

export function isColabLlmEnabled(): boolean {
  return getColabLlmConfig() !== null;
}

export interface ColabChatJsonOptions {
  promptText: string;
  inlineImageBase64?: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
}

async function postOllamaChat(
  cfg: ColabLlmConfig,
  opts: ColabChatJsonOptions,
  includeImage: boolean
): Promise<Response> {
  const ctrl = new AbortController();
  // Big models (qwen2.5:32b / 72b) need ~40-60 s for a long chatbot reply, plus time waiting in
  // Ollama's queue, so 60 s aborted most calls. Default 3 min; COLAB_LLM_TIMEOUT_MS overrides.
  const timeoutMs = opts.timeoutMs ?? (Number(process.env.COLAB_LLM_TIMEOUT_MS) || 180_000);
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(`${cfg.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: ctrl.signal,
      body: JSON.stringify({
        model: cfg.model,
        stream: false,
        format: 'json',
        messages: [
          {
            role: 'user',
            content: opts.promptText,
            ...(includeImage && opts.inlineImageBase64 ? { images: [opts.inlineImageBase64] } : {}),
          },
        ],
        options: {
          temperature: opts.temperature ?? 0.15,
          num_predict: Math.min(opts.maxTokens ?? 1024, 1024),
          num_ctx: 8192,
        },
      }),
    });
  } finally {
    clearTimeout(timer);
  }
}

const nonVisionModels = new Set<string>();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function postWithRetry(cfg: ColabLlmConfig, opts: ColabChatJsonOptions, includeImage: boolean): Promise<Response> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await postOllamaChat(cfg, opts, includeImage);
    } catch (err) {
      const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err);
      if (attempt < 2 && /fetch|abort|timeout|ECONNRESET/i.test(msg)) {
        await sleep(1000);
        continue;
      }
      throw err;
    }
  }
  throw new Error('Colab Ollama request exhausted retries.');
}

/** Sends a JSON-formatted chat request to the Colab Ollama endpoint. */
export async function callColabChatJson(opts: ColabChatJsonOptions): Promise<string> {
  const cfg = getColabLlmConfig();
  if (!cfg) throw new Error('COLAB_LLM_URL is not configured.');

  const sendImage = Boolean(opts.inlineImageBase64) && !nonVisionModels.has(cfg.model);
  let res = await postWithRetry(cfg, opts, sendImage);
  if (!res.ok && res.status === 400 && sendImage) {
    // Text-only models (e.g. qwen2.5:7b) reject image payloads; fall back to text-only prompt.
    const errText = await res.text().catch(() => '');
    if (/vision|image|multimodal|support/i.test(errText)) {
      nonVisionModels.add(cfg.model);
      res = await postWithRetry(cfg, opts, false);
    } else {
      throw new Error(`Colab Ollama error (${res.status}): ${errText.slice(0, 180)}`);
    }
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Colab Ollama error (${res.status}): ${errText.slice(0, 180)}`);
  }

  const json = (await res.json()) as { message?: { content?: string } };
  const text = json?.message?.content?.trim();
  if (!text) throw new Error('Colab Ollama returned an empty response.');
  return text;
}

/**
 * Prevents accidental bulk `GEMINI_API_KEY` runs in CLI scripts when `COLAB_LLM_URL`
 * is not set. Pass `--confirm-gemini` to override for final verification.
 */
export function assertBulkLlmAllowed(opts: {
  scriptName: string;
  callCount: number;
  maxFreeGeminiCalls?: number;
  argv?: string[];
}): void {
  const cfg = getColabLlmConfig();
  if (cfg) {
    console.log(`[Colab] Routing ~${opts.callCount} calls to ${cfg.baseUrl} (${cfg.model}) — $0 GCP credits.`);
    return;
  }
  const threshold = opts.maxFreeGeminiCalls ?? 20;
  const argv = opts.argv ?? process.argv;
  if (opts.callCount > threshold && !argv.includes('--confirm-gemini')) {
    throw new Error(
      `[Cost Guard] ${opts.scriptName} would make ~${opts.callCount} GEMINI_API_KEY calls (limit without confirmation: ${threshold}).\n` +
        `Set COLAB_LLM_URL in .env.local to use Colab, reduce sample size to <=${threshold}, or pass --confirm-gemini.`
    );
  }
}
