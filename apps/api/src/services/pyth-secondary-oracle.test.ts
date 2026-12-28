import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  fetchPythSignedUpdateHex,
  isPythSecondaryFreshEnough,
  pythBackoffDelayMs,
  shouldThrottlePythAttempt,
  shouldUseCachedPythSecondary,
} from "./pyth-secondary-oracle.js";

describe("Pyth secondary oracle helpers", () => {
  it("accepts a recent on-chain refresh while Hermes throttles", () => {
    const now = 1_000_000;
    assert.equal(shouldUseCachedPythSecondary(now, now - 30_000), true);
  assert.equal(isPythSecondaryFreshEnough(now, now - 120_000), true);
  assert.equal(isPythSecondaryFreshEnough(now, now - 400_000), false);
  });

  it("backs off exponentially on rate limits", () => {
    assert.equal(pythBackoffDelayMs(1), 400);
    assert.equal(pythBackoffDelayMs(3), 1_600);
    assert.equal(shouldThrottlePythAttempt(10_500, 10_000), true);
    assert.equal(shouldThrottlePythAttempt(21_000, 10_000), false);
  });

  it("retries HTTP 429 before giving up", async () => {
    let calls = 0;
    const sleeps: number[] = [];
    const hex = await fetchPythSignedUpdateHex("test-key", {
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      fetchImpl: async () => {
        calls += 1;
        if (calls < 3) {
          return new Response(null, { status: 429 });
        }
        return new Response(
          JSON.stringify({ leEcdsa: { data: "abcd", encoding: "hex" } }),
          { status: 200 },
        );
      },
    });
    assert.equal(hex, "abcd");
    assert.equal(calls, 3);
    assert.deepEqual(sleeps, [400, 800]);
  });
});