import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { NextFunction, Request, Response } from "express";
import { createRateLimiter } from "./rate-limit.js";

describe("request rate limiter", () => {
  it("limits each client and resets after its fixed window", async () => {
    let now = 1_800_000_000_000;
    const limiter = createRateLimiter(
      { windowMs: 1_000, max: 2, message: "Slow down" },
      () => now,
    );
    const client = createRequest("203.0.113.7");

    assert.equal((await run(limiter, client)).statusCode, 0);
    assert.equal((await run(limiter, client)).statusCode, 0);
    const limited = await run(limiter, client);
    assert.equal(limited.statusCode, 429);
    assert.equal(limited.body?.code, "RATE_LIMITED");
    assert.equal(limited.headers.get("Retry-After"), "1");

    now += 1_000;
    assert.equal((await run(limiter, client)).statusCode, 0);
  });

  it("keeps client counters separate", async () => {
    const limiter = createRateLimiter({
      windowMs: 1_000,
      max: 1,
      message: "Slow down",
    });

    assert.equal(
      (await run(limiter, createRequest("203.0.113.7"))).statusCode,
      0,
    );
    assert.equal(
      (await run(limiter, createRequest("203.0.113.8"))).statusCode,
      0,
    );
  });

  it("can share a quota across different IPs using an account identity", async () => {
    const limiter = createRateLimiter({
      windowMs: 1_000,
      max: 1,
      message: "Slow down",
      keyFromRequest: (req) =>
        (req as Request & { accountId: string }).accountId,
    });
    const first = Object.assign(createRequest("203.0.113.7"), {
      accountId: "account-a",
    });
    const second = Object.assign(createRequest("203.0.113.8"), {
      accountId: "account-a",
    });

    assert.equal((await run(limiter, first)).statusCode, 0);
    assert.equal((await run(limiter, second)).statusCode, 429);
  });

  it("shares counters across API instances when a Redis store is available", async () => {
    const sharedCounters = new Map<
      string,
      { count: number; expiresAtMs: number }
    >();
    const store = {
      async increment(key: string, windowMs: number) {
        const now = Date.now();
        const previous = sharedCounters.get(key);
        const counter =
          previous && previous.expiresAtMs > now
            ? previous
            : { count: 0, expiresAtMs: now + windowMs };
        counter.count += 1;
        sharedCounters.set(key, counter);
        return {
          count: counter.count,
          resetAfterMs: counter.expiresAtMs - now,
        };
      },
    };
    const limiterA = createRateLimiter({
      windowMs: 1_000,
      max: 1,
      message: "Slow down",
      keyPrefix: "test",
      store,
    });
    const limiterB = createRateLimiter({
      windowMs: 1_000,
      max: 1,
      message: "Slow down",
      keyPrefix: "test",
      store,
    });

    assert.equal(
      (await run(limiterA, createRequest("203.0.113.7"))).statusCode,
      0,
    );
    assert.equal(
      (await run(limiterB, createRequest("203.0.113.7"))).statusCode,
      429,
    );
  });

  it("falls back to a bounded local counter if the shared store is unavailable", async () => {
    const limiter = createRateLimiter({
      windowMs: 1_000,
      max: 1,
      message: "Slow down",
      store: {
        async increment() {
          throw new Error("Redis unavailable");
        },
      },
    });
    const client = createRequest("203.0.113.7");

    assert.equal((await run(limiter, client)).statusCode, 0);
    assert.equal((await run(limiter, client)).statusCode, 429);
  });
});

function run(
  limiter: ReturnType<typeof createRateLimiter>,
  request: Request,
): Promise<{
  statusCode: number;
  body?: { code: string };
  headers: Map<string, string>;
}> {
  return new Promise((resolve) => {
    const headers = new Map<string, string>();
    let statusCode = 0;
    let body: { code: string } | undefined;
    const finish = () => resolve({ statusCode, body, headers });
    const response = {
      destroyed: false,
      headersSent: false,
      setHeader(name: string, value: string) {
        headers.set(name, value);
        return this;
      },
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(payload: { code: string }) {
        body = payload;
        finish();
        return this;
      },
    } as unknown as Response;
    limiter(request, response, (() => {
      finish();
    }) as NextFunction);
  });
}

function createRequest(ip: string): Request {
  return {
    ip,
    socket: { remoteAddress: ip },
  } as Request;
}
