import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

export const GEMINI_TEXT_MODEL = "gemini-4-hydrogen";
export const GEMINI_FALLBACK_TEXT_MODEL = "gemini-3.1-flash-lite";
export const GEMINI_EMBED_MODEL = "gemini-embedding-2";

function resolveGeminiApiKey(): string {
  return (
    process.env.GEMINI_API_KEY?.trim() ||
    process.env.GEMINI_API_KEY_?.trim() ||
    ""
  );
}

export function isGeminiConfigured(): boolean {
  return resolveGeminiApiKey().length > 0;
}

export function getGeminiClient(): GoogleGenAI {
  const apiKey = resolveGeminiApiKey();
  if (!apiKey) {
    throw new Error(
      "Переменная окружения GEMINI_API_KEY не задана."
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function isTransientOrOverloadError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes("429") ||
    msg.includes("503") ||
    msg.includes("500") ||
    msg.includes("RESOURCE_EXHAUSTED") ||
    msg.includes("UNAVAILABLE") ||
    msg.includes("ETIMEDOUT") ||
    msg.includes("high demand")
  );
}

function extractRetryDelayMs(err: unknown): number | null {
  const msg = err instanceof Error ? err.message : String(err);
  const m1 = msg.match(/Please retry in\s+([0-9]+(?:\.[0-9]+)?)s/i);
  if (m1) return Math.min(65_000, Math.ceil(Number(m1[1]) * 1000) + 750);
  const m2 = msg.match(/"retryDelay"\s*:\s*"(\d+)s"/i);
  if (m2) return Math.min(65_000, Number(m2[1]) * 1000 + 750);
  return null;
}

async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (!isTransientOrOverloadError(err) || attempt === maxAttempts - 1) {
        throw err;
      }
      const hintedDelay = extractRetryDelayMs(err);
      const waitMs = hintedDelay ?? 500 * Math.pow(2, attempt);
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
  throw lastError;
}

let primaryTextModelCooldownUntil = 0;

async function callWithTextModelFallback<T>(
  runner: (model: string, thinkingLevel: ThinkingLevel) => Promise<T>,
  requestedThinking: ThinkingLevel
): Promise<T> {
  const useFallbackDirectly = Date.now() < primaryTextModelCooldownUntil;
  if (!useFallbackDirectly) {
    try {
      return await withRetry(() => runner(GEMINI_TEXT_MODEL, requestedThinking), 2);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const shouldFallback =
        isTransientOrOverloadError(err) ||
        msg.includes("404") ||
        msg.includes("NOT_FOUND");
      if (!shouldFallback) {
        throw err;
      }
      primaryTextModelCooldownUntil = Date.now() + 180_000;
      console.warn(
        `Primary model ${GEMINI_TEXT_MODEL} unavailable (${msg.slice(0, 140)}), falling back to ${GEMINI_FALLBACK_TEXT_MODEL}`
      );
    }
  }
  const fallbackThinking =
    requestedThinking === ThinkingLevel.LOW ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW;
  return await withRetry(
    () => runner(GEMINI_FALLBACK_TEXT_MODEL, fallbackThinking),
    4
  );
}

export function formatGeminiErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes("503") || raw.includes("UNAVAILABLE") || raw.includes("high demand")) {
    return "Серверы Google Gemini сейчас временно перегружены (503). Пожалуйста, повторите запрос через 5–10 секунд.";
  }
  if (raw.includes("429") || raw.includes("RESOURCE_EXHAUSTED")) {
    return "Превышен временный лимит запросов бесплатного API-ключа (429). Подождите 15–30 секунд и повторите запрос.";
  }
  if (raw.includes("API_KEY_INVALID") || raw.includes("PERMISSION_DENIED") || raw.includes("403")) {
    return "API-ключ Gemini отклонён или недействителен. Проверьте значение GEMINI_API_KEY в настройках окружения.";
  }
  if (raw.includes("User location is not supported")) {
    return "Запрос к Gemini API отклонён по региону (IP сервера не поддерживается).";
  }
  return raw;
}

export async function embedTextsBatch(
  texts: string[],
  taskType: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY" = "RETRIEVAL_DOCUMENT"
): Promise<number[][]> {
  if (texts.length === 0) return [];
  const ai = getGeminiClient();
  const vectors: number[][] = [];
  const batchSize = 16;

  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize);
    const resp = await withRetry(
      () =>
        ai.models.embedContent({
          model: GEMINI_EMBED_MODEL,
          contents: batch.map((text) => ({ parts: [{ text }] })),
          config: {
            outputDimensionality: 768,
            taskType,
          },
        }),
      5
    );
    const embs = resp.embeddings ?? [];
    if (embs.length !== batch.length) {
      throw new Error(`Expected ${batch.length} embeddings from ${GEMINI_EMBED_MODEL}, got ${embs.length}`);
    }
    for (const item of embs) {
      vectors.push(item.values ?? []);
    }
  }
  return vectors;
}

export async function embedSingleQuery(query: string): Promise<number[]> {
  const result = await embedTextsBatch([query], "RETRIEVAL_QUERY");
  return result[0] ?? [];
}

export async function generateGroundedText(params: {
  systemInstruction: string;
  userPrompt: string;
  thinkingLevel?: ThinkingLevel.LOW | ThinkingLevel.MEDIUM | ThinkingLevel.HIGH;
}): Promise<string> {
  const ai = getGeminiClient();
  const resp = await callWithTextModelFallback(
    (model, thinkingLevel) =>
      ai.models.generateContent({
        model,
        contents: params.userPrompt,
        config: {
          systemInstruction: params.systemInstruction,
          thinkingConfig: { thinkingLevel },
        },
      }),
    params.thinkingLevel ?? ThinkingLevel.LOW
  );
  return (resp.text ?? "").trim();
}

export async function generateStructuredObject<T>(params: {
  systemInstruction: string;
  contents:
    | string
    | { parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> };
  responseSchema: Record<string, unknown>;
  thinkingLevel?: ThinkingLevel.LOW | ThinkingLevel.MEDIUM;
}): Promise<T> {
  const ai = getGeminiClient();
  const resp = await callWithTextModelFallback(
    (model, thinkingLevel) =>
      ai.models.generateContent({
        model,
        contents: params.contents,
        config: {
          systemInstruction: params.systemInstruction,
          responseMimeType: "application/json",
          responseSchema: params.responseSchema as never,
          thinkingConfig: { thinkingLevel },
        },
      }),
    params.thinkingLevel ?? ThinkingLevel.LOW
  );
  const raw = (resp.text ?? "{}").trim();
  return JSON.parse(raw) as T;
}

export { Type, ThinkingLevel };
