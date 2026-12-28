import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildTradeHref,
  parseTradeMode,
  resolveAssetIntervalSwitch,
  resolveIntervalSwitch,
  type TradeMarketRef,
  type TradeSeriesRef,
} from "./trade-routing";

const SERIES: TradeSeriesRef[] = [
  { series_ticker: "btc-5m", symbol: "BTC", cadence_secs: 300 },
  { series_ticker: "btc-15m", symbol: "BTC", cadence_secs: 900 },
  { series_ticker: "eth-5m", symbol: "ETH", cadence_secs: 300 },
  { series_ticker: "sol-5m", symbol: "SOL", cadence_secs: 300 },
  { series_ticker: "xlm-5m", symbol: "XLM", cadence_secs: 300 },
];

const MARKETS: TradeMarketRef[] = SERIES.map((series) => ({
  series_ticker: series.series_ticker,
  status: "open",
}));

describe("parseTradeMode", () => {
  it("keeps binary when the query asks for it", () => {
    assert.equal(parseTradeMode("binary"), "binary");
  });

  it("defaults missing or unknown values to curve", () => {
    assert.equal(parseTradeMode(null), "curve");
    assert.equal(parseTradeMode("curve"), "curve");
    assert.equal(parseTradeMode("spot"), "curve");
  });
});

describe("BTC interval switching preserves market mode", () => {
  it("stays on Binary when switching BTC 5m to 15m", () => {
    const result = resolveAssetIntervalSwitch({
      seriesList: SERIES,
      markets: MARKETS,
      currentSeriesTicker: "btc-5m",
      symbol: "BTC",
      cadenceSecs: 900,
      currentMode: "binary",
    });
    assert.deepEqual(result, {
      seriesTicker: "btc-15m",
      mode: "binary",
      fellBack: false,
      fallbackReason: null,
    });
    assert.equal(buildTradeHref(result.seriesTicker, result.mode), "/trade/btc-15m?mode=binary");
  });

  it("stays on Curve when switching BTC 5m to 15m", () => {
    const result = resolveAssetIntervalSwitch({
      seriesList: SERIES,
      markets: MARKETS,
      currentSeriesTicker: "btc-5m",
      symbol: "BTC",
      cadenceSecs: 900,
      currentMode: "curve",
    });
    assert.equal(result.seriesTicker, "btc-15m");
    assert.equal(result.mode, "curve");
    assert.equal(result.fellBack, false);
  });

  it("stays on Binary when switching BTC 15m back to 5m", () => {
    const result = resolveIntervalSwitch({
      seriesList: SERIES,
      markets: MARKETS,
      currentSeriesTicker: "btc-15m",
      targetSeriesTicker: "btc-5m",
      currentMode: "binary",
    });
    assert.equal(result.seriesTicker, "btc-5m");
    assert.equal(result.mode, "binary");
  });
});

describe("other assets preserve market mode across interval selection", () => {
  for (const asset of [
    { symbol: "ETH", ticker: "eth-5m" },
    { symbol: "SOL", ticker: "sol-5m" },
    { symbol: "XLM", ticker: "xlm-5m" },
  ] as const) {
    it(`keeps Binary on ${asset.symbol} when selecting its listed interval`, () => {
      const result = resolveAssetIntervalSwitch({
        seriesList: SERIES,
        markets: MARKETS,
        currentSeriesTicker: "btc-5m",
        symbol: asset.symbol,
        cadenceSecs: 300,
        currentMode: "binary",
      });
      assert.equal(result.seriesTicker, asset.ticker);
      assert.equal(result.mode, "binary");
      assert.equal(result.fellBack, false);
    });

    it(`keeps Curve on ${asset.symbol} when selecting its listed interval`, () => {
      const result = resolveAssetIntervalSwitch({
        seriesList: SERIES,
        markets: MARKETS,
        currentSeriesTicker: "btc-15m",
        symbol: asset.symbol,
        cadenceSecs: 300,
        currentMode: "curve",
      });
      assert.equal(result.seriesTicker, asset.ticker);
      assert.equal(result.mode, "curve");
    });
  }
});

describe("interval fallback", () => {
  it("falls back only when the chosen interval has no market in the current mode", () => {
    const result = resolveIntervalSwitch({
      seriesList: SERIES,
      markets: MARKETS,
      currentSeriesTicker: "btc-5m",
      targetSeriesTicker: "btc-15m",
      currentMode: "binary",
      modesForSeries: (seriesTicker) => (seriesTicker === "btc-15m" ? ["curve"] : ["curve", "binary"]),
    });
    assert.equal(result.seriesTicker, "btc-15m");
    assert.equal(result.mode, "curve");
    assert.equal(result.fellBack, true);
    assert.match(result.fallbackReason ?? "", /no binary market/);
    assert.equal(
      buildTradeHref(result.seriesTicker, result.mode, { fallback: result.fellBack }),
      "/trade/btc-15m?mode=curve&fallback=1",
    );
  });
});
