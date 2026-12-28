import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  onchainSecondaryGuardedSymbols,
  onchainSingleSourceSymbols,
  parseOracleReflectorOnlyEnv,
  shouldPrewarmPythSecondary,
  shouldRefreshPythBeforeBoundary,
} from "./oracle-reflector-only.js";

describe("oracle reflector-only mode", () => {
  it("defaults to Reflector-only when the env var is unset", () => {
    assert.equal(parseOracleReflectorOnlyEnv(undefined), true);
    assert.equal(parseOracleReflectorOnlyEnv(""), true);
    assert.equal(parseOracleReflectorOnlyEnv("1"), true);
    assert.equal(parseOracleReflectorOnlyEnv("0"), false);
  });

  it("skips Pyth refresh for crypto boundaries when Reflector-only is active", () => {
    const router = "CAA623V4VIQIJH3OV2LQ6JTDEOQ4RKS5CWDL5HD4V3XR7CTW446EZO47";
    assert.equal(
      shouldRefreshPythBeforeBoundary({
        reflectorOnly: true,
        secondaryOracleId: router,
        symbol: "BTC",
      }),
      false,
    );
    assert.equal(
      shouldRefreshPythBeforeBoundary({
        reflectorOnly: false,
        secondaryOracleId: router,
        symbol: "BTC",
      }),
      true,
    );
    assert.equal(
      shouldRefreshPythBeforeBoundary({
        reflectorOnly: false,
        secondaryOracleId: router,
        symbol: "XLM",
      }),
      false,
    );
  });

  it("gates Pyth prewarm on credentials and the non-Reflector-only flag", () => {
    const ids = {
      secondaryOracleId: "CAA623V4VIQIJH3OV2LQ6JTDEOQ4RKS5CWDL5HD4V3XR7CTW446EZO47",
      pythSecondaryOracleId: "CDMEJYWWAPUZVAMZHF3LU6VL4XF7IB23TQU2MYQITG4CIFLFBFKYJD4A",
      pythApiKey: "key",
    };
    assert.equal(shouldPrewarmPythSecondary({ reflectorOnly: true, ...ids }), false);
    assert.equal(shouldPrewarmPythSecondary({ reflectorOnly: false, ...ids }), true);
    assert.equal(
      shouldPrewarmPythSecondary({ reflectorOnly: false, ...ids, pythApiKey: null }),
      false,
    );
  });

  it("describes on-chain single-source symbols when secondary is cleared", () => {
    assert.deepEqual(onchainSecondaryGuardedSymbols("CAA6"), ["BTC", "ETH", "SOL"]);
    assert.deepEqual(onchainSingleSourceSymbols("CAA6"), ["XLM"]);
    assert.deepEqual(onchainSingleSourceSymbols(null), ["BTC", "ETH", "SOL", "XLM"]);
  });
});