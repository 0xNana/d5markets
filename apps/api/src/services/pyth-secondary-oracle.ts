/** On-chain Pyth adapter freshness window (matches OracleGuard secondary staleness). */
export const PYTH_STALE_ACCEPT_MS = 300_000;
/** Skip redundant Hermes calls when a refresh recently succeeded. */
export const PYTH_REFRESH_CACHE_MS = 60_000;
export const PYTH_ATTEMPT_THROTTLE_MS = 10_000;
export const PYTH_LAZER_URL = "https://pyth-lazer.dourolabs.app/v1/latest_price";
export const PYTH_PRICE_FEED_IDS = [1, 2, 6] as const;
export const PYTH_FETCH_MAX_ATTEMPTS = 5;

export function pythBackoffDelayMs(attempt: number): number {
  return Math.min(8_000, 400 * 2 ** Math.max(0, attempt - 1));
}

export function shouldUseCachedPythSecondary(
  nowMs: number,
  lastSuccessMs: number,
): boolean {
  return lastSuccessMs > 0 && nowMs - lastSuccessMs < PYTH_REFRESH_CACHE_MS;
}

/**
 * When Hermes is rate-limiting, reuse the last successful on-chain refresh if it
 * is still within the secondary oracle staleness budget.
 */
export function isPythSecondaryFreshEnough(
  nowMs: number,
  lastSuccessMs: number,
): boolean {
  return lastSuccessMs > 0 && nowMs - lastSuccessMs < PYTH_STALE_ACCEPT_MS;
}

export function shouldThrottlePythAttempt(
  nowMs: number,
  lastAttemptMs: number,
): boolean {
  return lastAttemptMs > 0 && nowMs - lastAttemptMs < PYTH_ATTEMPT_THROTTLE_MS;
}

export interface PythSignedUpdateResponse {
  leEcdsa?: { data?: string; encoding?: string };
}

export async function fetchPythSignedUpdateHex(
  apiKey: string,
  options?: {
    fetchImpl?: typeof fetch;
    signal?: AbortSignal;
    sleep?: (ms: number) => Promise<void>;
  },
): Promise<string | null> {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const sleep = options?.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));

  for (let attempt = 1; attempt <= PYTH_FETCH_MAX_ATTEMPTS; attempt += 1) {
    const response = await fetchImpl(PYTH_LAZER_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        channel: "fixed_rate@200ms",
        formats: ["leEcdsa"],
        priceFeedIds: [...PYTH_PRICE_FEED_IDS],
        properties: ["price", "exponent", "feedUpdateTimestamp"],
        jsonBinaryEncoding: "hex",
      }),
      signal: options?.signal,
    });

    if (response.status === 429 || response.status === 503) {
      if (attempt < PYTH_FETCH_MAX_ATTEMPTS) {
        await sleep(pythBackoffDelayMs(attempt));
        continue;
      }
      console.error(`[stellar] Pyth signed update rate limited (HTTP ${response.status})`);
      return null;
    }

    if (!response.ok) {
      console.error(`[stellar] Pyth signed update request failed (HTTP ${response.status})`);
      return null;
    }

    const result = (await response.json()) as PythSignedUpdateResponse;
    const payloadHex = result.leEcdsa?.data;
    if (
      !payloadHex ||
      payloadHex.length % 2 !== 0 ||
      !/^[0-9a-f]+$/i.test(payloadHex)
    ) {
      console.error("[stellar] Pyth response did not contain a hex leEcdsa payload");
      return null;
    }
    return payloadHex;
  }

  return null;
}