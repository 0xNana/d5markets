import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { parseOracleReflectorOnlyEnv } from "./services/oracle-reflector-only.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const apiEnvPath = path.resolve(__dirname, "../.env");
const rootEnvPath = path.resolve(__dirname, "../../../.env");

if (fs.existsSync(apiEnvPath)) {
  dotenv.config({ path: apiEnvPath });
} else if (fs.existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
}
const isProduction = process.env.NODE_ENV === "production";

export function parseOriginList(value: string | undefined | null): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
}

const PRODUCTION_WEB_ORIGINS = [
  "https://d5markets.xyz",
  "https://app.d5markets.xyz",
  "https://docs.d5markets.xyz",
  "https://d5markets.vercel.app",
].join(",");

const PRODUCTION_WEBAUTHN_ORIGINS = [
  "https://d5markets.xyz",
  "https://app.d5markets.xyz",
  "https://docs.d5markets.xyz",
].join(",");

export interface ProductionConfigValues {
  nodeEnv: string;
  stellarNetwork: "testnet" | "pubnet";
  jwtSecret: string;
  mmBotAuthSecret: string;
  corsOrigin: string;
  webauthnRpId: string;
  webauthnOrigins: string[];
  databaseUrl: string | null;
  enableOnchainFillMirror: boolean;
  trustProxyHops: number;
  relayerMaxFeeStroops: number;
}

export function getProductionConfigIssues(
  values: ProductionConfigValues,
): string[] {
  const issues: string[] = [];
  if (
    !Number.isSafeInteger(values.trustProxyHops) ||
    values.trustProxyHops < 0 ||
    values.trustProxyHops > 10
  ) {
    issues.push("TRUST_PROXY_HOPS must be an integer from 0 to 10");
  }
  if (
    !Number.isSafeInteger(values.relayerMaxFeeStroops) ||
    values.relayerMaxFeeStroops <= 0
  ) {
    issues.push("RELAYER_MAX_FEE_STROOPS must be a positive integer");
  }
  if (values.nodeEnv !== "production") return issues;

  if (
    values.jwtSecret.length < 32 ||
    values.jwtSecret === "d5markets-dev-secret-change-in-prod"
  ) {
    issues.push("JWT_SECRET must contain at least 32 characters in production");
  }
  if (values.mmBotAuthSecret.length < 32) {
    issues.push(
      "MM_BOT_AUTH_SECRET must contain at least 32 characters in production",
    );
  }
  const corsOrigins = parseOriginList(values.corsOrigin);
  const hasInvalidOrigin = (origin: string) => {
    try {
      const parsed = new URL(origin);
      return parsed.protocol !== "https:" || parsed.origin !== origin;
    } catch {
      return true;
    }
  };
  if (corsOrigins.length === 0 || corsOrigins.some(hasInvalidOrigin)) {
    issues.push(
      "CORS_ORIGIN must contain explicit HTTPS origins in production",
    );
  }
  if (
    values.webauthnOrigins.length === 0 ||
    values.webauthnOrigins.some(hasInvalidOrigin)
  ) {
    issues.push(
      "WEBAUTHN_ORIGIN must contain explicit HTTPS origins in production",
    );
  }
  const rpId = values.webauthnRpId.trim().toLowerCase();
  const isValidRpId =
    /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(
      rpId,
    ) && rpId !== "localhost";
  if (!isValidRpId) {
    issues.push(
      "WEBAUTHN_RP_ID must be a valid non-local domain in production",
    );
  } else if (
    values.webauthnOrigins.length > 0 &&
    values.webauthnOrigins.every((origin) => !hasInvalidOrigin(origin)) &&
    values.webauthnOrigins.some((origin) => {
      const hostname = new URL(origin).hostname.toLowerCase();
      return hostname !== rpId && !hostname.endsWith(`.${rpId}`);
    })
  ) {
    issues.push(
      "WEBAUTHN_ORIGIN hosts must match WEBAUTHN_RP_ID in production",
    );
  }
  if (!values.databaseUrl) {
    issues.push("DATABASE_URL is required in production");
  }
  if (values.enableOnchainFillMirror && values.stellarNetwork !== "testnet") {
    issues.push("ENABLE_ONCHAIN_FILL_MIRROR is only allowed on Stellar Testnet");
  }
  return issues;
}

export const config = {
  nodeEnv: process.env.NODE_ENV ?? "development",
  port: Number(process.env.PORT ?? 4000),
  // Railway and common managed edge proxies add one trusted hop. Set to 0 for
  // direct exposure or to the exact number of trusted proxies in your path.
  trustProxyHops: Number(
    process.env.TRUST_PROXY_HOPS ?? (isProduction ? 1 : 0),
  ),
  relayerMaxFeeStroops: Number(
    process.env.RELAYER_MAX_FEE_STROOPS ?? 10_000_000,
  ),
  corsOrigin:
    process.env.CORS_ORIGIN ??
    (isProduction ? PRODUCTION_WEB_ORIGINS : "http://localhost:3000"),
  corsOrigins: parseOriginList(
    process.env.CORS_ORIGIN ??
      (isProduction ? PRODUCTION_WEB_ORIGINS : "http://localhost:3000"),
  ),
  databaseUrl: process.env.DATABASE_URL?.trim() || null,
  redisUrl: process.env.REDIS_URL ?? "redis://localhost:6379",
  jwtSecret: process.env.JWT_SECRET ?? "d5markets-dev-secret-change-in-prod",

  stellarNetwork: (process.env.STELLAR_NETWORK ?? "testnet") as
    "testnet" | "pubnet",
  stellarNetworkPassphrase:
    process.env.STELLAR_NETWORK_PASSPHRASE ??
    "Test SDF Network ; September 2015",
  stellarRpcUrl:
    process.env.STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org",
  stellarHorizonUrl:
    process.env.STELLAR_HORIZON_URL ?? "https://horizon-testnet.stellar.org",

  usdcSacContractId:
    process.env.USDC_SAC_CONTRACT_ID ??
    "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  reflectorOracleId:
    process.env.REFLECTOR_CEX_ORACLE_ID ??
    "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63",
  /**
   * Reflector-only boundaries (default). Set ORACLE_REFLECTOR_ONLY=0 to refresh Pyth
   * before windows when SECONDARY_ORACLE_ID is configured.
   */
  oracleReflectorOnly: parseOracleReflectorOnlyEnv(process.env.ORACLE_REFLECTOR_ONLY),
  /** Optional SEP-40 secondary oracle. Empty/unset keeps single-oracle operation. */
  secondaryOracleId: process.env.SECONDARY_ORACLE_ID?.trim() || null,
  /** Pyth adapter refreshed before boundaries; the SEP-40 router may be the configured secondary. */
  pythSecondaryOracleId:
    process.env.D5_PYTH_SECONDARY_ORACLE_CONTRACT_ID?.trim() || null,
  /** Server-side Pyth Pro credential used to refresh the signed SOL feed. */
  pythApiKey: process.env.PYTH_API_KEY?.trim() || null,

  vaultContractId:
    process.env.D5_VAULT_CONTRACT_ID ??
    "CCSPWYSW4WNKRWNU3KEKXWEORQ4TGLC6IF65PULDA7E4JCOSZAVMN7I6",
  oracleGuardContractId:
    process.env.D5_ORACLE_GUARD_CONTRACT_ID ??
    "CA4B7J6DV3XE6O3XI26HHTHY25QJMLXGMBX52BQJQB5GP76I5CINVHX7",
  marketSettlementContractId:
    process.env.D5_MARKET_SETTLEMENT_CONTRACT_ID ??
    "CDTH3LISCHWXL2IXWTP5XTZNRNREVVE4DMICTDRLFUOPL433WHTRBYE6",

  adminPublicKey: process.env.ADMIN_PUBLIC_KEY ?? "",
  operatorPublicKey: process.env.OPERATOR_PUBLIC_KEY ?? "",
  operatorSecretKey: process.env.OPERATOR_SECRET_KEY ?? "",
  feeCollectorPublicKey: process.env.FEE_COLLECTOR_PUBLIC_KEY ?? "",

  x402PayToAddress:
    process.env.X402_PAY_TO_ADDRESS ??
    process.env.FEE_COLLECTOR_PUBLIC_KEY ??
    process.env.OPERATOR_PUBLIC_KEY ??
    "",
  x402FacilitatorUrl: process.env.X402_FACILITATOR_URL ?? "local",
  enableOnchainTx: process.env.ENABLE_ONCHAIN_TX !== "false",
  // When enabled, supported crypto fills use D5Vault; demo sessions stay off-chain.
  enableOnchainFillMirror:
    process.env.ENABLE_ONCHAIN_FILL_MIRROR === undefined
      ? isProduction && (process.env.STELLAR_NETWORK ?? "testnet") === "testnet"
      : process.env.ENABLE_ONCHAIN_FILL_MIRROR === "true",

  adminSecretKey: process.env.ADMIN_SECRET_KEY ?? "",
  mmBotAuthSecret: process.env.MM_BOT_AUTH_SECRET ?? "d5-mm-bot-dev-secret",
  mmBotSecretKey: process.env.MM_BOT_SECRET_KEY ?? "",
  x402AgentDemoSeedDollars: Number(
    process.env.X402_AGENT_DEMO_SEED_DOLLARS ?? 0,
  ),

  smartAccountWasmHash:
    process.env.SMART_ACCOUNT_WASM_HASH ??
    "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1",
  smartAccountWebauthnVerifier:
    process.env.SMART_ACCOUNT_WEBAUTHN_VERIFIER ??
    "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F",
  smartAccountEd25519Verifier:
    process.env.SMART_ACCOUNT_ED25519_VERIFIER ??
    "CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4",
  nativeXlmSacContractId:
    process.env.NATIVE_XLM_SAC_CONTRACT_ID ??
    "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  relayerEnabled: process.env.ENABLE_SMART_ACCOUNT_RELAYER !== "false",

  webauthnRpName: process.env.WEBAUTHN_RP_NAME ?? "d5markets",
  webauthnRpId: resolveDefaultWebauthnRpId(),
  webauthnOrigins: parseOriginList(
    process.env.WEBAUTHN_ORIGIN ?? defaultWebauthnOriginList(resolveDefaultWebauthnRpId()),
  ),
};

function originMatchesRpId(origin: string, rpId: string): boolean {
  try {
    const hostname = new URL(origin).hostname.toLowerCase();
    return hostname === rpId || hostname.endsWith(`.${rpId}`);
  } catch {
    return false;
  }
}

function resolveDefaultWebauthnRpId(): string {
  if (process.env.WEBAUTHN_RP_ID?.trim()) {
    return process.env.WEBAUTHN_RP_ID.trim();
  }
  const cors = process.env.CORS_ORIGIN ?? "";
  if (cors.includes("d5markets.xyz") || (isProduction && !cors.includes("d5markets.vercel.app"))) {
    return "d5markets.xyz";
  }
  if (isProduction || cors.includes("d5markets.vercel.app")) {
    return "d5markets.vercel.app";
  }
  return "localhost";
}

function defaultWebauthnOriginList(rpId: string): string {
  if (!isProduction) {
    return "http://localhost:3000,http://127.0.0.1:3000";
  }
  const corsOrigins = parseOriginList(process.env.CORS_ORIGIN);
  const matchingCorsOrigins = corsOrigins.filter((origin) => originMatchesRpId(origin, rpId));
  if (matchingCorsOrigins.length > 0) {
    return matchingCorsOrigins.join(",");
  }
  return rpId === "d5markets.xyz"
    ? PRODUCTION_WEBAUTHN_ORIGINS
    : `https://${rpId}`;
}

export function assertProductionConfig(): void {
  const issues = getProductionConfigIssues({
    nodeEnv: config.nodeEnv,
    stellarNetwork: config.stellarNetwork,
    jwtSecret: config.jwtSecret,
    mmBotAuthSecret: config.mmBotAuthSecret,
    corsOrigin: config.corsOrigin,
    webauthnRpId: config.webauthnRpId,
    webauthnOrigins: config.webauthnOrigins,
    databaseUrl: config.databaseUrl,
    enableOnchainFillMirror: config.enableOnchainFillMirror,
    trustProxyHops: config.trustProxyHops,
    relayerMaxFeeStroops: config.relayerMaxFeeStroops,
  });
  if (issues.length > 0) {
    throw new Error(
      `Unsafe production configuration:\n- ${issues.join("\n- ")}`,
    );
  }
}
