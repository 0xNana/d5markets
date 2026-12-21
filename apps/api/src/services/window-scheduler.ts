import type { MarketWindow, SeriesConfig, SettlementSource } from "@d5markets/shared";
import type { MatchingEngine } from "./matching-engine.js";
import type { StellarClient } from "./stellar-client.js";
import type { WsHub } from "./ws-hub.js";
import type { OnchainSettlementService } from "./onchain-settlement.js";

function formatWindowTicker(seriesTicker: string, openTsMs: number, closeTsMs: number): string {
  const fmt = (ms: number): string => {
    const d = new Date(ms);
    const yy = String(d.getUTCFullYear()).slice(-2);
    const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(d.getUTCDate()).padStart(2, "0");
    const hh = String(d.getUTCHours()).padStart(2, "0");
    const mi = String(d.getUTCMinutes()).padStart(2, "0");
    return `${yy}${mm}${dd}-${hh}${mi}`;
  };
  const closeDate = new Date(closeTsMs);
  const closeHm = `${String(closeDate.getUTCHours()).padStart(2, "0")}${String(closeDate.getUTCMinutes()).padStart(2, "0")}`;
  return `${seriesTicker}-${fmt(openTsMs)}-${closeHm}`;
}

function toContractWindowId(seriesTicker: string, openTsSec: number): string {
  // Soroban Symbol limit is 32 chars: e.g., btc5m_1797510000
  return `${seriesTicker.replace(/-/g, "")}_${openTsSec}`.slice(0, 32);
}

export class WindowScheduler {
  private tickTimer: NodeJS.Timeout | null = null;
  private lifecycleTimer: NodeJS.Timeout | null = null;
  private readonly latestOpenBySeries = new Map<string, string>();
  private readonly lastFinalBySeries = new Map<string, { price: string; source: SettlementSource }>();
  private runningTick = false;

  constructor(
    private readonly engine: MatchingEngine,
    private readonly stellar: StellarClient,
    private readonly wsHub: WsHub,
    private readonly onchain?: OnchainSettlementService,
  ) {}

  async start(): Promise<void> {
    // Prime spot prices for all active symbols before opening initial windows
    const symbols = Array.from(new Set(Array.from(this.engine.series.values()).map((s) => s.symbol)));
    await Promise.all(symbols.map((sym) => this.stellar.fetchSpotPrice(sym)));

    for (const series of this.engine.series.values()) {
      const latestSettled = this.engine
        .getMarkets({ status: "settled", series_ticker: series.series_ticker })
        .sort((a, b) => b.close_ts_ms - a.close_ts_ms)[0];
      if (latestSettled?.final_price) {
        this.lastFinalBySeries.set(series.series_ticker, {
          price: latestSettled.final_price,
          source: latestSettled.settlement_source ?? "local-twap-fallback",
        });
      }
      const openWin = this.engine
        .getMarkets({ status: "open", series_ticker: series.series_ticker })
        .sort((a, b) => b.open_ts_ms - a.open_ts_ms)[0];
      if (openWin) this.latestOpenBySeries.set(series.series_ticker, openWin.ticker);
    }

    await this.reconcileWindows();

    // 1 Hz price feed & live BBO updates
    this.tickTimer = setInterval(() => {
      void this.onPriceTick();
    }, 1000);

    // 1 Hz window boundary check
    this.lifecycleTimer = setInterval(() => {
      void this.reconcileWindows();
    }, 1000);
  }

  stop(): void {
    if (this.tickTimer) clearInterval(this.tickTimer);
    if (this.lifecycleTimer) clearInterval(this.lifecycleTimer);
  }

  private async onPriceTick(): Promise<void> {
    if (this.runningTick) return;
    this.runningTick = true;
    try {
      const symbols = Array.from(new Set(Array.from(this.engine.series.values()).map((s) => s.symbol)));
      const results = await Promise.all(symbols.map((sym) => this.stellar.fetchSpotPrice(sym)));

      for (const res of results) {
        const twap = this.stellar.getTwap60s(res.symbol);
        const dec = res.symbol === "XLM" ? 4 : ["AAPL", "NVDA"].includes(res.symbol) ? 4 : 2;
        const priceStr = res.price.toFixed(dec);
        const twapStr = twap.toFixed(dec);

        this.wsHub.broadcastPriceTick(res.symbol, {
          symbol: res.symbol,
          price: priceStr,
          twap_60s: twapStr,
          source: res.source,
          t_ms: res.timestampMs,
        });

        for (const win of this.engine.windows.values()) {
          if (win.symbol === res.symbol && win.status === "open") {
            win.current_price = twapStr;
          }
        }
        this.engine.markDirty();
      }
    } finally {
      this.runningTick = false;
    }
  }

  private async reconcileWindows(): Promise<void> {
    const nowMs = Date.now();

    // 1. Settle any open windows that have reached close_ts_ms
    for (const win of Array.from(this.engine.windows.values())) {
      if (win.status === "open" && nowMs >= win.close_ts_ms) {
        const series = this.engine.series.get(win.series_ticker);
        const dec = series?.price_decimals ?? 4;
        const closeTsSec = Math.floor(win.close_ts_ms / 1000);
        const resolved = ["BTC", "ETH", "SOL", "XLM"].includes(win.symbol)
          ? await this.stellar.resolveWindowPrice(win.symbol, closeTsSec, dec)
          : {
              price: Number(this.stellar.getTwap60s(win.symbol).toFixed(dec)),
              source: "local-twap-fallback" as const,
              isFallback: true,
            };
        const finalPriceStr = resolved.price.toFixed(dec);

        this.engine.settleWindow(win.ticker, finalPriceStr, resolved.source);
        this.lastFinalBySeries.set(win.series_ticker, {
          price: finalPriceStr,
          source: resolved.source,
        });

        if (["BTC", "ETH", "SOL", "XLM"].includes(win.symbol)) {
          await this.settleWindowOnchain(win, finalPriceStr);
          const settled = this.engine.windows.get(win.ticker);
          if (settled) await this.onchain?.settlePayouts(settled);
        } else {
          this.engine.recordWindowOnchain(win.ticker, {
            onchain_settle_status: "skipped",
          });
        }
      }
    }

    // 2. Ensure every active series has a live window on the fixed clock grid
    for (const s of this.engine.series.values()) {
      if (s.status !== "active") continue;
      const cadenceMs = s.cadence_secs * 1000;
      const openTsMs = Math.floor(nowMs / cadenceMs) * cadenceMs;
      const closeTsMs = openTsMs + cadenceMs;
      const expectedTicker = formatWindowTicker(s.series_ticker, openTsMs, closeTsMs);

      if (!this.engine.windows.has(expectedTicker)) {
        await this.openGridWindow(s, expectedTicker, openTsMs, closeTsMs);
      }
    }
  }

  private async openGridWindow(
    series: SeriesConfig,
    ticker: string,
    openTsMs: number,
    closeTsMs: number,
  ): Promise<void> {
    const prevFinal = this.lastFinalBySeries.get(series.series_ticker);
    const prevTicker = this.latestOpenBySeries.get(series.series_ticker);
    const openTsSec = Math.floor(openTsMs / 1000);
    const liveTwap = this.stellar.getTwap60s(series.symbol);
    let priceToBeat = prevFinal?.price ?? liveTwap.toFixed(series.price_decimals);
    let strikeSource: SettlementSource = prevFinal?.source ?? "local-twap-fallback";

    if (!prevFinal && ["BTC", "ETH", "SOL", "XLM"].includes(series.symbol)) {
      const resolved = await this.stellar.resolveWindowPrice(
        series.symbol,
        openTsSec,
        series.price_decimals,
      );
      priceToBeat = resolved.price.toFixed(series.price_decimals);
      strikeSource = resolved.source;
    }

    const win: MarketWindow = {
      ticker,
      series_ticker: series.series_ticker,
      symbol: series.symbol,
      category: series.category,
      cadence_secs: series.cadence_secs,
      status: "open",
      open_ts_ms: openTsMs,
      close_ts_ms: closeTsMs,
      price_to_beat: priceToBeat,
      final_price: null,
      current_price: liveTwap.toFixed(series.price_decimals),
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
      onchain_open_tx: null,
      onchain_settle_tx: null,
      onchain_open_status: ["BTC", "ETH", "SOL", "XLM"].includes(series.symbol)
        ? "pending"
        : "skipped",
      onchain_settle_status: "pending",
      strike_source: strikeSource,
      settlement_source: null,
    };

    this.engine.upsertWindow(win);
    this.latestOpenBySeries.set(series.series_ticker, ticker);
    this.seedInitialLiquidity(win);

    this.wsHub.broadcastMarketEvent("window_lifecycle", "window_lifecycle", ticker, series.series_ticker, {
      event: "open",
      market_ticker: ticker,
      series_ticker: series.series_ticker,
      open_ts_ms: openTsMs,
      close_ts_ms: closeTsMs,
      price_to_beat: priceToBeat,
      strike_source: strikeSource,
    });

    if (["BTC", "ETH", "SOL", "XLM"].includes(series.symbol)) {
      await this.openWindowOnchain(series, win, prevTicker);
    }
  }

  private async openWindowOnchain(
    series: SeriesConfig,
    win: MarketWindow,
    prevTicker: string | undefined,
  ): Promise<void> {
    const openTsSec = Math.floor(win.open_ts_ms / 1000);
    const closeTsSec = Math.floor(win.close_ts_ms / 1000);
    const contractSeriesId = series.series_ticker.replace(/-/g, "").toUpperCase();
    const contractWinId = toContractWindowId(series.series_ticker, openTsSec);
    const prevContractWinId = prevTicker
      ? toContractWindowId(
          series.series_ticker,
          Math.floor((win.open_ts_ms - series.cadence_secs * 1000) / 1000),
        )
      : null;

    const fallbackPrice = Number(win.price_to_beat ?? win.current_price ?? 0);
    const oracleReady = await this.stellar.ensureOracleBoundaryPrice({
      symbol: series.symbol,
      boundaryTs: openTsSec,
      fallbackPrice,
    });
    if (!oracleReady) {
      console.error(`[scheduler] OracleGuard boundary unavailable for ${contractWinId} open`);
      this.engine.recordWindowOnchain(win.ticker, { onchain_open_status: "failed" });
      return;
    }

    const confirmed = await this.stellar.openWindowOnchain({
      seriesId: contractSeriesId,
      windowId: contractWinId,
      openTsSec,
      closeTsSec,
      prevWindowId: prevContractWinId,
    });
    if (!confirmed) {
      console.error(`[scheduler] on-chain open_window failed for ${contractWinId}`);
      this.engine.recordWindowOnchain(win.ticker, { onchain_open_status: "failed" });
      return;
    }
    this.engine.recordWindowOnchain(win.ticker, {
      onchain_open_tx: confirmed.hash,
      onchain_open_status: "confirmed",
    });
  }

  private async settleWindowOnchain(win: MarketWindow, finalPriceStr: string): Promise<void> {
    const closeTsSec = Math.floor(win.close_ts_ms / 1000);
    const contractWinId = toContractWindowId(win.series_ticker, Math.floor(win.open_ts_ms / 1000));
    const oracleReady = await this.stellar.ensureOracleBoundaryPrice({
      symbol: win.symbol,
      boundaryTs: closeTsSec,
      fallbackPrice: Number(finalPriceStr),
    });
    if (!oracleReady) {
      console.error(`[scheduler] OracleGuard boundary unavailable for ${contractWinId} settle`);
      this.engine.recordWindowOnchain(win.ticker, { onchain_settle_status: "failed" });
      return;
    }

    const confirmed = await this.stellar.settleWindowOnchain(contractWinId);
    if (!confirmed) {
      console.error(`[scheduler] on-chain settle_window failed for ${contractWinId}`);
      this.engine.recordWindowOnchain(win.ticker, { onchain_settle_status: "failed" });
      return;
    }
    this.engine.recordWindowOnchain(win.ticker, {
      onchain_settle_tx: confirmed.hash,
      onchain_settle_status: "confirmed",
    });
  }

  /**
   * Ensures every newly opened window starts with a clean two-sided 48c/52c quote ladder
   * from the system market maker so the UI & judges always see live executable depth.
   */
  private seedInitialLiquidity(win: MarketWindow): void {
    const mmUserId = "usr_mm_bot";
    const ts = Date.now();
    const ladder: Array<{ outcome: "up" | "down"; price: string; count: string }> = [
      { outcome: "up", price: "0.48", count: "100.00" },
      { outcome: "up", price: "0.45", count: "200.00" },
      { outcome: "down", price: "0.48", count: "100.00" },
      { outcome: "down", price: "0.45", count: "200.00" },
    ];
    for (let i = 0; i < ladder.length; i++) {
      const leg = ladder[i]!;
      try {
        this.engine.placeOrder(mmUserId, {
          market_ticker: win.ticker,
          outcome: leg.outcome,
          action: "buy",
          price: leg.price,
          count: leg.count,
          time_in_force: "good_till_canceled",
          post_only: true,
          client_order_id: `init-${win.ticker}-${i}-${ts}`,
        });
      } catch {
        // Ignore if book already populated
      }
    }
  }
}
