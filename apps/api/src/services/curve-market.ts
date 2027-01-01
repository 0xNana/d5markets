import crypto from "node:crypto";
import {
  CURVE_LMSR_LIQUIDITY,
  CURVE_STAKE_MAX_DOLLARS,
  CURVE_STAKE_MIN_DOLLARS,
  applyCurveTrade,
  bucketIndexForPrice,
  buildCurveBuckets,
  consensusGaussianWeights,
  curveHalfWidthFraction,
  dollarsToStroops,
  lmsrPrices,
  quoteCurveTrade,
  seedLmsrQuantities,
  settleCurvePayout,
  stroopsToDollarsStr,
  type CurveMarketSnapshot,
  type CurvePositionRecord,
  type CurveQuoteRecord,
  type MarketWindow,
  type SettlementSource,
} from "@d5markets/shared";
import { config } from "../config.js";
import {
  ApiError,
  hasOnchainTradingSigner,
  type MatchingEngine,
  type UserAccount,
} from "./matching-engine.js";

export interface CurvePoolState {
  marketTicker: string;
  seriesTicker: string;
  openPrice: number;
  liquidityB: number;
  quantities: number[];
  consensusWeights: number[];
}

export interface CurvePositionState {
  positionId: string;
  clientOrderId: string;
  userId: string;
  marketTicker: string;
  seriesTicker: string;
  meanPrice: number;
  sigmaPrice: number;
  stakeStroops: bigint;
  maxPayoutStroops: bigint;
  multiplier: number;
  shares: number[];
  weights: number[];
  status: "open" | "settled";
  payoutStroops: bigint | null;
  realizedPnlStroops: bigint | null;
  settlementPrice: string | null;
  settlementSource: SettlementSource | null;
  winningBucket: number | null;
  vaultBacked: boolean;
  createdTsMs: number;
  closeTsMs: number;
}

export interface CurveMarketDump {
  pools: CurvePoolState[];
  positions: CurvePositionState[];
}

function parseStakeDollars(stake: string | number): number {
  const value = typeof stake === "number" ? stake : Number(stake);
  if (!Number.isFinite(value) || value < CURVE_STAKE_MIN_DOLLARS || value > CURVE_STAKE_MAX_DOLLARS) {
    throw new ApiError(400, "INVALID_CURVE_STAKE", "Curve stake must be between $1.00 and $100.00.");
  }
  return Math.round(value * 100) / 100;
}

function asNumberArray(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => Number(item)).filter((item) => Number.isFinite(item));
}

export class CurveMarketService {
  private readonly pools = new Map<string, CurvePoolState>();
  private readonly positions = new Map<string, CurvePositionState>();
  private readonly positionsByClientId = new Map<string, string>();
  private persistHook: (() => void) | null = null;

  constructor(private readonly engine: MatchingEngine) {
    this.engine.setVaultAccountingHooks({
      reserved: (userId) => this.getReservedVaultStroops(userId),
      ledger: (userId) => this.getVaultLedgerStroops(userId),
    });
  }

  setPersistHook(hook: (() => void) | null): void {
    this.persistHook = hook;
  }

  windowsWithPositions(): Set<string> {
    return new Set(Array.from(this.positions.values(), (position) => position.marketTicker));
  }

  removePools(tickers: string[]): void {
    for (const ticker of tickers) this.pools.delete(ticker);
  }

  dump(): CurveMarketDump {
    return {
      pools: Array.from(this.pools.values()).map((pool) => ({
        ...pool,
        quantities: [...pool.quantities],
        consensusWeights: [...pool.consensusWeights],
      })),
      positions: Array.from(this.positions.values()).map((position) => ({
        ...position,
        shares: [...position.shares],
        weights: [...position.weights],
      })),
    };
  }

  load(dump: CurveMarketDump): void {
    this.pools.clear();
    this.positions.clear();
    this.positionsByClientId.clear();
    for (const pool of dump.pools) {
      this.pools.set(pool.marketTicker, {
        ...pool,
        quantities: asNumberArray(pool.quantities),
        consensusWeights: asNumberArray(pool.consensusWeights),
      });
    }
    for (const position of dump.positions) {
      const hydrated: CurvePositionState = {
        ...position,
        shares: asNumberArray(position.shares),
        weights: asNumberArray(position.weights),
      };
      this.positions.set(hydrated.positionId, hydrated);
      this.positionsByClientId.set(`${hydrated.userId}:${hydrated.clientOrderId}`, hydrated.positionId);
    }
  }

  getReservedVaultStroops(userId: string): bigint {
    let reserved = 0n;
    for (const position of this.positions.values()) {
      if (position.userId === userId && position.status === "open" && position.vaultBacked) {
        reserved += position.stakeStroops;
      }
    }
    return reserved;
  }

  getVaultLedgerStroops(userId: string): bigint {
    let ledger = 0n;
    for (const position of this.positions.values()) {
      if (position.userId !== userId || !position.vaultBacked || position.status !== "settled") continue;
      ledger += (position.payoutStroops ?? 0n) - position.stakeStroops;
    }
    return ledger;
  }

  resolveWindow(ticker: string): MarketWindow {
    const direct = this.engine.windows.get(ticker);
    if (direct) return direct;
    const open = this.engine.getMarkets({ series_ticker: ticker, status: "open" })[0];
    if (open) return open;
    const latest = this.engine.getMarkets({ series_ticker: ticker })[0];
    if (latest) return latest;
    throw new ApiError(404, "MARKET_NOT_FOUND", `Unknown curve market ${ticker}`);
  }

  ensurePool(window: MarketWindow): CurvePoolState {
    const existing = this.pools.get(window.ticker);
    if (existing) return existing;
    const series = this.engine.series.get(window.series_ticker);
    const openPrice = Number(window.price_to_beat ?? window.current_price ?? 0);
    if (!(openPrice > 0)) {
      throw new ApiError(409, "CURVE_OPEN_PRICE_UNAVAILABLE", "This window does not have an OracleGuard open price yet.");
    }
    const buckets = buildCurveBuckets(openPrice, window.series_ticker, window.cadence_secs);
    const consensus = consensusGaussianWeights(
      buckets,
      openPrice,
      window.series_ticker,
      series?.cadence_secs ?? window.cadence_secs,
    );
    const pool: CurvePoolState = {
      marketTicker: window.ticker,
      seriesTicker: window.series_ticker,
      openPrice,
      liquidityB: CURVE_LMSR_LIQUIDITY,
      quantities: seedLmsrQuantities(consensus, CURVE_LMSR_LIQUIDITY),
      consensusWeights: consensus,
    };
    this.pools.set(window.ticker, pool);
    this.notifyPersist();
    return pool;
  }

  getMarket(ticker: string): CurveMarketSnapshot {
    const window = this.resolveWindow(ticker);
    const pool = this.ensurePool(window);
    const buckets = buildCurveBuckets(pool.openPrice, window.series_ticker, window.cadence_secs);
    return {
      market_ticker: window.ticker,
      series_ticker: window.series_ticker,
      symbol: window.symbol,
      status: window.status,
      open_price: pool.openPrice.toFixed(this.engine.series.get(window.series_ticker)?.price_decimals ?? 4),
      current_price: window.current_price,
      close_ts_ms: window.close_ts_ms,
      buckets,
      consensus_weights: lmsrPrices(pool.quantities, pool.liquidityB),
      liquidity_b: pool.liquidityB,
      strike_source: window.strike_source,
      settlement_source: window.settlement_source,
      oracle_guard: {
        settlement: "OracleGuard",
        primary: "Reflector",
        secondary: "Pyth deviation guard",
        explorer_url: `https://stellar.expert/explorer/testnet/contract/${config.oracleGuardContractId}`,
      },
    };
  }

  quote(
    ticker: string,
    input: { mean: number; sigma: number; stake: string | number },
  ): CurveQuoteRecord {
    const window = this.resolveWindow(ticker);
    const pool = this.ensurePool(window);
    const stakeDollars = parseStakeDollars(input.stake);
    this.assertCurveParams(window, pool, input.mean, input.sigma);
    const quote = quoteCurveTrade({
      seriesTicker: window.series_ticker,
      cadenceSecs: window.cadence_secs,
      openPrice: pool.openPrice,
      mean: input.mean,
      sigma: input.sigma,
      stakeDollars,
      poolQuantities: pool.quantities,
      liquidityB: pool.liquidityB,
    });
    return {
      market_ticker: window.ticker,
      series_ticker: window.series_ticker,
      stake: quote.stake,
      mean: quote.mean,
      sigma: quote.sigma,
      confidence_band_pct: quote.confidence_band_pct,
      breakeven_low: quote.breakeven_low,
      breakeven_high: quote.breakeven_high,
      max_payout: quote.max_payout,
      multiplier: quote.multiplier,
      cost: stakeDollars.toFixed(2),
      user_weights: quote.user_weights,
      consensus_weights: quote.consensus_weights,
      payouts: quote.payouts,
      buckets: quote.buckets,
    };
  }

  trade(
    userId: string,
    ticker: string,
    input: { mean: number; sigma: number; stake: string | number; client_order_id: string },
  ): CurvePositionRecord {
    const user = this.engine.requireUser(userId);
    const idempKey = `${userId}:${input.client_order_id}`;
    const existingId = this.positionsByClientId.get(idempKey);
    if (existingId) return this.toRecord(this.positions.get(existingId)!);

    const window = this.resolveWindow(ticker);
    if (!this.engine.isWindowTradable(window)) {
      throw new ApiError(400, "MARKET_NOT_OPEN", "This window isn't trading right now.");
    }
    const series = this.engine.series.get(window.series_ticker);
    if (!series || series.status !== "active") {
      throw new ApiError(409, "SERIES_PAUSED", "This market series is no longer trading.");
    }

    const quote = this.quote(window.ticker, input);
    const stakeStroops = dollarsToStroops(Number(quote.stake));
    const vaultBacked = this.isVaultBacked(user, window);
    if (vaultBacked) {
      if (this.engine.getAvailableVaultBuyingPowerStroops(user) < stakeStroops) {
        throw new ApiError(
          400,
          "INSUFFICIENT_VAULT_COLLATERAL",
          "Your available D5Vault USDC is too low for that curve trade.",
        );
      }
    } else {
      if (user.accountKind === "passkey" || user.accountKind === "smart-account") {
        throw new ApiError(
          409,
          "D5VAULT_SETTLEMENT_REQUIRED",
          "Passkey accounts can trade curves only when D5Vault USDC settlement is available.",
        );
      }
      if (this.engine.getAvailableBuyingPowerStroops(user) < stakeStroops) {
        throw new ApiError(400, "INSUFFICIENT_BALANCE", "Insufficient demo cash for that curve trade.");
      }
      user.cashStroops -= stakeStroops;
    }

    const pool = this.ensurePool(window);
    const recomputed = quoteCurveTrade({
      seriesTicker: window.series_ticker,
      cadenceSecs: window.cadence_secs,
      openPrice: pool.openPrice,
      mean: input.mean,
      sigma: input.sigma,
      stakeDollars: Number(quote.stake),
      poolQuantities: pool.quantities,
      liquidityB: pool.liquidityB,
    });
    pool.quantities = applyCurveTrade(pool.quantities, recomputed.shares);
    pool.consensusWeights = lmsrPrices(pool.quantities, pool.liquidityB);

    const position: CurvePositionState = {
      positionId: `crv_${crypto.randomUUID()}`,
      clientOrderId: input.client_order_id,
      userId,
      marketTicker: window.ticker,
      seriesTicker: window.series_ticker,
      meanPrice: input.mean,
      sigmaPrice: input.sigma,
      stakeStroops,
      maxPayoutStroops: dollarsToStroops(Number(recomputed.max_payout)),
      multiplier: Number(recomputed.multiplier),
      shares: recomputed.shares,
      weights: recomputed.user_weights,
      status: "open",
      payoutStroops: null,
      realizedPnlStroops: null,
      settlementPrice: null,
      settlementSource: null,
      winningBucket: null,
      vaultBacked,
      createdTsMs: Date.now(),
      closeTsMs: window.close_ts_ms,
    };
    this.positions.set(position.positionId, position);
    this.positionsByClientId.set(idempKey, position.positionId);
    user.volumeDollars += Number(quote.stake);
    this.engine.markDirty();
    this.notifyPersist();
    return this.toRecord(position);
  }

  getPositionsForUser(userId: string): CurvePositionRecord[] {
    this.engine.requireUser(userId);
    return Array.from(this.positions.values())
      .filter((position) => position.userId === userId)
      .sort((a, b) => b.createdTsMs - a.createdTsMs)
      .map((position) => this.toRecord(position));
  }

  settleWindow(
    ticker: string,
    finalPriceStr: string,
    settlementSource: SettlementSource = "oracle-guard",
  ): CurvePositionRecord[] {
    const window = this.engine.windows.get(ticker);
    if (!window) return [];
    const pool = this.pools.get(ticker) ?? this.ensurePool(window);
    const buckets = buildCurveBuckets(pool.openPrice, window.series_ticker, window.cadence_secs);
    const closePrice = Number(finalPriceStr);
    const winningBucket = bucketIndexForPrice(buckets, closePrice);
    const settled: CurvePositionRecord[] = [];

    for (const position of this.positions.values()) {
      if (position.marketTicker !== ticker || position.status !== "open") continue;
      const payoutDollars = settleCurvePayout(position.shares, winningBucket);
      const payoutStroops = dollarsToStroops(Number(payoutDollars.toFixed(2)));
      const pnl = payoutStroops - position.stakeStroops;
      position.status = "settled";
      position.payoutStroops = payoutStroops;
      position.realizedPnlStroops = pnl;
      position.settlementPrice = finalPriceStr;
      position.settlementSource = settlementSource;
      position.winningBucket = winningBucket;

      const user = this.engine.users.get(position.userId);
      if (user) {
        if (!position.vaultBacked) {
          user.cashStroops += payoutStroops;
        }
        user.realizedPnlStroops += pnl;
        if (pnl >= 0n) user.wins += 1;
        else user.losses += 1;
        user.settledCount += 1;
      }
      settled.push(this.toRecord(position));
    }
    if (settled.length > 0) {
      this.engine.markDirty();
      this.notifyPersist();
    }
    return settled;
  }

  private assertCurveParams(window: MarketWindow, pool: CurvePoolState, mean: number, sigma: number): void {
    const halfWidth = pool.openPrice * curveHalfWidthFraction(window.series_ticker, window.cadence_secs);
    if (!(mean > 0) || !(sigma > 0)) {
      throw new ApiError(400, "INVALID_CURVE", "Mean and sigma must be positive.");
    }
    if (Math.abs(mean - pool.openPrice) > halfWidth * 1.15) {
      throw new ApiError(400, "INVALID_CURVE", "Target price is outside the curve market range.");
    }
    const minSigma = Math.max(pool.openPrice * 0.0003, halfWidth * 0.08);
    const maxSigma = halfWidth * 0.95;
    if (sigma < minSigma || sigma > maxSigma) {
      throw new ApiError(400, "INVALID_CURVE", "Confidence width is outside the allowed range.");
    }
  }

  private isVaultBacked(user: UserAccount, window: MarketWindow): boolean {
    return (
      window.category === "crypto" &&
      (user.accountKind === "smart-account" || hasOnchainTradingSigner(user))
    );
  }

  private toRecord(position: CurvePositionState): CurvePositionRecord {
    const band = position.meanPrice > 0 ? (position.sigmaPrice / position.meanPrice) * 100 : 0;
    return {
      position_id: position.positionId,
      client_order_id: position.clientOrderId,
      user_id: position.userId,
      market_ticker: position.marketTicker,
      series_ticker: position.seriesTicker,
      status: position.status,
      stake: stroopsToDollarsStr(position.stakeStroops),
      mean: position.meanPrice.toFixed(6),
      sigma: position.sigmaPrice.toFixed(6),
      confidence_band_pct: band.toFixed(2),
      max_payout: stroopsToDollarsStr(position.maxPayoutStroops),
      multiplier: position.multiplier.toFixed(2),
      payout: position.payoutStroops !== null ? stroopsToDollarsStr(position.payoutStroops) : null,
      realized_pnl:
        position.realizedPnlStroops !== null ? stroopsToDollarsStr(position.realizedPnlStroops) : null,
      settlement_price: position.settlementPrice,
      settlement_source: position.settlementSource,
      winning_bucket: position.winningBucket,
      vault_backed: position.vaultBacked,
      created_ts_ms: position.createdTsMs,
      close_ts_ms: position.closeTsMs,
    };
  }

  private notifyPersist(): void {
    this.persistHook?.();
  }
}

export function curveDumpFromPrisma(params: {
  pools: Array<{
    marketTicker: string;
    seriesTicker: string;
    openPrice: number;
    liquidityB: number;
    quantities: unknown;
    consensusWeights: unknown;
  }>;
  positions: Array<{
    id: string;
    clientOrderId: string;
    userId: string;
    marketTicker: string;
    seriesTicker: string;
    meanPrice: number;
    sigmaPrice: number;
    stakeStroops: bigint;
    maxPayoutStroops: bigint;
    multiplier: number;
    shares: unknown;
    weights: unknown;
    status: string;
    payoutStroops: bigint | null;
    realizedPnlStroops: bigint | null;
    settlementPrice: string | null;
    settlementSource: string | null;
    winningBucket: number | null;
    vaultBacked: boolean;
    createdTsMs: bigint;
    closeTsMs: bigint;
  }>;
}): CurveMarketDump {
  return {
    pools: params.pools.map((pool) => ({
      marketTicker: pool.marketTicker,
      seriesTicker: pool.seriesTicker,
      openPrice: pool.openPrice,
      liquidityB: pool.liquidityB,
      quantities: asNumberArray(pool.quantities),
      consensusWeights: asNumberArray(pool.consensusWeights),
    })),
    positions: params.positions.map((position) => ({
      positionId: position.id,
      clientOrderId: position.clientOrderId,
      userId: position.userId,
      marketTicker: position.marketTicker,
      seriesTicker: position.seriesTicker,
      meanPrice: position.meanPrice,
      sigmaPrice: position.sigmaPrice,
      stakeStroops: position.stakeStroops,
      maxPayoutStroops: position.maxPayoutStroops,
      multiplier: position.multiplier,
      shares: asNumberArray(position.shares),
      weights: asNumberArray(position.weights),
      status: position.status === "settled" ? "settled" : "open",
      payoutStroops: position.payoutStroops,
      realizedPnlStroops: position.realizedPnlStroops,
      settlementPrice: position.settlementPrice,
      settlementSource:
        position.settlementSource === "oracle-guard" || position.settlementSource === "local-twap-fallback"
          ? position.settlementSource
          : null,
      winningBucket: position.winningBucket,
      vaultBacked: position.vaultBacked,
      createdTsMs: Number(position.createdTsMs),
      closeTsMs: Number(position.closeTsMs),
    })),
  };
}
