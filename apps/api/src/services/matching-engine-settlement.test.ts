import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { MarketWindow } from "@d5markets/shared";
import { DEFAULT_SERIES, MatchingEngine } from "./matching-engine.js";
import { WsHub } from "./ws-hub.js";

function makeCryptoWindow(): MarketWindow {
  const series = DEFAULT_SERIES.find((item) => item.series_ticker === "btc-5m")!;
  return {
    ticker: "btc-5m-test",
    series_ticker: series.series_ticker,
    symbol: series.symbol,
    category: series.category,
    cadence_secs: series.cadence_secs,
    status: "open",
    open_ts_ms: Date.now() - 300_000,
    close_ts_ms: Date.now() - 1,
    price_to_beat: "96420.50",
    final_price: null,
    current_price: "96420.50",
    winner: null,
    unchanged: false,
    up_bid: null,
    up_bid_size: null,
    up_ask: null,
    up_ask_size: null,
    down_bid: null,
    down_bid_size: null,
    down_ask: null,
    down_ask_size: null,
    volume_contracts: "0.00",
    tick_size: "0.01",
    onchain_open_tx: "open-tx",
    onchain_settle_tx: null,
    onchain_open_status: "confirmed",
    onchain_settle_status: "pending",
    strike_source: "oracle-guard",
    settlement_source: null,
  };
}

describe("MatchingEngine authoritative settlement", () => {
  it("uses the confirmed contract outcome when settling a crypto window", () => {
    const engine = new MatchingEngine(new WsHub());
    engine.upsertWindow(makeCryptoWindow());

    const settled = engine.settleWindow("btc-5m-test", "96420.5000", "oracle-guard", "down");

    assert.equal(settled.winner, "down");
    assert.equal(settled.final_price, "96420.5000");
  });

  it("syncs the market strike from a confirmed contract window", () => {
    const engine = new MatchingEngine(new WsHub());
    engine.upsertWindow(makeCryptoWindow());

    const updated = engine.recordWindowOnchain("btc-5m-test", {
      onchain_open_status: "confirmed",
      price_to_beat: "96420.5000",
    });

    assert.equal(updated?.price_to_beat, "96420.5000");
  });
});
