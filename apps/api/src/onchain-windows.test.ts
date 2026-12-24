import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { MarketWindow, OnchainMirrorStatus } from "@d5markets/shared";
import { DEFAULT_SERIES } from "./services/matching-engine.js";
import {
  MARKET_SETTLEMENT_WINDOW_ALREADY_EXISTS,
  MARKET_SETTLEMENT_WINDOW_NOT_FOUND,
  MARKET_SETTLEMENT_WINDOW_NOT_OPEN,
  ORACLE_GUARD_INSUFFICIENT_WINDOW_SAMPLES,
  decodeOnchainMarketWindow,
  decodeOnchainWindowStatus,
  formatOraclePrice,
  resolvePrevOnchainWindowId,
  shouldRetryOnchainOpen,
  shouldRetryOnchainSettle,
  toContractWindowId,
} from "./services/onchain-windows.js";

function makeWindow(params: {
  seriesTicker: string;
  openTsMs: number;
  status?: MarketWindow["status"];
  onchainOpen?: OnchainMirrorStatus;
  onchainSettle?: OnchainMirrorStatus;
}): MarketWindow {
  const series = DEFAULT_SERIES.find((s) => s.series_ticker === params.seriesTicker)!;
  return {
    ticker: `${params.seriesTicker}-${params.openTsMs}`,
    series_ticker: params.seriesTicker,
    symbol: series.symbol,
    category: series.category,
    cadence_secs: series.cadence_secs,
    status: params.status ?? "open",
    open_ts_ms: params.openTsMs,
    close_ts_ms: params.openTsMs + series.cadence_secs * 1000,
    price_to_beat: "100.00",
    final_price: params.status === "settled" ? "101.00" : null,
    current_price: "100.00",
    winner: params.status === "settled" ? "up" : null,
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
    onchain_open_tx: params.onchainOpen === "confirmed" ? "abc" : null,
    onchain_settle_tx: params.onchainSettle === "confirmed" ? "def" : null,
    onchain_open_status: params.onchainOpen ?? "pending",
    onchain_settle_status: params.onchainSettle ?? "pending",
    strike_source: "local-twap-fallback",
    settlement_source: params.status === "settled" ? "local-twap-fallback" : null,
  };
}

describe("contract error #7", () => {
  it("maps MarketSettlement #7 to WindowNotFound and OracleGuard #7 to InsufficientWindowSamples", () => {
    assert.equal(MARKET_SETTLEMENT_WINDOW_NOT_FOUND, 7);
    assert.equal(ORACLE_GUARD_INSUFFICIENT_WINDOW_SAMPLES, 7);
  });

  it("reproduces the 5m open_window #7 condition: prev window never confirmed on-chain", () => {
    const prevOpenTsMs = 1_797_854_100_000; // 11:55 GMT
    const openTsMs = 1_797_854_400_000; // 12:00 GMT
    const prev = makeWindow({
      seriesTicker: "btc-5m",
      openTsMs: prevOpenTsMs,
      status: "settled",
      onchainOpen: "failed",
      onchainSettle: "failed",
    });
    const current = makeWindow({
      seriesTicker: "btc-5m",
      openTsMs,
      onchainOpen: "failed",
    });

    // Old scheduler behavior always chained the previous local window id.
    const stalePrevId = toContractWindowId("btc-5m", prev.open_ts_ms);
    assert.equal(stalePrevId, "btc5m_1797854100");

    // MarketSettlement.open_window reads that id and panics with #7 WindowNotFound
    // when the previous 5m window never landed on-chain.
    const chainedPrev = resolvePrevOnchainWindowId({
      seriesTicker: "btc-5m",
      openTsMs: current.open_ts_ms,
      cadenceSecs: 300,
      windows: [prev, current],
    });
    assert.equal(chainedPrev, null);
  });

  it("still chains prev_window_id when the previous 5m window confirmed on-chain", () => {
    const prev = makeWindow({
      seriesTicker: "eth-5m",
      openTsMs: 1_797_852_600_000,
      status: "settled",
      onchainOpen: "confirmed",
      onchainSettle: "confirmed",
    });
    const current = makeWindow({
      seriesTicker: "eth-5m",
      openTsMs: 1_797_852_900_000,
    });
    assert.equal(
      resolvePrevOnchainWindowId({
        seriesTicker: "eth-5m",
        openTsMs: current.open_ts_ms,
        cadenceSecs: 300,
        windows: [prev, current],
      }),
      "eth5m_1797852600",
    );
  });

  it("does not treat a BTC 15m success as a usable prev id for BTC 5m", () => {
    const btc15 = makeWindow({
      seriesTicker: "btc-15m",
      openTsMs: 1_797_853_500_000,
      status: "settled",
      onchainOpen: "confirmed",
      onchainSettle: "confirmed",
    });
    const btc5 = makeWindow({
      seriesTicker: "btc-5m",
      openTsMs: 1_797_854_400_000,
      onchainOpen: "failed",
    });
    assert.equal(
      resolvePrevOnchainWindowId({
        seriesTicker: "btc-5m",
        openTsMs: btc5.open_ts_ms,
        cadenceSecs: 300,
        windows: [btc15, btc5],
      }),
      null,
    );
  });
});

describe("on-chain window result decoding", () => {
  it("decodes the contract strike, final price, and winning side", () => {
    const window = decodeOnchainMarketWindow({
      status: ["Settled"],
      price_to_beat: 964_205_000n,
      final_price: 964_207_500n,
      outcome: ["Up"],
    });

    assert.deepEqual(window, {
      status: "Settled",
      priceToBeat: 964_205_000n,
      finalPrice: 964_207_500n,
      outcome: "Up",
    });
    assert.equal(formatOraclePrice(window.priceToBeat!, 4), "96420.5000");
    assert.equal(formatOraclePrice(window.finalPrice!, 4), "96420.7500");
  });

  it("accepts an open window with a missing final price", () => {
    assert.deepEqual(
      decodeOnchainMarketWindow({
        status: "Open",
        price_to_beat: 4_285n,
        final_price: null,
        outcome: "Pending",
      }),
      {
        status: "Open",
        priceToBeat: 4_285n,
        finalPrice: null,
        outcome: "Pending",
      },
    );
  });

  it("decodes native enum objects returned by Soroban clients", () => {
    assert.deepEqual(
      decodeOnchainMarketWindow({
        status: { Settled: null },
        price_to_beat: "1000000",
        final_price: "999999",
        outcome: { Down: null },
      }),
      {
        status: "Settled",
        priceToBeat: 1_000_000n,
        finalPrice: 999_999n,
        outcome: "Down",
      },
    );
  });

  it("preserves negative prices and rejects malformed raw values", () => {
    assert.equal(formatOraclePrice(-12_345n, 4), "-1.2345");
    assert.equal(
      decodeOnchainMarketWindow({ status: "Settled", price_to_beat: "bad", final_price: null }),
      null,
    );
  });
});

describe("on-chain retry after interrupted 5m windows", () => {
  it("retries open for a live 5m window whose on-chain open failed or stayed pending", () => {
    assert.equal(
      shouldRetryOnchainOpen(
        makeWindow({ seriesTicker: "btc-5m", openTsMs: 1_797_854_400_000, onchainOpen: "failed" }),
      ),
      true,
    );
    assert.equal(
      shouldRetryOnchainOpen(
        makeWindow({ seriesTicker: "sol-5m", openTsMs: 1_797_854_400_000, onchainOpen: "pending" }),
      ),
      true,
    );
    assert.equal(
      shouldRetryOnchainOpen(
        makeWindow({
          seriesTicker: "btc-5m",
          openTsMs: 1_797_854_400_000,
          onchainOpen: "confirmed",
        }),
      ),
      false,
    );
  });

  it("retries settle only when the window confirmed on-chain and local settlement finished", () => {
    assert.equal(
      shouldRetryOnchainSettle(
        makeWindow({
          seriesTicker: "xlm-5m",
          openTsMs: 1_797_852_600_000,
          status: "settled",
          onchainOpen: "confirmed",
          onchainSettle: "pending",
        }),
      ),
      true,
    );
    // settle_window on a window that never opened is MarketSettlement #7 WindowNotFound
    assert.equal(
      shouldRetryOnchainSettle(
        makeWindow({
          seriesTicker: "xlm-5m",
          openTsMs: 1_797_852_900_000,
          status: "settled",
          onchainOpen: "failed",
          onchainSettle: "failed",
        }),
      ),
      false,
    );
  });

  it("treats an already settled on-chain window as #8 WindowNotOpen, not a retry candidate after reconcile", () => {
    assert.equal(MARKET_SETTLEMENT_WINDOW_ALREADY_EXISTS, 6);
    assert.equal(MARKET_SETTLEMENT_WINDOW_NOT_OPEN, 8);
    assert.equal(decodeOnchainWindowStatus({ status: ["Settled"] }), "Settled");
    assert.equal(decodeOnchainWindowStatus({ status: "Open" }), "Open");
    assert.equal(
      shouldRetryOnchainSettle(
        makeWindow({
          seriesTicker: "eth-5m",
          openTsMs: 1_797_852_600_000,
          status: "settled",
          onchainOpen: "confirmed",
          onchainSettle: "confirmed",
        }),
      ),
      false,
    );
  });
});
