
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function isRateLimit(e: unknown): boolean {
  return e instanceof ApiError && e.status === 429;
}

async function readError(res: Response): Promise<string> {
  try {
    const text = await res.text();
    if (!text) return "";
    try {
      const data = JSON.parse(text) as { message?: string; error?: string; msg?: string };
      return data.message ?? data.error ?? data.msg ?? text;
    } catch {
      return text;
    }
  } catch {
    return "";
  }
}

const MAX_ATTEMPTS = 3;

export async function fetchJson<T>(
  url: string,
  init: RequestInit = {},
  timeoutMs = 12_000,
): Promise<T> {
  const method = init.method?.toUpperCase() ?? "GET";
  let lastError: ApiError | null = null;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        ...init,
        signal: controller.signal,
        headers: { Accept: "application/json", ...(init.headers ?? {}) },
      });
      if (!res.ok) {
        const body = await readError(res);
        const transient = res.status === 429 || res.status >= 500;
        if (transient && attempt < MAX_ATTEMPTS - 1 && (method === "GET" || res.status === 429)) {
          lastError = new ApiError(body || `HTTP ${res.status}`, res.status);
          const after = Number(res.headers.get("Retry-After"));
          const delay =
            Number.isFinite(after) && after > 0 ? Math.min(after, 5) * 1000 : 700 * (attempt + 1);
          await sleep(delay);
          continue;
        }
        throw new ApiError(body || `HTTP ${res.status}`, res.status);
      }
      return (await res.json()) as T;
    } catch (e) {
      if (e instanceof ApiError) throw e;
      if (attempt < MAX_ATTEMPTS - 1 && method === "GET") {
        await sleep(700 * (attempt + 1));
        continue;
      }
      throw new ApiError(e instanceof Error ? e.message : String(e));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError ?? new ApiError(`HTTP hatası`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function postJson<T>(url: string, body: unknown, timeoutMs = 12_000): Promise<T> {
  return fetchJson<T>(
    url,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    timeoutMs,
  );
}
