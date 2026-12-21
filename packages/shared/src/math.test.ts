import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BOOST_MAX_MULTIPLIER,
  BOOST_STEP_DOLLARS,
  computeBoostQuote,
  dollarsToStroops,
} from "./math.js";

describe("Boost constants and quote math", () => {
  it("keeps documented series step sizes", () => {
    assert.equal(BOOST_STEP_DOLLARS["btc-5m"], 100);
    assert.equal(BOOST_STEP_DOLLARS["btc-15m"], 100);
    assert.equal(BOOST_STEP_DOLLARS["eth-5m"], 10);
    assert.equal(BOOST_STEP_DOLLARS["sol-5m"], 1);
    assert.equal(BOOST_STEP_DOLLARS["xlm-5m"], 0.01);
    assert.equal(BOOST_STEP_DOLLARS["aapl-15m"], 1);
    assert.equal(BOOST_STEP_DOLLARS["nvda-15m"], 1);
  });

  it("caps Boost max payout at 100x stake", () => {
    const stake = dollarsToStroops(10);
    const quote = computeBoostQuote({
      totalStakeStroops: stake,
      contractAskCents: 52,
      stepDollars: BOOST_STEP_DOLLARS["btc-5m"],
      spotPrice: 100_000,
      secondsLeft: 180,
    });
    assert.equal(quote.maxPayoutStroops, stake * BigInt(BOOST_MAX_MULTIPLIER));
  });
});
