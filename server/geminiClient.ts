import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

export const GEMINI_TEXT_MODEL = "gemini-4-hydrogen";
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

async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient =
        msg.includes("429") ||
        msg.includes("503") ||
        msg.includes("RESOURCE_EXHAUSTED") ||
        msg.includes("UNAVAILABLE") ||
        msg.includes("ETIMEDOUT");
      if (!isTransient || attempt === maxAttempts - 1) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 600 * Math.pow(2, attempt)));
    }
  }
  throw lastError;
}

export async function embedTextsBatch(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  const ai = getGeminiClient();
  const vectors: number[][] = [];
  const batchSize = 16;

  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize);
    const resp = await withRetry(() =>
      ai.models.embedContent({
        model: GEMINI_EMBED_MODEL,
        contents: batch,
      })
    );
    const embs = resp.embeddings ?? [];
    for (const item of embs) {
      vectors.push(item.values ?? []);
    }
  }
  return vectors;
}

export async function embedSingleQuery(query: string): Promise<number[]> {
  const result = await embedTextsBatch([query]);
  return result[0] ?? [];
}

export async function generateGroundedText(params: {
  systemInstruction: string;
  userPrompt: string;
  thinkingLevel?: ThinkingLevel.LOW | ThinkingLevel.MEDIUM | ThinkingLevel.HIGH;
}): Promise<string> {
  const ai = getGeminiClient();
  const resp = await withRetry(() =>
    ai.models.generateContent({
      model: GEMINI_TEXT_MODEL,
      contents: params.userPrompt,
      config: {
        systemInstruction: params.systemInstruction,
        thinkingConfig: {
          thinkingLevel: params.thinkingLevel ?? ThinkingLevel.LOW,
        },
      },
    })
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
  const resp = await withRetry(() =>
    ai.models.generateContent({
      model: GEMINI_TEXT_MODEL,
      contents: params.contents,
      config: {
        systemInstruction: params.systemInstruction,
        responseMimeType: "application/json",
        responseSchema: params.responseSchema as never,
        thinkingConfig: {
          thinkingLevel: params.thinkingLevel ?? ThinkingLevel.LOW,
        },
      },
    })
  );
  const raw = (resp.text ?? "{}").trim();
  return JSON.parse(raw) as T;
}

export { Type, ThinkingLevel };
