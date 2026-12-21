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

export type OnchainWindowStatus = "Open" | "Settled" | "Refunded";

export function decodeOnchainWindowStatus(value: unknown): OnchainWindowStatus | null {
  if (!value || typeof value !== "object") return null;
  const rec = value as { status?: unknown };
  const raw = Array.isArray(rec.status) ? rec.status[0] : rec.status;
  if (raw === "Open" || raw === "Settled" || raw === "Refunded") return raw;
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
