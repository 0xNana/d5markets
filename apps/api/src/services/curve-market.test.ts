import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { MarketWindow } from "@d5markets/shared";
import { STROOPS_PER_DOLLAR } from "@d5markets/shared";
import { CurveMarketService } from "./curve-market.js";
import { DEFAULT_SERIES, MatchingEngine } from "./matching-engine.js";
import { WsHub } from "./ws-hub.js";

function makeWindow(): MarketWindow {
  const series = DEFAULT_SERIES.find((item) => item.series_ticker === "btc-5m")!;
  const now = Date.now();
  return {
    ticker: "btc-5m-curve-test",
    series_ticker: series.series_ticker,
    symbol: series.symbol,
    category: series.category,
    cadence_secs: series.cadence_secs,
    status: "open",
    open_ts_ms: now - 1_000,
    close_ts_ms: now + 120_000,
    price_to_beat: "100000.00",
    final_price: null,
    current_price: "100010.00",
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

describe("CurveMarketService", () => {
  it("quotes and settles a guest curve trade against the OracleGuard close", () => {
    const engine = new MatchingEngine(new WsHub());
    const curves = new CurveMarketService(engine);
    engine.upsertWindow(makeWindow());
    const user = engine.ensureUser({
      userId: "guest-curve",
      username: "guest-curve",
      stellarAddress: "G_GUEST_CURVE",
    });
    const cashBefore = user.cashStroops;
    const quote = curves.quote("btc-5m", {
      mean: 100000,
      sigma: 250,
      stake: 10,
    });
    assert.equal(quote.stake, "10.00");
    assert.ok(Number(quote.multiplier) > 1);

    const position = curves.trade("guest-curve", "btc-5m-curve-test", {
      mean: 100000,
      sigma: 250,
      stake: "10.00",
      client_order_id: "curve-1",
    });
    assert.equal(position.status, "open");
    assert.equal(user.cashStroops, cashBefore - 10n * STROOPS_PER_DOLLAR);

    engine.settleWindow("btc-5m-curve-test", "100000.00", "oracle-guard", "up");
    const settled = curves.settleWindow("btc-5m-curve-test", "100000.00", "oracle-guard");
    assert.equal(settled.length, 1);
    assert.equal(settled[0]?.status, "settled");
    assert.equal(settled[0]?.settlement_source, "oracle-guard");
    assert.ok(settled[0]?.payout);
    assert.ok(user.cashStroops > cashBefore - 10n * STROOPS_PER_DOLLAR);
  });
});
