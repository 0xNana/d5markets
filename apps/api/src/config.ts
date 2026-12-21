import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const apiEnvPath = path.resolve(__dirname, "../.env");
const rootEnvPath = path.resolve(__dirname, "../../../.env");

if (fs.existsSync(apiEnvPath)) {
  dotenv.config({ path: apiEnvPath });
} else if (fs.existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
}

export const config = {
  port: Number(process.env.PORT ?? 4000),
  corsOrigin: process.env.CORS_ORIGIN ?? "http://localhost:3000",
  databaseUrl: process.env.DATABASE_URL?.trim() || null,
  redisUrl: process.env.REDIS_URL ?? "redis://localhost:6379",
  jwtSecret: process.env.JWT_SECRET ?? "d5markets-dev-secret-change-in-prod",

  stellarNetwork: (process.env.STELLAR_NETWORK ?? "testnet") as "testnet" | "pubnet",
  stellarNetworkPassphrase:
    process.env.STELLAR_NETWORK_PASSPHRASE ?? "Test SDF Network ; September 2015",
  stellarRpcUrl: process.env.STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org",
  stellarHorizonUrl:
    process.env.STELLAR_HORIZON_URL ?? "https://horizon-testnet.stellar.org",

  usdcSacContractId:
    process.env.USDC_SAC_CONTRACT_ID ??
    "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  reflectorOracleId:
    process.env.REFLECTOR_CEX_ORACLE_ID ??
    "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63",
  /** Optional secondary SEP-40 oracle. Empty/unset keeps single-oracle Testnet operation. */
  secondaryOracleId: process.env.SECONDARY_ORACLE_ID?.trim() || null,

  vaultContractId: process.env.D5_VAULT_CONTRACT_ID ?? "",
  oracleGuardContractId: process.env.D5_ORACLE_GUARD_CONTRACT_ID ?? "",
  marketSettlementContractId: process.env.D5_MARKET_SETTLEMENT_CONTRACT_ID ?? "",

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

  adminSecretKey: process.env.ADMIN_SECRET_KEY ?? "",
  mmBotAuthSecret: process.env.MM_BOT_AUTH_SECRET ?? "d5-mm-bot-dev-secret",
  x402AgentDemoSeedDollars: Number(process.env.X402_AGENT_DEMO_SEED_DOLLARS ?? 0),

  webauthnRpName: process.env.WEBAUTHN_RP_NAME ?? "d5markets",
  webauthnRpId:
    process.env.WEBAUTHN_RP_ID ??
    (process.env.NODE_ENV === "production" ||
    (process.env.CORS_ORIGIN ?? "").includes("d5markets.vercel.app")
      ? "d5markets.vercel.app"
      : "localhost"),
  webauthnOrigins: (
    process.env.WEBAUTHN_ORIGIN ??
    (process.env.NODE_ENV === "production" ||
    (process.env.CORS_ORIGIN ?? "").includes("d5markets.vercel.app")
      ? "https://d5markets.vercel.app,http://localhost:3000"
      : "http://localhost:3000,http://127.0.0.1:3000")
  )
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
};
