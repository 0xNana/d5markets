import { Address, scValToNative, xdr } from "@stellar/stellar-sdk";

/** Reflector SEP-40 `prices()` returns None when `records` is greater than 20. */
export const REFLECTOR_MAX_PRICE_RECORDS = 20;

/** Reflector Pulse publishes on a five-minute cadence on Stellar Testnet. */
export const REFLECTOR_SAMPLE_CADENCE_SECS = 300;

export const ORACLE_GUARD_ERRORS: Record<number, string> = {
  1: "AlreadyInitialized",
  2: "NotInitialized",
  3: "FeedNotConfigured",
  4: "PriceUnavailable",
  5: "StalePrice",
  6: "PriceDeviationTooHigh",
  7: "InsufficientWindowSamples",
  8: "InvalidConfig",
};

export interface OracleGuardOnchainConfig {
  admin: string | null;
  primaryOracle: string | null;
  secondaryOracle: string | null;
  maxStalenessSecs: number | null;
  maxDeviationBps: number | null;
  windowSecs: number | null;
  minSamples: number | null;
  lookbackRecords: number | null;
}

export interface OracleGuardHealth {
  ok: boolean;
  issues: string[];
}

export function resolveOracleGuardSecondaryOracle(
  onchainConfig: Pick<OracleGuardOnchainConfig, "secondaryOracle"> | null,
  configuredSecondaryOracle: string | null,
  reflectorOnly: boolean,
): string | null {
  if (onchainConfig) {
    return onchainConfig.secondaryOracle;
  }
  if (reflectorOnly) {
    return null;
  }
  return configuredSecondaryOracle;
}

export function decodeContractErrorCode(error: unknown): number | null {
  const text = error instanceof Error ? error.message : String(error ?? "");
  const match = text.match(/Error\(Contract,\s*#(\d+)\)/);
  if (!match) return null;
  const code = Number(match[1]);
  return Number.isInteger(code) ? code : null;
}

export function describeOracleGuardError(error: unknown): string {
  const code = decodeContractErrorCode(error);
  if (code === null) {
    return error instanceof Error ? error.message : String(error ?? "unknown error");
  }
  const name = ORACLE_GUARD_ERRORS[code] ?? "Unknown";
  return `OracleGuard ${name} (#${code})`;
}

export function isPreflightQueueFull(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error ?? "");
  return /preflight queue full/i.test(text);
}

export function evaluateOracleGuardHealth(
  cfg: OracleGuardOnchainConfig | null,
): OracleGuardHealth {
  if (!cfg) {
    return { ok: false, issues: ["OracleGuard instance storage is unavailable"] };
  }
  const issues: string[] = [];
  if ((cfg.lookbackRecords ?? 0) > REFLECTOR_MAX_PRICE_RECORDS) {
    issues.push(
      `lookback_records=${cfg.lookbackRecords} exceeds Reflector's ${REFLECTOR_MAX_PRICE_RECORDS}-record prices() limit, so compute_window_price fails with PriceUnavailable (#4)`,
    );
  }
  if ((cfg.windowSecs ?? 0) < REFLECTOR_SAMPLE_CADENCE_SECS) {
    issues.push(
      `window_secs=${cfg.windowSecs} is shorter than Reflector's ${REFLECTOR_SAMPLE_CADENCE_SECS}s sample cadence`,
    );
  }
  if ((cfg.minSamples ?? 0) > 1) {
    issues.push(
      `min_samples=${cfg.minSamples} cannot be met from Reflector's five-minute Testnet cadence`,
    );
  }
  if (!cfg.primaryOracle) {
    issues.push("primary_oracle is unset");
  }
  return { ok: issues.length === 0, issues };
}

export function decodeOracleGuardInstance(storage: unknown): OracleGuardOnchainConfig {
  const empty: OracleGuardOnchainConfig = {
    admin: null,
    primaryOracle: null,
    secondaryOracle: null,
    maxStalenessSecs: null,
    maxDeviationBps: null,
    windowSecs: null,
    minSamples: null,
    lookbackRecords: null,
  };
  if (!Array.isArray(storage)) return empty;

  let admin: string | null = null;
  let configMap: Record<string, unknown> | null = null;

  for (const entry of storage) {
    const decoded = decodeStorageEntry(entry);
    if (!decoded) continue;
    const key = Array.isArray(decoded.key) ? decoded.key[0] : decoded.key;
    if (key === "Admin" && typeof decoded.val === "string") {
      admin = decoded.val;
    }
    if (key === "Config" && decoded.val && typeof decoded.val === "object") {
      configMap = decoded.val as Record<string, unknown>;
    }
  }

  if (!configMap) return { ...empty, admin };

  return {
    admin,
    primaryOracle: asAddress(configMap.primary_oracle),
    secondaryOracle: asAddress(configMap.secondary_oracle),
    maxStalenessSecs: asNumber(configMap.max_staleness_secs),
    maxDeviationBps: asNumber(configMap.max_deviation_bps),
    windowSecs: asNumber(configMap.window_secs),
    minSamples: asNumber(configMap.min_samples),
    lookbackRecords: asNumber(configMap.lookback_records),
  };
}

function isScVal(value: unknown): value is xdr.ScVal {
  return Boolean(
    value &&
      typeof value === "object" &&
      "type" in value &&
      typeof (value as { type?: unknown }).type === "string" &&
      String((value as { type: string }).type).startsWith("scv"),
  );
}

function decodeStorageEntry(
  entry: unknown,
): { key: unknown; val: unknown } | null {
  if (!entry || typeof entry !== "object") return null;
  const rec = entry as { key?: unknown; val?: unknown };
  try {
    const key = isScVal(rec.key) ? scValToNative(rec.key) : rec.key;
    const val = isScVal(rec.val) ? scValToNative(rec.val) : rec.val;
    return { key, val };
  } catch {
    return null;
  }
}

function asAddress(value: unknown): string | null {
  if (!value) return null;
  if (typeof value === "string" && (value.startsWith("C") || value.startsWith("G"))) {
    return value;
  }
  try {
    return isScVal(value) ? Address.fromScVal(value).toString() : null;
  } catch {
    return null;
  }
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string" && /^-?\d+$/.test(value)) return Number(value);
  return null;
}
