import type { MarketWindow, OnchainMirrorStatus } from "@d5markets/shared";

/**
 * MarketSettlement error #7 is WindowNotFound.
 * OracleGuard error #7 is InsufficientWindowSamples.
 * D5Vault error #7 is InvalidRebate.
 *
 * Production 5m `open_window` / `settle_window` failures were MarketSettlement
 * WindowNotFound: the API passed `prev_window_id` for a locally persisted window
 * that never confirmed on-chain (for example after an API restart mid-boundary).
 */
export const MARKET_SETTLEMENT_WINDOW_ALREADY_EXISTS = 6;
export const MARKET_SETTLEMENT_WINDOW_NOT_FOUND = 7;
export const MARKET_SETTLEMENT_WINDOW_NOT_OPEN = 8;
export const ORACLE_GUARD_INSUFFICIENT_WINDOW_SAMPLES = 7;
export const ORACLE_GUARD_PRICE_DECIMALS = 4;

export type OnchainWindowStatus = "Open" | "Settled" | "Refunded";
export type OnchainWindowOutcome = "Up" | "Down" | "Pending";

export interface OnchainMarketWindow {
  status: OnchainWindowStatus;
  priceToBeat: bigint;
  finalPrice: bigint | null;
  outcome: OnchainWindowOutcome | null;
}

export function decodeOnchainWindowStatus(value: unknown): OnchainWindowStatus | null {
  if (!value || typeof value !== "object") return null;
  const rec = value as { status?: unknown };
  const raw = decodeEnumVariant(rec.status);
  if (raw === "Open" || raw === "Settled" || raw === "Refunded") return raw;
  return null;
}

export function decodeOnchainMarketWindow(value: unknown): OnchainMarketWindow | null {
  if (!value || typeof value !== "object") return null;
  const rec = value as Record<string, unknown>;
  const status = decodeOnchainWindowStatus(rec);
  const priceToBeat = decodeRawInteger(rec.price_to_beat);
  if (!status || priceToBeat === null) return null;

  return {
    status,
    priceToBeat,
    finalPrice: decodeOptionalRawInteger(rec.final_price),
    outcome: decodeWindowOutcome(rec.outcome),
  };
}

export function formatOraclePrice(rawPrice: bigint, decimals: number): string {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) {
    throw new RangeError("Oracle price decimals must be an integer from 0 to 18.");
  }
  const sign = rawPrice < 0n ? "-" : "";
  const absolute = rawPrice < 0n ? -rawPrice : rawPrice;
  if (decimals === 0) return `${sign}${absolute}`;
  const scale = 10n ** BigInt(decimals);
  const whole = absolute / scale;
  const fraction = String(absolute % scale).padStart(decimals, "0");
  return `${sign}${whole}.${fraction}`;
}

function decodeWindowOutcome(value: unknown): OnchainWindowOutcome | null {
  const variant = decodeEnumVariant(value);
  return variant === "Up" || variant === "Down" || variant === "Pending" ? variant : null;
}

function decodeOptionalRawInteger(value: unknown): bigint | null {
  if (value === null || value === undefined) return null;
  return decodeRawInteger(value);
}

function decodeRawInteger(value: unknown): bigint | null {
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value);
  if (typeof value === "string" && /^-?\d+$/.test(value)) {
    try {
      return BigInt(value);
    } catch {
      return null;
    }
  }
  return null;
}

function decodeEnumVariant(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && value.length === 1 && typeof value[0] === "string") {
    return value[0];
  }
  if (value && typeof value === "object") {
    const keys = Object.keys(value);
    if (keys.length === 1) return keys[0] ?? null;
  }
  return null;
}

const CRYPTO_SYMBOLS = new Set(["BTC", "ETH", "SOL", "XLM"]);

export function isCryptoSymbol(symbol: string): boolean {
  return CRYPTO_SYMBOLS.has(symbol.toUpperCase());
}

/** Soroban Symbol limit is 32 chars: e.g. btc5m_1797854400 */
export function toContractWindowId(seriesTicker: string, openTsMs: number): string {
  return `${seriesTicker.replace(/-/g, "")}_${Math.floor(openTsMs / 1000)}`.slice(0, 32);
}

export function toContractSeriesId(seriesTicker: string): string {
  return seriesTicker.replace(/-/g, "").toUpperCase();
}

export function findSeriesWindowByOpenTs(
  windows: Iterable<MarketWindow>,
  seriesTicker: string,
  openTsMs: number,
): MarketWindow | undefined {
  for (const win of windows) {
    if (win.series_ticker === seriesTicker && win.open_ts_ms === openTsMs) {
      return win;
    }
  }
  return undefined;
}

/**
 * MarketSettlement.open_window reads prev_window_id and panics with #7 when that
 * window is missing. Only chain a previous id that actually confirmed on-chain.
 */
export function resolvePrevOnchainWindowId(params: {
  seriesTicker: string;
  openTsMs: number;
  cadenceSecs: number;
  windows: Iterable<MarketWindow>;
}): string | null {
  const prevOpenTsMs = params.openTsMs - params.cadenceSecs * 1000;
  const prev = findSeriesWindowByOpenTs(params.windows, params.seriesTicker, prevOpenTsMs);
  if (!prev || prev.onchain_open_status !== "confirmed") {
    return null;
  }
  return toContractWindowId(params.seriesTicker, prev.open_ts_ms);
}

export function shouldRetryOnchainOpen(win: MarketWindow): boolean {
  if (!isCryptoSymbol(win.symbol)) return false;
  if (win.status !== "open") return false;
  return isUnconfirmed(win.onchain_open_status);
}

export function shouldRetryOnchainSettle(win: MarketWindow): boolean {
  if (!isCryptoSymbol(win.symbol)) return false;
  if (win.status !== "settled") return false;
  if (win.onchain_open_status !== "confirmed") return false;
  return isUnconfirmed(win.onchain_settle_status);
}

function isUnconfirmed(status: OnchainMirrorStatus | undefined): boolean {
  return status === "pending" || status === "failed";
}
