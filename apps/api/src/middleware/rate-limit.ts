import type { NextFunction, Request, Response } from "express";

interface RateLimitOptions {
  windowMs: number;
  max: number;
  message: string;
  maxKeys?: number;
  keyPrefix?: string;
  store?: RateLimitStore;
  keyFromRequest?: (req: Request) => string;
}

interface WindowCounter {
  count: number;
  resetAtMs: number;
}

export interface RateLimitStore {
  increment(
    key: string,
    windowMs: number,
  ): Promise<{ count: number; resetAfterMs: number }>;
}

/**
 * Small process-local fixed-window limiter for endpoints that must stay cheap.
 * Set Express trust proxy only for a known proxy so req.ip is client-specific.
 */
export function createRateLimiter(
  {
    windowMs,
    max,
    message,
    maxKeys = 10_000,
    keyPrefix = "default",
    store,
    keyFromRequest,
  }: RateLimitOptions,
  now = Date.now,
) {
  if (!Number.isSafeInteger(windowMs) || windowMs <= 0) {
    throw new Error("Rate limiter windowMs must be a positive integer");
  }
  if (!Number.isSafeInteger(max) || max <= 0) {
    throw new Error("Rate limiter max must be a positive integer");
  }
  if (!Number.isSafeInteger(maxKeys) || maxKeys <= 0) {
    throw new Error("Rate limiter maxKeys must be a positive integer");
  }

  const counters = new Map<string, WindowCounter>();

  function incrementLocalCounter(
    keyValue: string,
    timestamp: number,
  ): WindowCounter {
    let counter = counters.get(keyValue);

    if (!counter && counters.size >= maxKeys) {
      for (const [entryKey, entry] of counters) {
        if (entry.resetAtMs <= timestamp) counters.delete(entryKey);
      }
      if (counters.size >= maxKeys) {
        // Keep memory bounded without evicting active clients' counters.
        keyValue = "__rate_limit_overflow__";
        counter = counters.get(keyValue);
      }
    }

    if (!counter || counter.resetAtMs <= timestamp) {
      counter = { count: 0, resetAtMs: timestamp + windowMs };
      counters.set(keyValue, counter);
    }
    counter.count += 1;
    return counter;
  }

  return (req: Request, res: Response, next: NextFunction): void => {
    const nowMs = now();
    const clientKey =
      keyFromRequest?.(req) || req.ip || req.socket.remoteAddress || "unknown";
    const applyCounter = (counter: WindowCounter): void => {
      if (res.destroyed || res.headersSent) return;
      const remaining = Math.max(0, max - counter.count);
      const resetSeconds = Math.max(
        1,
        Math.ceil((counter.resetAtMs - now()) / 1000),
      );
      res.setHeader("RateLimit-Limit", String(max));
      res.setHeader("RateLimit-Remaining", String(remaining));
      res.setHeader("RateLimit-Reset", String(resetSeconds));

      if (counter.count > max) {
        res.setHeader("Retry-After", String(resetSeconds));
        res.status(429).json({ code: "RATE_LIMITED", message });
        return;
      }

      next();
    };

    if (store) {
      void store
        .increment(`${keyPrefix}:${clientKey}`, windowMs)
        .then(({ count, resetAfterMs }) => {
          if (
            !Number.isSafeInteger(count) ||
            count < 1 ||
            !Number.isFinite(resetAfterMs) ||
            resetAfterMs < 0
          ) {
            throw new Error("Rate limit store returned an invalid counter");
          }
          applyCounter({ count, resetAtMs: now() + resetAfterMs });
        })
        .catch(() => {
          applyCounter(incrementLocalCounter(clientKey, nowMs));
        });
      return;
    }

    applyCounter(incrementLocalCounter(clientKey, nowMs));
  };
}
