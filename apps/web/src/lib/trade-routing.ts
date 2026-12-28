export type TradeMode = "curve" | "binary";

export const DEFAULT_TRADE_MODE: TradeMode = "curve";

export interface TradeSeriesRef {
  series_ticker: string;
  symbol: string;
  cadence_secs: number;
}

export interface TradeMarketRef {
  series_ticker: string;
  status: string;
}

export interface IntervalSwitchResult {
  seriesTicker: string;
  mode: TradeMode;
  fellBack: boolean;
  fallbackReason: string | null;
}

const LIVE_STATUSES = new Set(["open", "settling", "settled"]);

export function parseTradeMode(raw: string | null | undefined): TradeMode {
  return raw === "binary" ? "binary" : DEFAULT_TRADE_MODE;
}

export function buildTradeHref(
  seriesTicker: string,
  mode: TradeMode,
  extra?: { fallback?: boolean },
): string {
  const params = new URLSearchParams();
  params.set("mode", mode);
  if (extra?.fallback) params.set("fallback", "1");
  return `/trade/${seriesTicker}?${params.toString()}`;
}

export function modesForSeries(
  seriesTicker: string,
  markets: TradeMarketRef[],
): TradeMode[] {
  const hasWindow = markets.some(
    (market) => market.series_ticker === seriesTicker && LIVE_STATUSES.has(market.status),
  );
  // Curve and Binary currently share the same interval window. If a window is
  // listed, both modes are available; if nothing is listed yet, keep both so
  // the terminal can wait for the next open rather than flipping modes.
  if (!hasWindow && markets.length > 0) {
    const seriesKnown = markets.some((market) => market.series_ticker === seriesTicker);
    if (!seriesKnown) return ["curve", "binary"];
  }
  return ["curve", "binary"];
}

export function seriesForAssetInterval(
  seriesList: TradeSeriesRef[],
  symbol: string,
  cadenceSecs: number,
): TradeSeriesRef | undefined {
  return seriesList.find(
    (series) => series.symbol === symbol && series.cadence_secs === cadenceSecs,
  );
}

export function resolveIntervalSwitch(input: {
  seriesList: TradeSeriesRef[];
  markets: TradeMarketRef[];
  currentSeriesTicker: string;
  targetSeriesTicker: string;
  currentMode: TradeMode;
  modesForSeries?: (seriesTicker: string, markets: TradeMarketRef[]) => TradeMode[];
}): IntervalSwitchResult {
  const current =
    input.seriesList.find((series) => series.series_ticker === input.currentSeriesTicker) ??
    input.seriesList[0];
  const target = input.seriesList.find(
    (series) => series.series_ticker === input.targetSeriesTicker,
  );

  if (!target) {
    return {
      seriesTicker: current?.series_ticker ?? input.currentSeriesTicker,
      mode: input.currentMode,
      fellBack: false,
      fallbackReason: null,
    };
  }

  const available = (input.modesForSeries ?? modesForSeries)(target.series_ticker, input.markets);
  if (available.includes(input.currentMode)) {
    return {
      seriesTicker: target.series_ticker,
      mode: input.currentMode,
      fellBack: false,
      fallbackReason: null,
    };
  }

  const fallbackMode = available[0] ?? DEFAULT_TRADE_MODE;
  return {
    seriesTicker: target.series_ticker,
    mode: fallbackMode,
    fellBack: fallbackMode !== input.currentMode,
    fallbackReason:
      fallbackMode !== input.currentMode
        ? `${target.series_ticker} has no ${input.currentMode} market, so ${fallbackMode} is shown.`
        : null,
  };
}

export function resolveAssetIntervalSwitch(input: {
  seriesList: TradeSeriesRef[];
  markets: TradeMarketRef[];
  currentSeriesTicker: string;
  symbol: string;
  cadenceSecs: number;
  currentMode: TradeMode;
  modesForSeries?: (seriesTicker: string, markets: TradeMarketRef[]) => TradeMode[];
}): IntervalSwitchResult {
  const target = seriesForAssetInterval(input.seriesList, input.symbol, input.cadenceSecs);
  return resolveIntervalSwitch({
    seriesList: input.seriesList,
    markets: input.markets,
    currentSeriesTicker: input.currentSeriesTicker,
    targetSeriesTicker: target?.series_ticker ?? input.currentSeriesTicker,
    currentMode: input.currentMode,
    modesForSeries: input.modesForSeries,
  });
}
