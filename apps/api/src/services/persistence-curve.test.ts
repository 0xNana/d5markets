import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { curvePoolsForPersist } from "./persistence-curve.js";

describe("curvePoolsForPersist", () => {
  it("drops pools that reference windows missing from the engine snapshot", () => {
    const pools = [
      { marketTicker: "btc-5m-known", seriesTicker: "btc-5m", openPrice: 1 },
      { marketTicker: "orphan-window", seriesTicker: "btc-5m", openPrice: 1 },
    ];
    const filtered = curvePoolsForPersist(
      pools,
      new Set(["btc-5m-known"]),
    );
    assert.deepEqual(filtered, [pools[0]]);
  });
});