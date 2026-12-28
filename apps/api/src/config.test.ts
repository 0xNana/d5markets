import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getProductionConfigIssues, parseOriginList } from "./config.js";

describe("production configuration guard", () => {
  it("allows local development defaults", () => {
    assert.deepEqual(
      getProductionConfigIssues({
        nodeEnv: "development",
        stellarNetwork: "testnet",
        jwtSecret: "d5markets-dev-secret-change-in-prod",
        mmBotAuthSecret: "d5-mm-bot-dev-secret",
        corsOrigin: "http://localhost:3000",
        webauthnRpId: "localhost",
        webauthnOrigins: ["http://localhost:3000"],
        databaseUrl: null,
        enableOnchainFillMirror: false,
        trustProxyHops: 0,
        relayerMaxFeeStroops: 10_000_000,
      }),
      [],
    );
  });

  it("rejects unsafe production secrets, wildcard CORS, and ephemeral persistence", () => {
    const issues = getProductionConfigIssues({
      nodeEnv: "production",
      stellarNetwork: "testnet",
      jwtSecret: "d5markets-dev-secret-change-in-prod",
      mmBotAuthSecret: "d5-mm-bot-dev-secret",
      corsOrigin: "*",
      webauthnRpId: "localhost",
      webauthnOrigins: ["http://localhost:3000"],
      databaseUrl: null,
      enableOnchainFillMirror: false,
      trustProxyHops: 0,
      relayerMaxFeeStroops: 10_000_000,
    });

    assert.deepEqual(issues, [
      "JWT_SECRET must contain at least 32 characters in production",
      "MM_BOT_AUTH_SECRET must contain at least 32 characters in production",
      "CORS_ORIGIN must contain explicit HTTPS origins in production",
      "WEBAUTHN_ORIGIN must contain explicit HTTPS origins in production",
      "WEBAUTHN_RP_ID must be a valid non-local domain in production",
      "DATABASE_URL is required in production",
    ]);
  });

  it("accepts explicit production secrets and persistent storage", () => {
    assert.deepEqual(
      getProductionConfigIssues({
        nodeEnv: "production",
        stellarNetwork: "testnet",
        jwtSecret: "a".repeat(48),
        mmBotAuthSecret: "b".repeat(48),
        corsOrigin: "https://d5markets.vercel.app",
        webauthnRpId: "d5markets.vercel.app",
        webauthnOrigins: ["https://d5markets.vercel.app"],
        databaseUrl: "postgresql://db.example/d5markets",
        enableOnchainFillMirror: false,
        trustProxyHops: 1,
        relayerMaxFeeStroops: 10_000_000,
      }),
      [],
    );
  });

  it("rejects WebAuthn origins outside the relying-party domain", () => {
    const issues = getProductionConfigIssues({
      nodeEnv: "production",
      stellarNetwork: "testnet",
      jwtSecret: "a".repeat(48),
      mmBotAuthSecret: "b".repeat(48),
      corsOrigin: "https://d5markets.vercel.app",
      webauthnRpId: "d5markets.vercel.app",
      webauthnOrigins: ["https://other.example.com"],
      databaseUrl: "postgresql://db.example/d5markets",
      enableOnchainFillMirror: false,
      trustProxyHops: 1,
      relayerMaxFeeStroops: 10_000_000,
    });

    assert.deepEqual(issues, [
      "WEBAUTHN_ORIGIN hosts must match WEBAUTHN_RP_ID in production",
    ]);
  });

  it("allows fail-closed on-chain settlement on Testnet in production", () => {
    const issues = getProductionConfigIssues({
      nodeEnv: "production",
      stellarNetwork: "testnet",
      jwtSecret: "a".repeat(48),
      mmBotAuthSecret: "b".repeat(48),
      corsOrigin: "https://d5markets.vercel.app",
      webauthnRpId: "d5markets.vercel.app",
      webauthnOrigins: ["https://d5markets.vercel.app"],
      databaseUrl: "postgresql://db.example/d5markets",
      enableOnchainFillMirror: true,
      trustProxyHops: 1,
      relayerMaxFeeStroops: 10_000_000,
    });

    assert.deepEqual(issues, []);
  });

  it("rejects on-chain fill settlement on Pubnet", () => {
    const issues = getProductionConfigIssues({
      nodeEnv: "production",
      stellarNetwork: "pubnet",
      jwtSecret: "a".repeat(48),
      mmBotAuthSecret: "b".repeat(48),
      corsOrigin: "https://d5markets.vercel.app",
      webauthnRpId: "d5markets.vercel.app",
      webauthnOrigins: ["https://d5markets.vercel.app"],
      databaseUrl: "postgresql://db.example/d5markets",
      enableOnchainFillMirror: true,
      trustProxyHops: 1,
      relayerMaxFeeStroops: 10_000_000,
    });

    assert.deepEqual(issues, [
      "ENABLE_ONCHAIN_FILL_MIRROR is only allowed on Stellar Testnet",
    ]);
  });

  it("parses comma-separated CORS and WebAuthn origins", () => {
    assert.deepEqual(
      parseOriginList(
        " https://d5markets.xyz, https://app.d5markets.xyz, ,https://docs.d5markets.xyz,https://d5markets.vercel.app, ",
      ),
      [
        "https://d5markets.xyz",
        "https://app.d5markets.xyz",
        "https://docs.d5markets.xyz",
        "https://d5markets.vercel.app",
      ],
    );
    assert.deepEqual(parseOriginList(""), []);
    assert.deepEqual(parseOriginList(" , , "), []);
  });

  it("accepts comma-separated production CORS and WebAuthn origins for d5markets.xyz", () => {
    assert.deepEqual(
      getProductionConfigIssues({
        nodeEnv: "production",
        stellarNetwork: "testnet",
        jwtSecret: "a".repeat(48),
        mmBotAuthSecret: "b".repeat(48),
        corsOrigin:
          "https://d5markets.xyz, https://app.d5markets.xyz, https://docs.d5markets.xyz, https://d5markets.vercel.app",
        webauthnRpId: "d5markets.xyz",
        webauthnOrigins: parseOriginList(
          "https://d5markets.xyz, https://app.d5markets.xyz, https://docs.d5markets.xyz",
        ),
        databaseUrl: "postgresql://db.example/d5markets",
        enableOnchainFillMirror: false,
        trustProxyHops: 1,
        relayerMaxFeeStroops: 10_000_000,
      }),
      [],
    );
  });

  it("rejects unsafe proxy depth and fee ceilings in every environment", () => {
    const issues = getProductionConfigIssues({
      nodeEnv: "development",
      stellarNetwork: "testnet",
      jwtSecret: "development",
      mmBotAuthSecret: "development",
      corsOrigin: "http://localhost:3000",
      webauthnRpId: "localhost",
      webauthnOrigins: ["http://localhost:3000"],
      databaseUrl: null,
      enableOnchainFillMirror: false,
      trustProxyHops: 99,
      relayerMaxFeeStroops: 0,
    });

    assert.deepEqual(issues, [
      "TRUST_PROXY_HOPS must be an integer from 0 to 10",
      "RELAYER_MAX_FEE_STROOPS must be a positive integer",
    ]);
  });
});
