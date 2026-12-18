import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

export const GEMINI_TEXT_MODEL = "gemini-4-hydrogen";
export const GEMINI_FALLBACK_TEXT_MODEL = "gemini-3.5-flash-lite";
export const GEMINI_EMBED_MODEL = "gemini-embedding-2";

export const SUPPORTED_TEXT_MODELS = [
  GEMINI_TEXT_MODEL,
  GEMINI_FALLBACK_TEXT_MODEL,
] as const;

export type GeminiErrorKind =
  | "daily_quota_exhausted"
  | "rate_limit_rpm"
  | "transient_overload"
  | "model_not_found"
  | "auth_or_permission"
  | "other";

export interface GeminiTextResult {
  text: string;
  model: string;
  requestedModel: string;
  usedFallback: boolean;
  fallbackReason: GeminiErrorKind | null;
  retryCount: number;
}

export interface GeminiStructuredResult<T> {
  data: T;
  model: string;
  requestedModel: string;
  usedFallback: boolean;
  fallbackReason: GeminiErrorKind | null;
  retryCount: number;
}

function resolveGeminiApiKey(): string {
  return (
    process.env.GEMINI_API_KEY?.trim() ||
    process.env.GEMINI_API_KEY_?.trim() ||
    ""
  );
}

export function resolveConfiguredTextModel(override?: string): string {
  const candidate = (override ?? process.env.GEMINI_TEXT_MODEL ?? "").trim();
  if (
    candidate === GEMINI_TEXT_MODEL ||
    candidate === GEMINI_FALLBACK_TEXT_MODEL
  ) {
    return candidate;
  }
  return GEMINI_TEXT_MODEL;
}

export function isModelFallbackEnabled(explicitAllow?: boolean): boolean {
  if (typeof explicitAllow === "boolean") return explicitAllow;
  return process.env.DISABLE_MODEL_FALLBACK !== "1";
}

export function isGeminiConfigured(): boolean {
  return resolveGeminiApiKey().length > 0;
}

export function getGeminiClient(): GoogleGenAI {
  const apiKey = resolveGeminiApiKey();
  if (!apiKey) {
    throw new Error("Переменная окружения GEMINI_API_KEY не задана.");
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: 45_000,
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function extractHttpStatus(err: unknown): number | null {
  if (err && typeof err === "object") {
    const rec = err as { status?: unknown; statusCode?: unknown; code?: unknown };
    for (const candidate of [rec.status, rec.statusCode, rec.code]) {
      if (typeof candidate === "number" && candidate >= 100 && candidate <= 599) {
        return candidate;
      }
      if (typeof candidate === "string" && /^\d{3}$/.test(candidate)) {
        return Number(candidate);
      }
    }
  }
  const msg = err instanceof Error ? err.message : String(err);
  const m = msg.match(/\b(400|401|403|404|429|500|502|503|504)\b/);
  return m ? Number(m[1]) : null;
}

export function classifyGeminiError(err: unknown): GeminiErrorKind {
  const msg = err instanceof Error ? err.message : String(err);
  const status = extractHttpStatus(err);

  if (
    status === 401 ||
    status === 403 ||
    /API_KEY_INVALID|PERMISSION_DENIED/i.test(msg)
  ) {
    return "auth_or_permission";
  }
  if (
    /GenerateRequestsPerDay|PerDay|per day|daily quota|limit:\s*0\b/i.test(msg)
  ) {
    return "daily_quota_exhausted";
  }
  if (status === 404 || /NOT_FOUND/i.test(msg)) {
    return "model_not_found";
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|rate limit|quota/i.test(msg)) {
    return "rate_limit_rpm";
  }
  if (
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    /DEADLINE_EXCEEDED|UNAVAILABLE|ETIMEDOUT|AbortError|timed out|timeout|high demand|overloaded/i.test(
      msg
    )
  ) {
    return "transient_overload";
  }
  return "other";
}

function isRetryableKind(kind: GeminiErrorKind): boolean {
  return kind === "rate_limit_rpm" || kind === "transient_overload";
}

function extractRetryDelayMs(err: unknown): number | null {
  const msg = err instanceof Error ? err.message : String(err);
  const m1 = msg.match(/Please retry in\s+([0-9]+(?:\.[0-9]+)?)s/i);
  if (m1) return Math.min(65_000, Math.ceil(Number(m1[1]) * 1000) + 1000);
  const m2 = msg.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i);
  if (m2) return Math.min(65_000, Math.ceil(Number(m2[1]) * 1000) + 1000);
  return null;
}

async function withRetryDetailed<T>(
  fn: () => Promise<T>,
  maxAttempts: number,
  label: string
): Promise<{ value: T; retryCount: number }> {
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const value = await fn();
      return { value, retryCount: attempt };
    } catch (err) {
      lastError = err;
      const kind = classifyGeminiError(err);
      if (!isRetryableKind(kind) || attempt === maxAttempts - 1) {
        throw err;
      }
      const hintedDelay = extractRetryDelayMs(err);
      const baseWait = kind === "rate_limit_rpm" ? 4_000 : 1_500;
      const waitMs = Math.min(65_000, hintedDelay ?? baseWait * Math.pow(2, attempt));
      const reason =
        err instanceof Error ? err.message.slice(0, 140) : String(err).slice(0, 140);
      console.warn(
        `[geminiClient] ${label} ${kind} (${reason}); waiting ${waitMs}ms before retry ${attempt + 2}/${maxAttempts}`
      );
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
  throw lastError;
}

// Cooldown only when a model returned 404 or daily quota exhaustion (NOT on single transient RPM 429)
const modelUnavailableUntil = new Map<string, { until: number; reason: GeminiErrorKind }>();

export function resetModelCooldowns(): void {
  modelUnavailableUntil.clear();
}

function normalizeThinkingLevelForModel(
  model: string,
  requestedThinking: ThinkingLevel
): ThinkingLevel {
  if (model === GEMINI_FALLBACK_TEXT_MODEL) {
    return requestedThinking === ThinkingLevel.LOW
      ? ThinkingLevel.MINIMAL
      : ThinkingLevel.LOW;
  }
  return requestedThinking;
}

async function callWithTextModelFallbackDetailed<T>(
  runner: (model: string, thinkingLevel: ThinkingLevel) => Promise<T>,
  requestedThinking: ThinkingLevel,
  options: { model?: string; allowFallback?: boolean; maxPrimaryAttempts?: number } = {}
): Promise<{
  value: T;
  model: string;
  requestedModel: string;
  usedFallback: boolean;
  fallbackReason: GeminiErrorKind | null;
  retryCount: number;
}> {
  const requestedModel = resolveConfiguredTextModel(options.model);
  const allowFallback = isModelFallbackEnabled(options.allowFallback);
  const maxPrimaryAttempts = options.maxPrimaryAttempts ?? 3;
  const fallbackModel =
    requestedModel === GEMINI_TEXT_MODEL
      ? GEMINI_FALLBACK_TEXT_MODEL
      : GEMINI_TEXT_MODEL;

  const cooldown = modelUnavailableUntil.get(requestedModel);
  const primaryInCooldown =
    allowFallback && cooldown !== undefined && Date.now() < cooldown.until;

  if (!primaryInCooldown) {
    try {
      const result = await withRetryDetailed(
        () =>
          runner(
            requestedModel,
            normalizeThinkingLevelForModel(requestedModel, requestedThinking)
          ),
        maxPrimaryAttempts,
        requestedModel
      );
      return {
        value: result.value,
        model: requestedModel,
        requestedModel,
        usedFallback: false,
        fallbackReason: null,
        retryCount: result.retryCount,
      };
    } catch (err) {
      const kind = classifyGeminiError(err);
      const canFallback =
        allowFallback &&
        (kind === "daily_quota_exhausted" ||
          kind === "model_not_found" ||
          kind === "transient_overload" ||
          kind === "rate_limit_rpm");

      if (!canFallback) {
        throw err;
      }

      // Only place primary in cooldown for hard unavailability (404 or daily quota), never transient RPM 429
      if (kind === "daily_quota_exhausted" || kind === "model_not_found") {
        modelUnavailableUntil.set(requestedModel, {
          until: Date.now() + 600_000,
          reason: kind,
        });
      }

      const msg = err instanceof Error ? err.message : String(err);
      console.warn(
        `[geminiClient] Primary model ${requestedModel} failed (${kind}: ${msg.slice(0, 140)}); falling back to ${fallbackModel}`
      );
      const fallbackResult = await withRetryDetailed(
        () =>
          runner(
            fallbackModel,
            normalizeThinkingLevelForModel(fallbackModel, requestedThinking)
          ),
        3,
        fallbackModel
      );
      return {
        value: fallbackResult.value,
        model: fallbackModel,
        requestedModel,
        usedFallback: true,
        fallbackReason: kind,
        retryCount: maxPrimaryAttempts + fallbackResult.retryCount,
      };
    }
  }

  const fallbackResult = await withRetryDetailed(
    () =>
      runner(
        fallbackModel,
        normalizeThinkingLevelForModel(fallbackModel, requestedThinking)
      ),
    3,
    fallbackModel
  );
  return {
    value: fallbackResult.value,
    model: fallbackModel,
    requestedModel,
    usedFallback: true,
    fallbackReason: cooldown?.reason ?? "daily_quota_exhausted",
    retryCount: fallbackResult.retryCount,
  };
}

export function formatGeminiErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const kind = classifyGeminiError(err);
  if (kind === "daily_quota_exhausted") {
    return "Исчерпана дневная квота Gemini API для выбранной модели (PerDay / limit: 0). Дождитесь сброса лимита или используйте другой тариф/модель.";
  }
  if (kind === "transient_overload") {
    return "Серверы Google Gemini сейчас временно перегружены (503/504). Пожалуйста, повторите запрос через 5–10 секунд.";
  }
  if (kind === "rate_limit_rpm") {
    return "Превышен временный лимит запросов в минуту (429). Подождите 15–30 секунд и повторите запрос.";
  }
  if (kind === "auth_or_permission") {
    return "API-ключ Gemini отклонён или недействителен. Проверьте значение GEMINI_API_KEY в настройках окружения.";
  }
  if (kind === "model_not_found") {
    return "Запрошенная модель Gemini недоступна (404 NOT_FOUND). Проверьте конфигурацию GEMINI_TEXT_MODEL.";
  }
  if (raw.includes("User location is not supported")) {
    return "Запрос к Gemini API отклонён по региону (IP сервера не поддерживается).";
  }
  return raw;
}

let embedDailyQuotaExhausted = false;

export async function embedTextsBatch(
  texts: string[],
  taskType: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY" = "RETRIEVAL_DOCUMENT"
): Promise<number[][]> {
  if (texts.length === 0) return [];
  if (embedDailyQuotaExhausted) {
    throw new Error("Gemini Embedding 2 daily quota exhausted for this session.");
  }
  const ai = getGeminiClient();
  const vectors: number[][] = [];
  const batchSize = 16;

  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize);
    let resp;
    try {
      const result = await withRetryDetailed(
        () =>
          ai.models.embedContent({
            model: GEMINI_EMBED_MODEL,
            contents: batch.map((text) => ({ parts: [{ text }] })),
            config: {
              outputDimensionality: 768,
              taskType,
            },
          }),
        4,
        GEMINI_EMBED_MODEL
      );
      resp = result.value;
    } catch (err) {
      if (classifyGeminiError(err) === "daily_quota_exhausted") {
        embedDailyQuotaExhausted = true;
      }
      throw err;
    }
    const embs = resp.embeddings ?? [];
    if (embs.length !== batch.length) {
      throw new Error(
        `Expected ${batch.length} embeddings from ${GEMINI_EMBED_MODEL}, got ${embs.length}`
      );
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

export async function generateGroundedTextDetailed(params: {
  systemInstruction: string;
  userPrompt: string;
  thinkingLevel?: ThinkingLevel.LOW | ThinkingLevel.MEDIUM | ThinkingLevel.HIGH;
  model?: string;
  allowFallback?: boolean;
  maxPrimaryAttempts?: number;
}): Promise<GeminiTextResult> {
  const ai = getGeminiClient();
  const res = await callWithTextModelFallbackDetailed(
    (model, thinkingLevel) =>
      ai.models.generateContent({
        model,
        contents: params.userPrompt,
        config: {
          systemInstruction: params.systemInstruction,
          thinkingConfig: { thinkingLevel },
        },
      }),
    params.thinkingLevel ?? ThinkingLevel.LOW,
    {
      model: params.model,
      allowFallback: params.allowFallback,
      maxPrimaryAttempts: params.maxPrimaryAttempts,
    }
  );
  return {
    text: (res.value.text ?? "").trim(),
    model: res.model,
    requestedModel: res.requestedModel,
    usedFallback: res.usedFallback,
    fallbackReason: res.fallbackReason,
    retryCount: res.retryCount,
  };
}

export async function generateGroundedText(params: {
  systemInstruction: string;
  userPrompt: string;
  thinkingLevel?: ThinkingLevel.LOW | ThinkingLevel.MEDIUM | ThinkingLevel.HIGH;
  model?: string;
  allowFallback?: boolean;
}): Promise<string> {
  const res = await generateGroundedTextDetailed(params);
  return res.text;
}

export async function generateStructuredObjectDetailed<T>(params: {
  systemInstruction: string;
  contents:
    | string
    | { parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> };
  responseSchema: Record<string, unknown>;
  thinkingLevel?: ThinkingLevel.LOW | ThinkingLevel.MEDIUM;
  model?: string;
  allowFallback?: boolean;
  maxPrimaryAttempts?: number;
}): Promise<GeminiStructuredResult<T>> {
  const ai = getGeminiClient();
  const res = await callWithTextModelFallbackDetailed(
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
    params.thinkingLevel ?? ThinkingLevel.LOW,
    {
      model: params.model,
      allowFallback: params.allowFallback,
      maxPrimaryAttempts: params.maxPrimaryAttempts,
    }
  );
  const raw = (res.value.text ?? "{}").trim();
  return {
    data: JSON.parse(raw) as T,
    model: res.model,
    requestedModel: res.requestedModel,
    usedFallback: res.usedFallback,
    fallbackReason: res.fallbackReason,
    retryCount: res.retryCount,
  };
}

export async function generateStructuredObject<T>(params: {
  systemInstruction: string;
  contents:
    | string
    | { parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> };
  responseSchema: Record<string, unknown>;
  thinkingLevel?: ThinkingLevel.LOW | ThinkingLevel.MEDIUM;
  model?: string;
  allowFallback?: boolean;
}): Promise<T> {
  const res = await generateStructuredObjectDetailed<T>(params);
  return res.data;
}

export { Type, ThinkingLevel };
