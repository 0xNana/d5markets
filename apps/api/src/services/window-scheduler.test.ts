import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { MarketWindow } from "@d5markets/shared";
import { DEFAULT_SERIES, MatchingEngine } from "./matching-engine.js";
import { WindowScheduler } from "./window-scheduler.js";
import { WsHub } from "./ws-hub.js";

function makeWindow(closeTsMs: number): MarketWindow {
  const series = DEFAULT_SERIES.find((item) => item.series_ticker === "btc-5m")!;
  return {
    ticker: "btc-5m-chain-settle-test",
    series_ticker: series.series_ticker,
    symbol: series.symbol,
    category: series.category,
    cadence_secs: series.cadence_secs,
    status: "open",
    open_ts_ms: closeTsMs - series.cadence_secs * 1000,
    close_ts_ms: closeTsMs,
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
    onchain_open_tx: "open-tx",
    onchain_settle_tx: null,
    onchain_open_status: "confirmed",
    onchain_settle_status: "pending",
    strike_source: "oracle-guard",
    settlement_source: null,
  };
}

describe("WindowScheduler contract-authoritative settlement", () => {
  it("uses the confirmed contract price and outcome instead of a conflicting API TWAP", async () => {
    const engine = new MatchingEngine(new WsHub());
    const series = DEFAULT_SERIES.find((item) => item.series_ticker === "btc-5m")!;
    engine.series.clear();
    engine.series.set(series.series_ticker, { ...series, status: "paused" });
    engine.upsertWindow(makeWindow(Date.now() - 1_000));

    let contractSettled = false;
    const stellar = {
      resolveWindowPrice: async () => ({
        price: 96_400,
        source: "local-twap-fallback" as const,
        isFallback: true,
      }),
      readMarketWindow: async () =>
        contractSettled
          ? {
              status: "Settled" as const,
              priceToBeat: 964_205_000n,
              finalPrice: 964_207_500n,
              outcome: "Up" as const,
            }
          : {
              status: "Open" as const,
              priceToBeat: 964_205_000n,
              finalPrice: null,
              outcome: "Pending" as const,
            },
      ensureOracleBoundaryPrice: async () => true,
      settleWindowOnchain: async () => {
        contractSettled = true;
        return { hash: "settle-tx", status: "confirmed" as const };
      },
      readOracleGuardWindowPrice: async () => ({ price: 96_420.75, isFallback: true }),
      getTwap60s: () => 96_400,
    };
    const scheduler = new WindowScheduler(
      engine,
      stellar as never,
      new WsHub(),
      { settlePayouts: async () => undefined } as never,
    );

    await (scheduler as unknown as { reconcileWindowsOnce(): Promise<void> }).reconcileWindowsOnce();

    const settled = engine.windows.get("btc-5m-chain-settle-test")!;
    assert.equal(settled.status, "settled");
    assert.equal(settled.final_price, "96420.7500");
    assert.equal(settled.winner, "up");
    assert.equal(settled.settlement_source, "local-twap-fallback");
  });

  it("leaves the crypto market unresolved when the confirmed contract has not settled", async () => {
    const engine = new MatchingEngine(new WsHub());
    const series = DEFAULT_SERIES.find((item) => item.series_ticker === "btc-5m")!;
    engine.series.clear();
    engine.series.set(series.series_ticker, { ...series, status: "paused" });
    engine.upsertWindow(makeWindow(Date.now() - 1_000));

    const stellar = {
      resolveWindowPrice: async () => ({
        price: 96_400,
        source: "local-twap-fallback" as const,
        isFallback: true,
      }),
      readMarketWindow: async () => ({
        status: "Open" as const,
        priceToBeat: 964_205_000n,
        finalPrice: null,
        outcome: "Pending" as const,
      }),
      ensureOracleBoundaryPrice: async () => true,
      settleWindowOnchain: async () => null,
      readOracleGuardWindowPrice: async () => null,
      getTwap60s: () => 96_400,
    };
    const scheduler = new WindowScheduler(
      engine,
      stellar as never,
      new WsHub(),
      { settlePayouts: async () => undefined } as never,
    );

    await (scheduler as unknown as { reconcileWindowsOnce(): Promise<void> }).reconcileWindowsOnce();

    const unsettled = engine.windows.get("btc-5m-chain-settle-test")!;
    assert.equal(unsettled.status, "settling");
    assert.equal(unsettled.winner, null);
  });

  it("keeps a fresh window pending when OracleGuard is temporarily unavailable", async () => {
    const engine = new MatchingEngine(new WsHub());
    const series = DEFAULT_SERIES.find((item) => item.series_ticker === "btc-5m")!;
    engine.series.clear();
    engine.series.set(series.series_ticker, { ...series, status: "active" });
    const closeTsMs = Date.now() + series.cadence_secs * 1000;
    const win = makeWindow(closeTsMs);
    win.open_ts_ms = closeTsMs - series.cadence_secs * 1000;
    win.ticker = "btc-5m-pending-open-test";
    win.onchain_open_status = "pending";
    engine.upsertWindow(win);

    const stellar = {
      fetchSpotPrice: async () => ({ symbol: "BTC", price: 96_420, timestampMs: Date.now(), source: "reflector" }),
      readMarketWindow: async () => null,
      ensureOracleBoundaryPrice: async () => false,
      openWindowOnchain: async () => {
        throw new Error("should not open without oracle price");
      },
      getTwap60s: () => 96_420,
    };
    const scheduler = new WindowScheduler(engine, stellar as never, new WsHub());

    await (scheduler as unknown as { retryUnconfirmedOnchainWindows(): Promise<void> }).retryUnconfirmedOnchainWindows();

    const pending = engine.windows.get("btc-5m-pending-open-test")!;
    assert.equal(pending.onchain_open_status, "pending");
  });

  it("keeps failed on-chain opens on the local demo settlement path", async () => {
    const engine = new MatchingEngine(new WsHub());
    const series = DEFAULT_SERIES.find((item) => item.series_ticker === "btc-5m")!;
    engine.series.clear();
    engine.series.set(series.series_ticker, { ...series, status: "paused" });
    engine.upsertWindow(makeWindow(Date.now() - 1_000));
    engine.windows.get("btc-5m-chain-settle-test")!.onchain_open_status = "failed";

    const stellar = {
      resolveWindowPrice: async () => ({
        price: 96_400,
        source: "local-twap-fallback" as const,
        isFallback: true,
      }),
      getTwap60s: () => 96_400,
      settleWindowOnchain: async () => {
        throw new Error("demo-only windows must not call the contract settlement");
      },
    };
    const scheduler = new WindowScheduler(engine, stellar as never, new WsHub());

    await (scheduler as unknown as { reconcileWindowsOnce(): Promise<void> }).reconcileWindowsOnce();

    const settled = engine.windows.get("btc-5m-chain-settle-test")!;
    assert.equal(settled.status, "settled");
    assert.equal(settled.final_price, "96400.00");
    assert.equal(settled.winner, "down");
  });
});
