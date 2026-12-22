export interface LiveFxResult {
  from: string;
  to: string;
  rate: number;
  date: string;
  source: string;
}

export interface FxClient {
  getRate(from: string, to: string, now: Date): Promise<LiveFxResult>;
}

const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour in-isolate cache
const fxCache = new Map<string, { result: LiveFxResult; cachedAtMs: number }>();

function roundFxRate(from: string, rawRate: number): number {
  const digits = from === 'KRW' ? 5 : 4;
  return Number(rawRate.toFixed(digits));
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 6000): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export function createDefaultFxClient(): FxClient {
  return {
    async getRate(fromRaw: string, toRaw: string, now: Date): Promise<LiveFxResult> {
      const from = fromRaw.trim().toUpperCase();
      const to = toRaw.trim().toUpperCase();
      const today = now.toISOString().slice(0, 10);

      if (from === to) {
        return { from, to, rate: 1, date: today, source: 'identity' };
      }

      const cacheKey = `${from}:${to}`;
      const cached = fxCache.get(cacheKey);
      if (cached && now.getTime() - cached.cachedAtMs < CACHE_TTL_MS) {
        return cached.result;
      }

      // 1. Primary: ExchangeRate-API Open Endpoint (supports TWD, JPY, KRW, 150+ currencies)
      try {
        const data = (await fetchJsonWithTimeout(
          `https://open.er-api.com/v6/latest/${encodeURIComponent(from)}`
        )) as {
          result?: string;
          time_last_update_utc?: string;
          rates?: Record<string, number>;
        };
        const rawRate = data.rates?.[to];
        if (data.result === 'success' && typeof rawRate === 'number' && rawRate > 0) {
          const parsedDate = data.time_last_update_utc
            ? new Date(data.time_last_update_utc).toISOString().slice(0, 10)
            : today;
          const result: LiveFxResult = {
            from,
            to,
            rate: roundFxRate(from, rawRate),
            date: parsedDate,
            source: 'open.er-api.com',
          };
          fxCache.set(cacheKey, { result, cachedAtMs: now.getTime() });
          return result;
        }
      } catch {
        // Fall through to CDN mirrors
      }

      // 2. Fallback: fawazahmed0 currency-api (jsDelivr + Cloudflare Pages mirror)
      const fromLower = from.toLowerCase();
      const toLower = to.toLowerCase();
      const fallbackUrls = [
        `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/${encodeURIComponent(fromLower)}.json`,
        `https://latest.currency-api.pages.dev/v1/currencies/${encodeURIComponent(fromLower)}.json`,
      ];

      for (const url of fallbackUrls) {
        try {
          const data = (await fetchJsonWithTimeout(url)) as Record<string, unknown>;
          const date = typeof data.date === 'string' ? data.date : today;
          const map = data[fromLower] as Record<string, number> | undefined;
          const rawRate = map?.[toLower];
          if (typeof rawRate === 'number' && rawRate > 0) {
            const result: LiveFxResult = {
              from,
              to,
              rate: roundFxRate(from, rawRate),
              date,
              source: 'currency-api',
            };
            fxCache.set(cacheKey, { result, cachedAtMs: now.getTime() });
            return result;
          }
        } catch {
          // Try next fallback
        }
      }

      throw new Error('暫時無法取得即時匯率，請手動輸入或稍後再試');
    },
  };
}
