import type { MarketWindow, SeriesConfig, SettlementSource } from "@d5markets/shared";
import { config } from "../config.js";
import { shouldPrewarmPythSecondary } from "./oracle-reflector-only.js";
import type { MatchingEngine } from "./matching-engine.js";
import type { StellarClient } from "./stellar-client.js";
import type { WsHub } from "./ws-hub.js";
import type { OnchainSettlementService } from "./onchain-settlement.js";
import type { CurveMarketService } from "./curve-market.js";
import {
  ORACLE_GUARD_PRICE_DECIMALS,
  formatOraclePrice,
  isCryptoSymbol,
  resolvePrevOnchainWindowId,
  shouldRetryOnchainOpen,
  shouldRetryOnchainSettle,
  toContractSeriesId,
  toContractWindowId,
} from "./onchain-windows.js";

const RECENT_SETTLEMENT_RETRY_MS = 10_000;
const STALE_SETTLEMENT_RETRY_MS = 5 * 60_000;
const RECENT_BOUNDARY_GRACE_MS = 60_000;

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

export class WindowScheduler {
  private tickTimer: NodeJS.Timeout | null = null;
  private lifecycleTimer: NodeJS.Timeout | null = null;
  private readonly lastFinalBySeries = new Map<string, { price: string; source: SettlementSource }>();
  private readonly lastOnchainAttemptMs = new Map<string, number>();
  private runningTick = false;
  private runningReconcile = false;
  private reconcileQueued = false;
  private lastPythPrewarmMs = 0;

  constructor(
    private readonly engine: MatchingEngine,
    private readonly stellar: StellarClient,
    private readonly wsHub: WsHub,
    private readonly onchain?: OnchainSettlementService,
    private readonly curves?: CurveMarketService,
  ) {}

  async start(): Promise<void> {
    // Stop trading legacy demo windows, but keep their quote history until they settle.
    for (const window of this.engine.windows.values()) {
      const series = this.engine.series.get(window.series_ticker);
      if (series?.status === "paused" && window.status === "open") {
        this.engine.recordWindowOnchain(window.ticker, { status: "settling" });
      }
    }

    // Prime active symbols and any paused legacy windows that still need closeout.
    const symbols = this.priceSymbols();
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
      const symbols = this.priceSymbols();
      const activeSymbols = new Set(
        Array.from(this.engine.series.values())
          .filter((series) => series.status === "active")
          .map((series) => series.symbol),
      );
      const now = Date.now();
      if (
        shouldPrewarmPythSecondary({
          reflectorOnly: config.oracleReflectorOnly,
          secondaryOracleId: config.secondaryOracleId,
          pythSecondaryOracleId: config.pythSecondaryOracleId,
          pythApiKey: config.pythApiKey,
        }) &&
        now - this.lastPythPrewarmMs >= 45_000
      ) {
        this.lastPythPrewarmMs = now;
        void this.stellar.prewarmPythSecondaryOracle();
      }

      const results = await Promise.all(symbols.map((sym) => this.stellar.fetchSpotPrice(sym)));

      for (const res of results) {
        if (!res || !activeSymbols.has(res.symbol)) continue;
        const twap = this.stellar.getTwap60s(res.symbol);
        const dec = res.symbol === "XLM" ? 4 : 2;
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
        // Spot price is volatile feed state. Persisting it every second flushes
        // the entire engine snapshot to Postgres and produces unbounded WAL
        // churn; lifecycle and user mutations persist the latest window state.
      }
    } finally {
      this.runningTick = false;
    }
  }

  private priceSymbols(): string[] {
    const symbols = new Set<string>();
    for (const series of this.engine.series.values()) {
      if (series.status === "active") symbols.add(series.symbol);
    }
    for (const window of this.engine.windows.values()) {
      const series = this.engine.series.get(window.series_ticker);
      if (
        series?.status === "paused" &&
        (window.status === "open" || window.status === "settling")
      ) {
        symbols.add(window.symbol);
      }
    }
    return Array.from(symbols);
  }

  private async reconcileWindows(): Promise<void> {
    if (this.runningReconcile) {
      this.reconcileQueued = true;
      return;
    }
    this.runningReconcile = true;
    try {
      do {
        this.reconcileQueued = false;
        await this.reconcileWindowsOnce();
      } while (this.reconcileQueued);
    } finally {
      this.runningReconcile = false;
    }
  }

  private async reconcileWindowsOnce(): Promise<void> {
    const nowMs = Date.now();

    // Release reserved cash/vault collateral as soon as a window is no longer
    // tradable. OracleGuard settlement can lag the close boundary, and mm-bot
    // must be able to quote the next window with the same D5Vault balance.
    this.engine.releaseUntradableOrderHolds(nowMs);

    // 1. Settle any open windows that have reached close_ts_ms
    for (const win of Array.from(this.engine.windows.values())) {
      if ((win.status === "open" || win.status === "settling") && nowMs >= win.close_ts_ms) {
        const needsOnchainSettlement =
          isCryptoSymbol(win.symbol) && win.onchain_open_status === "confirmed";
        if (
          needsOnchainSettlement &&
          !this.canAttemptOnchain(
            `settle:${win.ticker}`,
            nowMs - win.close_ts_ms > RECENT_BOUNDARY_GRACE_MS
              ? STALE_SETTLEMENT_RETRY_MS
              : RECENT_SETTLEMENT_RETRY_MS,
          )
        ) {
          continue;
        }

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
        if (isCryptoSymbol(win.symbol)) {
          if (win.onchain_open_status === "confirmed") {
            if (win.status !== "settling") {
              this.engine.recordWindowOnchain(win.ticker, { status: "settling" });
            }
            const chainWindow = await this.settleWindowOnchain(
              win,
              resolved.price.toFixed(dec),
            );
            if (
              !chainWindow ||
              chainWindow.finalPrice === null ||
              (chainWindow.outcome !== "Up" && chainWindow.outcome !== "Down")
            ) {
              // Keep the crypto window unresolved until the confirmed contract result is readable.
              // Trading is already blocked by close_ts_ms, and the next tick retries settlement.
              continue;
            }

            const guardedClose = await this.stellar.readOracleGuardWindowPrice(
              win.symbol,
              closeTsSec,
            );
            const finalPriceStr = formatOraclePrice(
              chainWindow.finalPrice,
              guardedClose?.decimals ?? ORACLE_GUARD_PRICE_DECIMALS,
            );
            const settlementSource = guardedClose?.isFallback
              ? "local-twap-fallback"
              : guardedClose
                ? "oracle-guard"
                : "local-twap-fallback";
            this.engine.settleWindow(
              win.ticker,
              finalPriceStr,
              settlementSource,
              chainWindow.outcome === "Up" ? "up" : "down",
            );
            this.curves?.settleWindow(win.ticker, finalPriceStr, settlementSource);
            this.lastFinalBySeries.set(win.series_ticker, {
              price: finalPriceStr,
              source: settlementSource,
            });

            continue;
          }

          // Windows without a confirmed Soroban open remain demo-only.
          const finalPriceStr = resolved.price.toFixed(dec);
          this.engine.settleWindow(win.ticker, finalPriceStr, resolved.source);
          this.curves?.settleWindow(win.ticker, finalPriceStr, resolved.source);
          this.lastFinalBySeries.set(win.series_ticker, {
            price: finalPriceStr,
            source: resolved.source,
          });
        } else {
          const finalPriceStr = Number(this.stellar.getTwap60s(win.symbol)).toFixed(dec);
          this.engine.settleWindow(win.ticker, finalPriceStr, "local-twap-fallback");
          this.curves?.settleWindow(win.ticker, finalPriceStr, "local-twap-fallback");
          this.lastFinalBySeries.set(win.series_ticker, {
            price: finalPriceStr,
            source: "local-twap-fallback",
          });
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
      } else if (
        config.enableOnchainFillMirror &&
        s.category === "crypto" &&
        this.engine.windows.get(expectedTicker)?.status === "open"
      ) {
        const paperBook = this.engine.getOrderbook(expectedTicker, "paper");
        if (paperBook.up.length === 0 && paperBook.down.length === 0) {
          await this.seedInitialLiquidity(this.engine.windows.get(expectedTicker)!);
        }
      }
    }

    // 3. Recover windows whose on-chain open/settle was interrupted (restart, #7, RPC).
    await this.retryUnconfirmedOnchainWindows();

    // Retry a payout batch independently if the market result was confirmed first.
    for (const win of this.engine.windows.values()) {
      if (win.status === "settled" && win.onchain_settle_status === "confirmed") {
        await this.settlePayoutsOnchain(win);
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
    this.curves?.ensurePool(win);
    await this.seedInitialLiquidity(win);

    this.wsHub.broadcastMarketEvent("window_lifecycle", "window_lifecycle", ticker, series.series_ticker, {
      event: "open",
      market_ticker: ticker,
      series_ticker: series.series_ticker,
      open_ts_ms: openTsMs,
      close_ts_ms: closeTsMs,
      price_to_beat: priceToBeat,
      strike_source: strikeSource,
    });

    if (isCryptoSymbol(series.symbol)) {
      await this.openWindowOnchain(series, win);
    }
  }

  private async retryUnconfirmedOnchainWindows(): Promise<void> {
    for (const win of Array.from(this.engine.windows.values())) {
      if (shouldRetryOnchainOpen(win) && this.canAttemptOnchain(`open:${win.ticker}`)) {
        const series = this.engine.series.get(win.series_ticker);
        if (!series) continue;
        this.engine.recordWindowOnchain(win.ticker, { onchain_open_status: "pending" });
        await this.openWindowOnchain(series, win);
      }
    }

    for (const win of Array.from(this.engine.windows.values())) {
      if (shouldRetryOnchainSettle(win) && this.canAttemptOnchain(`settle:${win.ticker}`)) {
        const series = this.engine.series.get(win.series_ticker);
        const dec = series?.price_decimals ?? 4;
        const finalPriceStr = win.final_price ?? win.current_price ?? "0";
        await this.settleWindowOnchain(win, Number(finalPriceStr).toFixed(dec));
      }
    }
  }

  private async settlePayoutsOnchain(win: MarketWindow): Promise<void> {
    if (!this.onchain || !this.canAttemptOnchain(`payout:${win.ticker}`)) return;
    await this.onchain.settlePayouts(win);
  }

  private canAttemptOnchain(key: string, minIntervalMs = 10_000): boolean {
    const now = Date.now();
    const last = this.lastOnchainAttemptMs.get(key) ?? 0;
    if (now - last < minIntervalMs) return false;
    this.lastOnchainAttemptMs.set(key, now);
    return true;
  }

  private async openWindowOnchain(series: SeriesConfig, win: MarketWindow): Promise<void> {
    this.lastOnchainAttemptMs.set(`open:${win.ticker}`, Date.now());
    const openTsSec = Math.floor(win.open_ts_ms / 1000);
    const closeTsSec = Math.floor(win.close_ts_ms / 1000);
    const contractSeriesId = toContractSeriesId(series.series_ticker);
    const contractWinId = toContractWindowId(series.series_ticker, win.open_ts_ms);
    // Only pass prev_window_id when that window confirmed on-chain. A missing prev
    // makes MarketSettlement.open_window panic with #7 WindowNotFound.
    const prevContractWinId = resolvePrevOnchainWindowId({
      seriesTicker: series.series_ticker,
      openTsMs: win.open_ts_ms,
      cadenceSecs: series.cadence_secs,
      windows: this.engine.windows.values(),
    });

    const alreadyOpen = await this.stellar.readMarketWindow(contractWinId);
    if (alreadyOpen) {
      // A previous process or overlapping deploy may have opened this window.
      // Retrying open_window then panics with #6 WindowAlreadyExists.
      const strikeSource = await this.readOracleBoundarySource(
        series.symbol,
        openTsSec,
      );
      this.recordConfirmedOnchainOpen(win, alreadyOpen, undefined, strikeSource);
      return;
    }

    const fallbackPrice = Number(win.price_to_beat ?? win.current_price ?? 0);
    const oracleReady = await this.stellar.ensureOracleBoundaryPrice({
      symbol: series.symbol,
      boundaryTs: openTsSec,
      fallbackPrice,
    });
    if (!oracleReady) {
      console.error(`[scheduler] OracleGuard boundary unavailable for ${contractWinId} open`);
      if (Date.now() - win.open_ts_ms > RECENT_BOUNDARY_GRACE_MS) {
        this.engine.recordWindowOnchain(win.ticker, { onchain_open_status: "failed" });
      }
      return;
    }
    const strikeSource = await this.readOracleBoundarySource(
      series.symbol,
      openTsSec,
    );

    const confirmed = await this.stellar.openWindowOnchain({
      seriesId: contractSeriesId,
      windowId: contractWinId,
      openTsSec,
      closeTsSec,
      prevWindowId: prevContractWinId,
    });
    if (!confirmed) {
      const latest = await this.stellar.readMarketWindow(contractWinId);
      if (latest) {
        this.recordConfirmedOnchainOpen(win, latest, undefined, strikeSource);
        return;
      }
      console.error(`[scheduler] on-chain open_window failed for ${contractWinId}`);
      if (Date.now() - win.open_ts_ms > RECENT_BOUNDARY_GRACE_MS) {
        this.engine.recordWindowOnchain(win.ticker, { onchain_open_status: "failed" });
      }
      return;
    }
    const latest = await this.stellar.readMarketWindow(contractWinId);
    this.recordConfirmedOnchainOpen(win, latest, confirmed.hash, strikeSource);
  }

  private async readOracleBoundarySource(
    symbol: string,
    boundaryTs: number,
  ): Promise<SettlementSource | undefined> {
    const guarded = await this.stellar.readOracleGuardWindowPrice(
      symbol,
      boundaryTs,
    );
    if (!guarded) return undefined;
    return guarded.isFallback ? "local-twap-fallback" : "oracle-guard";
  }

  private recordConfirmedOnchainOpen(
    win: MarketWindow,
    snapshot: Awaited<ReturnType<StellarClient["readMarketWindow"]>>,
    txHash?: string,
    strikeSource?: SettlementSource,
  ): void {
    this.engine.recordWindowOnchain(win.ticker, {
      ...(txHash ? { onchain_open_tx: txHash } : {}),
      onchain_open_status: "confirmed",
      ...(strikeSource ? { strike_source: strikeSource } : {}),
      ...(snapshot
        ? { price_to_beat: formatOraclePrice(snapshot.priceToBeat, ORACLE_GUARD_PRICE_DECIMALS) }
        : {}),
    });
  }

  private async settleWindowOnchain(
    win: MarketWindow,
    finalPriceStr: string,
  ): Promise<Awaited<ReturnType<StellarClient["readMarketWindow"]>>> {
    const closeTsSec = Math.floor(win.close_ts_ms / 1000);
    const contractWinId = toContractWindowId(win.series_ticker, win.open_ts_ms);
    if (win.onchain_open_status !== "confirmed") {
      // settle_window reads the window first and panics with #7 WindowNotFound
      // when open_window never confirmed.
      console.error(
        `[scheduler] skip on-chain settle for ${contractWinId}: window was never confirmed on-chain`,
      );
      this.engine.recordWindowOnchain(win.ticker, { onchain_settle_status: "failed" });
      return null;
    }

    const existing = await this.stellar.readMarketWindow(contractWinId);
    if (existing) this.recordConfirmedOnchainOpen(win, existing);
    if (existing?.status === "Settled") {
      // Local settle status can lag behind chain after a restart. Retrying
      // settle_window on an already settled window panics with #8 WindowNotOpen.
      this.engine.recordWindowOnchain(win.ticker, { onchain_settle_status: "confirmed" });
      return existing;
    }
    if (!existing) {
      console.error(
        `[scheduler] skip on-chain settle for ${contractWinId}: window missing on-chain`,
      );
      this.engine.recordWindowOnchain(win.ticker, { onchain_settle_status: "failed" });
      return null;
    }

    const oracleReady = await this.stellar.ensureOracleBoundaryPrice({
      symbol: win.symbol,
      boundaryTs: closeTsSec,
      fallbackPrice: Number(finalPriceStr),
    });
    if (!oracleReady) {
      console.error(`[scheduler] OracleGuard boundary unavailable for ${contractWinId} settle`);
      this.engine.recordWindowOnchain(win.ticker, { onchain_settle_status: "failed" });
      return null;
    }

    const confirmed = await this.stellar.settleWindowOnchain(contractWinId);
    if (!confirmed) {
      const latest = await this.stellar.readMarketWindow(contractWinId);
      if (latest?.status === "Settled") {
        this.engine.recordWindowOnchain(win.ticker, { onchain_settle_status: "confirmed" });
        return latest;
      }
      console.error(`[scheduler] on-chain settle_window failed for ${contractWinId}`);
      this.engine.recordWindowOnchain(win.ticker, { onchain_settle_status: "failed" });
      return null;
    }
    this.engine.recordWindowOnchain(win.ticker, {
      onchain_settle_tx: confirmed.hash,
      onchain_settle_status: "confirmed",
    });
    const latest = await this.stellar.readMarketWindow(contractWinId);
    return latest?.status === "Settled" ? latest : null;
  }

  /**
   * Ensures every newly opened window starts with a clean two-sided 48c/52c quote ladder
   * from the demo market maker. In chain-confirmed crypto markets this quote stays in the
   * paper book and cannot be matched with Vault-backed live orders.
   */
  private async seedInitialLiquidity(win: MarketWindow): Promise<void> {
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
        await this.engine.placeOrder(mmUserId, {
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
