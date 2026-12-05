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
      await new Promise((r) => setTimeout(r, 500 * Math.pow(2, attempt)));
    }
  }
  throw lastError;
}

async function callWithTextModelFallback<T>(
  runner: (model: string, thinkingLevel: ThinkingLevel) => Promise<T>,
  requestedThinking: ThinkingLevel
): Promise<T> {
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
    console.warn(
      `Primary model ${GEMINI_TEXT_MODEL} unavailable (${msg.slice(0, 140)}), falling back to ${GEMINI_FALLBACK_TEXT_MODEL}`
    );
    const fallbackThinking =
      requestedThinking === ThinkingLevel.LOW ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW;
    return await withRetry(
      () => runner(GEMINI_FALLBACK_TEXT_MODEL, fallbackThinking),
      2
    );
  }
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

export const GEMINI_EMBEDDING_DIMENSION = 768;

export async function embedTextsBatch(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  const ai = getGeminiClient();
  const vectors: number[][] = [];
  const batchSize = 16;

  // Gemini Embedding 2 aggregates raw text/Part inputs. A list of Content
  // objects is the documented form for one independent embedding per item.
  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize);
    const contents = batch.map((text) => ({ parts: [{ text }] }));
    const resp = await withRetry(
      () => ai.models.embedContent({
        model: GEMINI_EMBED_MODEL,
        contents,
        config: { outputDimensionality: GEMINI_EMBEDDING_DIMENSION },
      }),
      3
    );
    const embeddings = resp.embeddings ?? [];
    if (embeddings.length !== batch.length) {
      throw new Error(`Gemini Embedding 2 expected ${batch.length} independent vectors, received ${embeddings.length}. Refusing to pair aggregated or incomplete vectors with document blocks.`);
    }
    for (const [index, embedding] of embeddings.entries()) {
      const values = embedding.values ?? [];
      if (values.length !== GEMINI_EMBEDDING_DIMENSION || values.some((value) => !Number.isFinite(value))) {
        throw new Error(`Gemini Embedding 2 returned invalid vector ${index} with dimension ${values.length}; expected ${GEMINI_EMBEDDING_DIMENSION}.`);
      }
      vectors.push(values);
    }
  }
  return vectors;
}

export async function embedSingleQuery(query: string): Promise<number[]> {
  const result = await embedTextsBatch([`task: search result | query: ${query}`]);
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
