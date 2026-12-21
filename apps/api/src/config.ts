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

  vaultContractId:
    process.env.D5_VAULT_CONTRACT_ID ??
    "CCSPWYSW4WNKRWNU3KEKXWEORQ4TGLC6IF65PULDA7E4JCOSZAVMN7I6",
  oracleGuardContractId:
    process.env.D5_ORACLE_GUARD_CONTRACT_ID ??
    "CBVI4CSQNFP3ARJ6V6RJ7KEIIKJTIMDVYPQHUQ34R5GSKHNI7NAL6KPJ",
  marketSettlementContractId:
    process.env.D5_MARKET_SETTLEMENT_CONTRACT_ID ??
    "CAVK3Q3IZOIONZCL3VHXP75XBKNW6O6NIKEUP3ICIKFBHKOPZCO3HVGW",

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
  mmBotSecretKey: process.env.MM_BOT_SECRET_KEY ?? "",
  x402AgentDemoSeedDollars: Number(process.env.X402_AGENT_DEMO_SEED_DOLLARS ?? 0),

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
  testnetUsdcInventorySecretKey: process.env.TESTNET_USDC_INVENTORY_SECRET_KEY ?? "",
  relayerEnabled: process.env.ENABLE_SMART_ACCOUNT_RELAYER !== "false",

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
