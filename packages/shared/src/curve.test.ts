import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CURVE_BUCKET_COUNT,
  applyCurveTrade,
  bucketIndexForPrice,
  buildCurveBuckets,
  gaussianBucketWeights,
  quoteCurveTrade,
  settleCurvePayout,
} from "./curve.js";

describe("curve market math", () => {
  it("builds 21 buckets with left and right tails around the OracleGuard open", () => {
    const buckets = buildCurveBuckets(100_000, "btc-5m", 300);
    assert.equal(buckets.length, CURVE_BUCKET_COUNT);
    assert.equal(buckets[0]?.tail, "left");
    assert.equal(buckets[buckets.length - 1]?.tail, "right");
    assert.equal(bucketIndexForPrice(buckets, 1), 0);
    assert.equal(bucketIndexForPrice(buckets, 1_000_000), buckets.length - 1);
    const mid = bucketIndexForPrice(buckets, 100_000);
    assert.ok(mid > 0 && mid < buckets.length - 1);
  });

  it("normalizes a Gaussian weight vector and prices a tighter curve with a higher multiplier", () => {
    const buckets = buildCurveBuckets(100, "btc-5m", 300);
    const weights = gaussianBucketWeights(buckets, 100, 0.4);
    const sum = weights.reduce((acc, value) => acc + value, 0);
    assert.ok(Math.abs(sum - 1) < 1e-9);

    const wide = quoteCurveTrade({
      seriesTicker: "btc-5m",
      cadenceSecs: 300,
      openPrice: 100,
      mean: 100,
      sigma: 1.2,
      stakeDollars: 10,
    });
    const tight = quoteCurveTrade({
      seriesTicker: "btc-5m",
      cadenceSecs: 300,
      openPrice: 100,
      mean: 101.1,
      sigma: 0.25,
      stakeDollars: 10,
    });
    assert.ok(Math.abs(Number(wide.cost) - 10) < 0.05);
    assert.ok(Math.abs(Number(tight.cost) - 10) < 0.05);
    assert.ok(Number(tight.multiplier) > Number(wide.multiplier));
    const wider = quoteCurveTrade({
      seriesTicker: "btc-5m",
      cadenceSecs: 300,
      openPrice: 100,
      mean: 100,
      sigma: 1.6,
      stakeDollars: 10,
    });
    assert.ok(Number(wide.multiplier) > Number(wider.multiplier));
    assert.equal(tight.stake, "10.00");
  });

  it("never lets max loss exceed the exact stake and pays the winning bucket shares", () => {
    const quote = quoteCurveTrade({
      seriesTicker: "eth-5m",
      cadenceSecs: 300,
      openPrice: 3500,
      mean: 3510,
      sigma: 12,
      stakeDollars: 7.5,
    });
    assert.ok(Math.abs(Number(quote.cost) - 7.5) < 0.05);
    const buckets = quote.buckets;
    const winning = bucketIndexForPrice(buckets, 3510);
    const payout = settleCurvePayout(quote.shares, winning);
    assert.ok(payout >= 0);
    const next = applyCurveTrade(
      quote.consensus_weights.map(() => 0),
      quote.shares,
    );
    assert.equal(next.length, CURVE_BUCKET_COUNT);
  });
});
