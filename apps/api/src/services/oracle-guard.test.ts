import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  decodeContractErrorCode,
  describeOracleGuardError,
  evaluateOracleGuardHealth,
  isPreflightQueueFull,
  resolveOracleGuardSecondaryOracle,
} from "./oracle-guard.js";

describe("OracleGuard diagnostics", () => {
  it("honors a cleared on-chain secondary instead of configured fallback", () => {
    assert.equal(
      resolveOracleGuardSecondaryOracle({ secondaryOracle: null }, "GSECONDARY"),
      null,
    );
    assert.equal(
      resolveOracleGuardSecondaryOracle(null, "GSECONDARY"),
      "GSECONDARY",
    );
  });

  it("maps contract error #4 to PriceUnavailable", () => {
    assert.equal(decodeContractErrorCode("HostError: Error(Contract, #4)"), 4);
    assert.equal(
      describeOracleGuardError("HostError: Error(Contract, #4)"),
      "OracleGuard PriceUnavailable (#4)",
    );
  });

  it("detects Reflector lookback and sample-window misconfiguration", () => {
    const health = evaluateOracleGuardHealth({
      admin: "GBYXIVLZ2HH33XMEQLAY3FFKMYSGC756TI6RJW6PEVGGSXWV4GSF4AZN",
      primaryOracle: "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63",
      secondaryOracle: null,
      maxStalenessSecs: 300,
      maxDeviationBps: 200,
      windowSecs: 60,
      minSamples: 3,
      lookbackRecords: 24,
    });
    assert.equal(health.ok, false);
    assert.equal(health.issues.length, 3);
  });

  it("accepts the Reflector-compatible 300s / 1 sample / 20 lookback config", () => {
    const health = evaluateOracleGuardHealth({
      admin: "GBYXIVLZ2HH33XMEQLAY3FFKMYSGC756TI6RJW6PEVGGSXWV4GSF4AZN",
      primaryOracle: "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63",
      secondaryOracle: "CAA623V4VIQIJH3OV2LQ6JTDEOQ4RKS5CWDL5HD4V3XR7CTW446EZO47",
      maxStalenessSecs: 300,
      maxDeviationBps: 200,
      windowSecs: 300,
      minSamples: 1,
      lookbackRecords: 20,
    });
    assert.equal(health.ok, true);
    assert.deepEqual(health.issues, []);
  });

  it("recognizes Soroban preflight queue saturation", () => {
    assert.equal(isPreflightQueueFull("preflight queue full; retry later"), true);
    assert.equal(isPreflightQueueFull(new Error("HostError: Error(Contract, #4)")), false);
  });
});
