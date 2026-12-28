/** BTC/ETH/SOL use the Pyth adapter inside the secondary router when deviation guard is on. */
const PYTH_GUARDED_SYMBOLS = new Set(["BTC", "ETH", "SOL"]);

export function parseOracleReflectorOnlyEnv(value: string | undefined | null): boolean {
  if (value === undefined || value === null || value.trim() === "") {
    return true;
  }
  const normalized = value.trim().toLowerCase();
  if (["0", "false", "no", "off"].includes(normalized)) return false;
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  return true;
}

/** Whether the API should call Pyth Lazer before an on-chain boundary. */
export function shouldRefreshPythBeforeBoundary(params: {
  reflectorOnly: boolean;
  secondaryOracleId: string | null;
  symbol: string;
}): boolean {
  if (params.reflectorOnly || !params.secondaryOracleId) return false;
  return PYTH_GUARDED_SYMBOLS.has(params.symbol);
}

export function shouldPrewarmPythSecondary(params: {
  reflectorOnly: boolean;
  secondaryOracleId: string | null;
  pythSecondaryOracleId: string | null;
  pythApiKey: string | null;
}): boolean {
  if (params.reflectorOnly) return false;
  return Boolean(
    params.secondaryOracleId && params.pythSecondaryOracleId && params.pythApiKey,
  );
}

/** On-chain OracleGuard still cross-checks these symbols when secondary is configured. */
export function onchainSecondaryGuardedSymbols(secondaryOracle: string | null): string[] {
  return secondaryOracle ? ["BTC", "ETH", "SOL"] : [];
}

export function onchainSingleSourceSymbols(secondaryOracle: string | null): string[] {
  return secondaryOracle ? ["XLM"] : ["BTC", "ETH", "SOL", "XLM"];
}