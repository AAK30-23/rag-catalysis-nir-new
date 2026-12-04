export interface OllamaStatus {
  available: boolean;
  baseUrl: string;
  model: string | null;
  models: string[];
}

function getOllamaBaseUrl(): string {
  return (process.env.OLLAMA_URL || "http://127.0.0.1:11434").replace(/\/+$/, "");
}

let cachedStatus: { checkedAt: number; status: OllamaStatus } | null = null;

export async function getOllamaStatus(forceRefresh = false): Promise<OllamaStatus> {
  const now = Date.now();
  if (!forceRefresh && cachedStatus && now - cachedStatus.checkedAt < 20_000) {
    return cachedStatus.status;
  }

  const baseUrl = getOllamaBaseUrl();
  const preferred = process.env.OLLAMA_MODEL?.trim();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1200);

  try {
    const resp = await fetch(`${baseUrl}/api/tags`, { signal: controller.signal });
    if (!resp.ok) {
      const status: OllamaStatus = { available: false, baseUrl, model: null, models: [] };
      cachedStatus = { checkedAt: now, status };
      return status;
    }
    const data = (await resp.json()) as { models?: Array<{ name?: string }> };
    const models = (data.models ?? [])
      .map((m) => m.name || "")
      .filter((name) => Boolean(name) && !/embed/i.test(name));

    let chosen: string | null = null;
    if (preferred && models.includes(preferred)) {
      chosen = preferred;
    } else if (preferred) {
      chosen = models.find((m) => m.startsWith(preferred)) ?? preferred;
    } else {
      chosen =
        models.find((m) => /^qwen2\.5/i.test(m)) ??
        models.find((m) => /^llama3/i.test(m)) ??
        models[0] ??
        null;
    }

    const status: OllamaStatus = {
      available: Boolean(chosen),
      baseUrl,
      model: chosen,
      models,
    };
    cachedStatus = { checkedAt: now, status };
    return status;
  } catch {
    const status: OllamaStatus = { available: false, baseUrl, model: null, models: [] };
    cachedStatus = { checkedAt: now, status };
    return status;
  } finally {
    clearTimeout(timer);
  }
}

export async function generateOllamaText(params: {
  model: string;
  systemInstruction: string;
  userPrompt: string;
}): Promise<string> {
  const baseUrl = getOllamaBaseUrl();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45_000);
  try {
    const resp = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        model: params.model,
        stream: false,
        options: { temperature: 0.1, num_ctx: 3072, num_predict: 450 },
        messages: [
          { role: "system", content: params.systemInstruction },
          { role: "user", content: params.userPrompt },
        ],
      }),
    });
    if (!resp.ok) {
      throw new Error(`Ошибка локальной модели Ollama (${resp.status})`);
    }
    const data = (await resp.json()) as { message?: { content?: string } };
    return (data.message?.content ?? "").trim();
  } finally {
    clearTimeout(timer);
  }
}

export async function generateOllamaJson<T>(params: {
  model: string;
  systemInstruction: string;
  userPrompt: string;
}): Promise<T> {
  const baseUrl = getOllamaBaseUrl();
  const resp = await fetch(`${baseUrl}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: params.model,
      stream: false,
      format: "json",
      options: { temperature: 0 },
      messages: [
        { role: "system", content: params.systemInstruction },
        { role: "user", content: params.userPrompt },
      ],
    }),
  });
  if (!resp.ok) {
    throw new Error(`Ошибка локальной модели Ollama (${resp.status})`);
  }
  const data = (await resp.json()) as { message?: { content?: string } };
  return JSON.parse((data.message?.content ?? "{}").trim()) as T;
}
