import crypto from "node:crypto";
import express, { type NextFunction, type Request, type Response, type Router } from "express";
import {
  BatchCancelOrdersSchema,
  BatchCreateOrdersSchema,
  BundleOrderSchema,
  CreateBoostSchema,
  CreateOrderSchema,
  CurveQuoteRequestSchema,
  CurveTradeRequestSchema,
  CopyTakeSchema,
  CreateTakeSchema,
  BotAuthSchema,
  FaucetRequestSchema,
  MarketQuickBuySchema,
  PasskeyLoginOptionsSchema,
  PasskeyLoginVerifySchema,
  PasskeyRecoveryOptionsSchema,
  PasskeyRecoveryVerifySchema,
  PasskeyRegisterOptionsSchema,
  PasskeyRegisterVerifySchema,
  BindSmartAccountSchema,
  ConfirmSessionKeySchema,
  ConfirmVaultDepositSchema,
  ConfirmVaultWithdrawalSchema,
  getEloTier,
  stroopsToDollarsStr,
} from "@d5markets/shared";
import type {
  AuthenticationResponseJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { config } from "../config.js";
import { createRateLimiter, type RateLimitStore } from "../middleware/rate-limit.js";
import { resolveOracleGuardSecondaryOracle } from "../services/oracle-guard.js";
import {
  ApiError,
  hasOnchainTradingSigner,
  type MatchingEngine,
} from "../services/matching-engine.js";
import type { StellarClient } from "../services/stellar-client.js";
import { buildSessionKeyPrepareResponse } from "../services/session-key-prepare.js";
import type { CurveMarketService } from "../services/curve-market.js";
import { UnknownPasskeyCredentialError, WebAuthnService } from "../services/webauthn.js";
import {
  encryptSecret,
  generateSessionKeypair,
} from "../services/session-crypto.js";

interface AuthedRequest extends Request {
  auth?: {
    userId: string;
    apiKeyId?: string;
    permissions: Array<"read" | "trade">;
  };
}

export function createApiRouter(
  engine: MatchingEngine,
  stellar: StellarClient,
  webauthn: WebAuthnService = new WebAuthnService(),
  rateLimitStore?: RateLimitStore,
  curves?: CurveMarketService,
): Router {
  const router = express.Router();
  const passkeyOptionsLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 20,
    message: "Too many passkey option requests. Try again shortly.",
    keyPrefix: "auth-passkey-options",
    store: rateLimitStore,
  });
  const passkeyVerifyLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: "Too many passkey verification attempts. Try again shortly.",
    keyPrefix: "auth-passkey-verify",
    store: rateLimitStore,
  });
  const sessionKeyAdminLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 12,
    message: "Too many smart-account recovery transactions. Try again shortly.",
    keyPrefix: "session-key-admin-action",
    store: rateLimitStore,
    keyFromRequest: (req) =>
      (req as AuthedRequest).auth?.userId ?? req.ip ?? "unknown",
  });
  const guestAuthLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: 10,
    message: "Too many guest sessions requested. Try again shortly.",
    keyPrefix: "auth-guest",
    store: rateLimitStore,
  });
  const botAuthLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: 5,
    message: "Too many bot authentication attempts. Try again shortly.",
    keyPrefix: "auth-bot",
    store: rateLimitStore,
  });

  const requireAuth = (neededPermission?: "read" | "trade") => {
    return (req: AuthedRequest, res: Response, next: NextFunction): void => {
      const header = req.headers.authorization;
      const token = header?.startsWith("Bearer ") ? header.slice(7).trim() : null;
      if (!token) {
        res.status(401).json({ code: "UNAUTHORIZED", message: "Missing Bearer token or API key" });
        return;
      }
      const resolved = engine.resolveAuthToken(token);
      if (!resolved) {
        res.status(401).json({ code: "UNAUTHORIZED", message: "Invalid Bearer token or API key" });
        return;
      }
      if (neededPermission && !resolved.permissions.includes(neededPermission)) {
        res.status(403).json({ code: "FORBIDDEN", message: `Requires ${neededPermission} permission` });
        return;
      }
      req.auth = resolved;
      next();
    };
  };

  const syncOnchainOrderCollateral = async (userId: string, marketTicker: string) => {
    const user = engine.requireUser(userId);
    const window = engine.windows.get(marketTicker);
    if (
      !config.enableOnchainFillMirror ||
      window?.category !== "crypto" ||
      (user.accountKind !== "smart-account" && user.accountKind !== "bot")
    ) {
      return;
    }
    if (user.accountKind === "smart-account") {
      if (!user.sessionKeyPublic || !user.sessionKeySecretEnc) {
        throw new ApiError(
          409,
          "SETTLEMENT_SESSION_NOT_READY",
          "Confirm passkey once to enable instant trading, then retry.",
        );
      }
      const settlementRuleReady = await stellar.hasSmartAccountContextSigners({
        account: user.stellarAddress,
        requirements: [
          {
            contextTarget: config.marketSettlementContractId,
            verifier: config.smartAccountEd25519Verifier,
            publicKeyHex: user.sessionKeyPublic,
          },
        ],
      });
      if (!settlementRuleReady) {
        throw new ApiError(
          409,
          "SETTLEMENT_AUTHORIZATION_NOT_READY",
          "Confirm passkey once to enable instant trading, then retry.",
        );
      }
    }
    const available = await stellar.readVaultBalance(user.stellarAddress);
    if (available === null) {
      engine.updateVaultState(userId, { vaultAvailableStroops: 0n });
      throw new ApiError(
        503,
        "D5VAULT_BALANCE_UNAVAILABLE",
        "Could not verify D5Vault USDC collateral. Try the trade again shortly.",
      );
    }
    engine.updateVaultState(userId, { vaultAvailableStroops: available });
  };

  const syncSmartAccountVaultBalance = async (user: ReturnType<MatchingEngine["requireUser"]>) => {
    if (user.accountKind !== "smart-account") return null;
    let available: bigint | null;
    try {
      available = await stellar.readVaultBalance(user.stellarAddress);
    } catch {
      engine.updateVaultState(user.userId, { vaultAvailableStroops: 0n });
      return null;
    }
    if (available !== null) {
      engine.updateVaultState(user.userId, { vaultAvailableStroops: available });
    } else {
      engine.updateVaultState(user.userId, { vaultAvailableStroops: 0n });
    }
    return available;
  };

  // --- Exchange & Public Market Data -----------------------------------------

  router.get("/exchange/status", async (_req, res) => {
    const onchain = await stellar.readOracleGuardStatus();
    const reflectorOnly = config.oracleReflectorOnly;
    const onchainSecondary = resolveOracleGuardSecondaryOracle(
      onchain.config,
      config.secondaryOracleId,
      reflectorOnly,
    );
    const deviationGuardEnabled = Boolean(onchainSecondary);
    const pythRefreshEnabled =
      !reflectorOnly && Boolean(config.secondaryOracleId);
    res.json({
      exchange_active: true,
      trading_active: true,
      onchain_fill_mirror_enabled: config.enableOnchainFillMirror,
      network: config.stellarNetwork,
      contracts: {
        vault: config.vaultContractId,
        oracle_guard: config.oracleGuardContractId,
        market_settlement: config.marketSettlementContractId,
        usdc_sac: config.usdcSacContractId,
        reflector_oracle: config.reflectorOracleId,
        secondary_oracle: onchainSecondary,
      },
      oracle_guard: {
        contract_id: config.oracleGuardContractId,
        admin: onchain.config?.admin ?? null,
        primary_oracle:
          onchain.config?.primaryOracle ?? config.reflectorOracleId,
        secondary_oracle: onchainSecondary,
        reflector_only_mode: reflectorOnly,
        pyth_refresh_enabled: pythRefreshEnabled,
        max_staleness_secs: onchain.config?.maxStalenessSecs ?? null,
        max_deviation_bps: onchain.config?.maxDeviationBps ?? null,
        window_secs: onchain.config?.windowSecs ?? null,
        min_samples: onchain.config?.minSamples ?? null,
        lookback_records: onchain.config?.lookbackRecords ?? null,
        health_ok: onchain.health.ok,
        health_issues: onchain.health.issues,
        deviation_guard_enabled: deviationGuardEnabled,
        secondary_checked_symbols: deviationGuardEnabled
          ? ["BTC", "ETH", "SOL"]
          : [],
        single_source_symbols: deviationGuardEnabled
          ? ["XLM"]
          : ["BTC", "ETH", "SOL", "XLM"],
        explorer_url: `https://stellar.expert/explorer/testnet/contract/${config.oracleGuardContractId}`,
        note: !onchain.health.ok
          ? onchain.health.issues.join(" ")
          : reflectorOnly && deviationGuardEnabled
            ? "API is in Reflector-only mode, but OracleGuard still has a secondary oracle on-chain. Run scripts/disable-oracle-guard-secondary.sh as admin so BTC, ETH, and SOL boundaries succeed without Pyth."
            : reflectorOnly
              ? "OracleGuard boundaries use Reflector SEP-40 only; Pyth refresh is disabled."
              : deviationGuardEnabled
                ? "Pyth is cross-checked against Reflector for BTC, ETH, and SOL. XLM remains Reflector-only because the current Pyth access does not include XLM."
                : "OracleGuard is reading Reflector SEP-40 in single-oracle mode.",
      },
      ts_ms: Date.now(),
    });
  });

  router.get("/series", (_req, res) => {
    res.json({
      series: Array.from(engine.series.values()).filter((series) => series.status === "active"),
    });
  });

  router.get("/series/:ticker", (req, res) => {
    const s = engine.series.get(String(req.params.ticker));
    if (!s || s.status !== "active") {
      res.status(404).json({ code: "SERIES_NOT_FOUND", message: "Series not found" });
      return;
    }
    res.json({ series: s });
  });

  router.get("/markets", (req, res) => {
    const status = typeof req.query.status === "string" ? req.query.status : undefined;
    const seriesTicker =
      typeof req.query.series_ticker === "string" ? req.query.series_ticker : undefined;
    const category = typeof req.query.category === "string" ? req.query.category : undefined;
    const markets = engine
      .getMarkets({ status, series_ticker: seriesTicker, category })
      .filter((market) =>
        engine.series.get(market.series_ticker)?.status === "active" ||
        market.status === "settled",
      );
    res.json({ markets });
  });

  router.get("/curve-markets/:ticker", (req, res) => {
    if (!curves) {
      res.status(503).json({ code: "CURVE_UNAVAILABLE", message: "Curve markets are unavailable." });
      return;
    }
    res.json({ market: curves.getMarket(String(req.params.ticker)) });
  });

  router.post("/curve-markets/:ticker/quote", (req, res) => {
    if (!curves) {
      res.status(503).json({ code: "CURVE_UNAVAILABLE", message: "Curve markets are unavailable." });
      return;
    }
    const parsed = CurveQuoteRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ code: "INVALID_CURVE_QUOTE", message: parsed.error.message });
      return;
    }
    res.json({ quote: curves.quote(String(req.params.ticker), parsed.data) });
  });

  router.post("/curve-markets/:ticker/trade", requireAuth("trade"), async (req: AuthedRequest, res) => {
    if (!curves) {
      res.status(503).json({ code: "CURVE_UNAVAILABLE", message: "Curve markets are unavailable." });
      return;
    }
    const parsed = CurveTradeRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ code: "INVALID_CURVE_TRADE", message: parsed.error.message });
      return;
    }
    const window = curves.resolveWindow(String(req.params.ticker));
    await syncOnchainOrderCollateral(req.auth!.userId, window.ticker);
    const position = curves.trade(req.auth!.userId, window.ticker, parsed.data);
    res.status(201).json({ position });
  });

  router.get("/markets/:ticker", (req, res) => {
    const market = engine.windows.get(String(req.params.ticker));
    if (!market) {
      res.status(404).json({ code: "MARKET_NOT_FOUND", message: "Market not found" });
      return;
    }
    res.json({
      market,
      price_history: stellar.getRecentHistory(market.symbol).slice(-120),
    });
  });

  router.get("/markets/:ticker/orderbook", (req, res) => {
    const ticker = String(req.params.ticker);
    if (!engine.windows.has(ticker)) {
      res.status(404).json({ code: "MARKET_NOT_FOUND", message: "Market not found" });
      return;
    }
    const rawMode = req.query.mode;
    if (rawMode !== undefined && rawMode !== "live" && rawMode !== "paper") {
      res.status(400).json({ code: "INVALID_EXECUTION_MODE", message: "mode must be live or paper" });
      return;
    }
    res.json({ orderbook: engine.getOrderbook(ticker, rawMode as "live" | "paper" | undefined) });
  });

  router.get("/markets/:ticker/trades", (req, res) => {
    const ticker = String(req.params.ticker);
    const limit = Math.min(200, Number(req.query.limit ?? 50) || 50);
    const rawMode = req.query.mode;
    if (rawMode !== undefined && rawMode !== "live" && rawMode !== "paper") {
      res.status(400).json({ code: "INVALID_EXECUTION_MODE", message: "mode must be live or paper" });
      return;
    }
    res.json({ trades: engine.getTradesForMarket(ticker, limit, rawMode as "live" | "paper" | undefined) });
  });

  router.get("/boosts/trades", (req, res) => {
    const limit = Math.min(100, Number(req.query.limit ?? 50) || 50);
    res.json({ boosts: engine.getPublicBoostTrades(limit) });
  });

  // --- Passkey / Guest / Bot Authentication -----------------------------------

  router.post("/auth/passkey", (_req, res) => {
    res.status(410).json({
      code: "PASSKEY_FLOW_REQUIRED",
      message:
        "Unverified stellar_address login is disabled. Use /auth/passkey/register or /auth/passkey/login with a WebAuthn challenge.",
    });
  });

  router.post("/auth/passkey/register/options", passkeyOptionsLimiter, async (req, res) => {
    const parsed = PasskeyRegisterOptionsSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ code: "BAD_REQUEST", message: parsed.error.message });
      return;
    }
    const username =
      parsed.data.username ?? `Orbit${crypto.randomBytes(3).toString("hex")}`;
    try {
      const result = await webauthn.createRegistrationOptions(username);
      res.json(result);
    } catch (err) {
      res.status(400).json({ code: "PASSKEY_OPTIONS_FAILED", message: (err as Error).message });
    }
  });

  router.post("/auth/passkey/register/verify", passkeyVerifyLimiter, async (req, res) => {
    const parsed = PasskeyRegisterVerifySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ code: "BAD_REQUEST", message: parsed.error.message });
      return;
    }
    try {
      const credential = await webauthn.verifyRegistration({
        challengeId: parsed.data.challenge_id,
        response: parsed.data.credential as unknown as RegistrationResponseJSON,
      });
      const requestedContract = parsed.data.smart_account_contract_id;
      if (requestedContract && !(await stellar.contractExists(requestedContract))) {
        res.status(400).json({
          code: "SMART_ACCOUNT_NOT_FOUND",
          message: "smart_account_contract_id is not a deployed contract on Stellar Testnet",
        });
        return;
      }
      const stellarAddress =
        requestedContract ??
        `PASSKEY${crypto.createHash("sha256").update(credential.id).digest("hex").slice(0, 49).toUpperCase()}`;
      const user = engine.ensureUser({
        username: parsed.data.username,
        stellarAddress,
        credentialId: credential.id,
        accountKind: requestedContract ? "smart-account" : "passkey",
      });
      if (requestedContract) {
        engine.bindSmartAccount(user.userId, requestedContract, credential.id);
        await syncSmartAccountVaultBalance(user);
      }
      webauthn.saveCredential(user.userId, credential);
      const token = engine.issueSessionToken(user.userId);
      res.status(201).json({
        token,
        user: formatUserSummary(user, engine),
        credential_id: credential.id,
      });
    } catch (err) {
      res.status(401).json({ code: "PASSKEY_REGISTER_FAILED", message: (err as Error).message });
    }
  });

  router.post("/auth/passkey/login/options", passkeyOptionsLimiter, async (req, res) => {
    const parsed = PasskeyLoginOptionsSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ code: "BAD_REQUEST", message: parsed.error.message });
      return;
    }
    try {
      const result = await webauthn.createAuthenticationOptions(parsed.data.credential_id);
      res.json(result);
    } catch (err) {
      if (err instanceof UnknownPasskeyCredentialError) {
        res.status(404).json({ code: "UNKNOWN_PASSKEY_CREDENTIAL", message: err.message });
        return;
      }
      res.status(400).json({ code: "PASSKEY_OPTIONS_FAILED", message: (err as Error).message });
    }
  });

  router.post("/auth/passkey/recovery/options", passkeyOptionsLimiter, async (req, res) => {
    const parsed = PasskeyRecoveryOptionsSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ code: "BAD_REQUEST", message: parsed.error.message });
      return;
    }
    if (!(await stellar.contractExists(parsed.data.contract_id))) {
      res.status(404).json({
        code: "SMART_ACCOUNT_NOT_FOUND",
        message: "That smart account is not deployed on Stellar Testnet.",
      });
      return;
    }
    const signers = await stellar.getSmartAccountPasskeySigners(parsed.data.contract_id);
    if (signers.length === 0) {
      res.status(403).json({
        code: "PASSKEY_RECOVERY_NOT_AVAILABLE",
        message: "This smart account has no recoverable D5 passkey signer.",
      });
      return;
    }
    try {
      const result = await webauthn.createSmartAccountRecoveryOptions({
        contractId: parsed.data.contract_id,
        credentialIds: signers.map((signer) => signer.credentialId),
        credentialId: parsed.data.credential_id,
      });
      res.json(result);
    } catch {
      res.status(400).json({
        code: "PASSKEY_RECOVERY_OPTIONS_FAILED",
        message: "Could not start smart-account passkey recovery.",
      });
    }
  });

  router.post("/auth/passkey/recovery/verify", passkeyVerifyLimiter, async (req, res) => {
    const parsed = PasskeyRecoveryVerifySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ code: "BAD_REQUEST", message: parsed.error.message });
      return;
    }
    try {
      const signers = await stellar.getSmartAccountPasskeySigners(
        parsed.data.contract_id,
      );
      if (signers.length === 0) {
        res.status(403).json({
          code: "PASSKEY_RECOVERY_NOT_AVAILABLE",
          message: "This smart account has no recoverable D5 passkey signer.",
        });
        return;
      }
      const verified = await webauthn.verifySmartAccountRecovery({
        challengeId: parsed.data.challenge_id,
        contractId: parsed.data.contract_id,
        response: parsed.data.credential as unknown as AuthenticationResponseJSON,
        signers,
      });
      const existingUserId = engine.usersByAddress.get(parsed.data.contract_id);
      const storedCredential = webauthn.getCredential(verified.credentialId);
      if (storedCredential && storedCredential.userId !== existingUserId) {
        res.status(409).json({
          code: "PASSKEY_ALREADY_LINKED",
          message: "This passkey is already linked to another D5 account.",
        });
        return;
      }
      const user = engine.ensureUser({
        stellarAddress: parsed.data.contract_id,
        accountKind: "smart-account",
      });
      engine.bindSmartAccount(user.userId, parsed.data.contract_id, verified.credentialId);
      webauthn.saveCredential(user.userId, {
        id: verified.credentialId,
        publicKey: Uint8Array.from(verified.publicKey),
        counter: verified.counter,
      });
      await syncSmartAccountVaultBalance(user);
      const token = engine.issueSessionToken(user.userId);
      res.json({
        token,
        user: formatUserSummary(user, engine),
        credential_id: verified.credentialId,
        public_key: Buffer.from(verified.publicKey).toString("hex"),
      });
    } catch {
      res.status(401).json({
        code: "PASSKEY_RECOVERY_FAILED",
        message: "This passkey could not be verified for the smart account.",
      });
    }
  });

  router.post("/auth/passkey/login/verify", passkeyVerifyLimiter, async (req, res) => {
    const parsed = PasskeyLoginVerifySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ code: "BAD_REQUEST", message: parsed.error.message });
      return;
    }
    try {
      const verified = await webauthn.verifyAuthentication({
        challengeId: parsed.data.challenge_id,
        response: parsed.data.credential as unknown as AuthenticationResponseJSON,
      });
      const user = engine.requireUser(verified.userId);
      await syncSmartAccountVaultBalance(user);
      const token = engine.issueSessionToken(user.userId);
      res.json({
        token,
        user: formatUserSummary(user, engine),
        credential_id: verified.credentialId,
      });
    } catch (err) {
      if (err instanceof UnknownPasskeyCredentialError) {
        res.status(404).json({ code: "UNKNOWN_PASSKEY_CREDENTIAL", message: err.message });
        return;
      }
      res.status(401).json({ code: "PASSKEY_LOGIN_FAILED", message: (err as Error).message });
    }
  });

  router.post("/auth/session/revoke", (req, res) => {
    const header = req.headers.authorization;
    const token = header?.startsWith("Bearer ") ? header.slice(7).trim() : "";
    if (!token) {
      res.status(401).json({ code: "UNAUTHORIZED", message: "Missing Bearer token" });
      return;
    }
    res.json({ revoked: engine.revokeSessionToken(token) });
  });

  router.post("/auth/guest", guestAuthLimiter, (req, res) => {
    const bodyUsername =
      typeof req.body?.username === "string" && req.body.username.trim().length >= 3
        ? req.body.username.trim().slice(0, 24)
        : undefined;
    const pseudoAddress = `GD5DEMO${crypto.randomBytes(24).toString("hex").toUpperCase().slice(0, 49)}`;
    const user = engine.ensureUser({
      username: bodyUsername,
      stellarAddress: pseudoAddress,
      accountKind: "guest",
    });
    const token = engine.issueSessionToken(user.userId);
    res.status(201).json({
      token,
      user: formatUserSummary(user, engine),
      demo: true,
    });
  });

  router.post("/auth/passkey/smart-account", requireAuth("trade"), async (req: AuthedRequest, res) => {
    const parsed = BindSmartAccountSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ code: "BAD_REQUEST", message: parsed.error.message });
      return;
    }
    const exists = await stellar.contractExists(parsed.data.contract_id);
    if (!exists) {
      res.status(400).json({
        code: "SMART_ACCOUNT_NOT_FOUND",
        message: "That C... address is not a deployed contract on Stellar Testnet.",
      });
      return;
    }
    const currentUser = engine.requireUser(req.auth!.userId);
    const provenanceCredentialId = parsed.data.credential_id ?? currentUser.credentialId;
    if (parsed.data.wallet_provenance) {
      const credential = provenanceCredentialId
        ? webauthn.getCredential(provenanceCredentialId)
        : undefined;
      if (!credential || credential.userId !== currentUser.userId) {
        res.status(403).json({
          code: "PASSKEY_OWNERSHIP_REQUIRED",
          message: "Wallet provenance can only be stored for the authenticated user's passkey.",
        });
        return;
      }
    }
    const user = engine.bindSmartAccount(
      req.auth!.userId,
      parsed.data.contract_id,
      parsed.data.credential_id,
    );
    await syncSmartAccountVaultBalance(user);
    if (parsed.data.wallet_provenance) {
      const credentialId = provenanceCredentialId;
      if (!credentialId) {
        res.status(400).json({
          code: "PASSKEY_REQUIRED",
          message: "A passkey credential is required to store wallet provenance.",
        });
        return;
      }
      // Clients verify this cached claim against immutable ledger history before connecting.
      try {
        webauthn.saveWalletProvenance(req.auth!.userId, credentialId, {
          contractId: parsed.data.contract_id,
          birthWasmHash: parsed.data.wallet_provenance.birth_wasm_hash,
          creationTransactionHash: parsed.data.wallet_provenance.creation_transaction_hash,
          creationLedger: parsed.data.wallet_provenance.creation_ledger,
          birthConstructorArgsHash: parsed.data.wallet_provenance.birth_constructor_args_hash,
        });
      } catch (err) {
        res.status(403).json({
          code: "PASSKEY_OWNERSHIP_REQUIRED",
          message: (err as Error).message,
        });
        return;
      }
    }
    res.json({ user: formatUserSummary(user, engine) });
  });

  router.get("/auth/passkey/provenance", requireAuth("trade"), (req: AuthedRequest, res) => {
    const user = engine.requireUser(req.auth!.userId);
    const credentialId = user.credentialId;
    const stored = credentialId ? webauthn.getCredential(credentialId) : undefined;
    const walletProvenance =
      credentialId && stored?.userId === user.userId
        ? webauthn.getWalletProvenance(user.userId, credentialId)
        : null;
    const provenance =
      walletProvenance?.contractId === user.stellarAddress ? walletProvenance : null;

    res.json({
      credential_id: credentialId,
      contract_id: user.stellarAddress,
      public_key: provenance && stored
        ? Buffer.from(stored.credential.publicKey).toString("hex")
        : null,
      wallet_provenance: provenance
        ? {
            birth_wasm_hash: provenance.birthWasmHash,
            creation_transaction_hash: provenance.creationTransactionHash,
            creation_ledger: provenance.creationLedger,
            birth_constructor_args_hash: provenance.birthConstructorArgsHash,
          }
        : null,
    });
  });

  router.post("/auth/session-key/prepare", requireAuth("trade"), (req: AuthedRequest, res) => {
    const user = engine.requireUser(req.auth!.userId);
    if (user.accountKind !== "smart-account") {
      res.status(400).json({
        code: "SMART_ACCOUNT_REQUIRED",
        message: "Session keys are only issued for passkey smart accounts.",
      });
      return;
    }
    let publicKey = user.sessionKeyPublic;
    if (!publicKey || !user.sessionKeySecretEnc) {
      const generated = generateSessionKeypair();
      publicKey = generated.publicKeyHex;
      engine.setSessionKey(user.userId, publicKey, encryptSecret(generated.secret));
    }
    try {
      res.json(
        buildSessionKeyPrepareResponse({
          publicKey,
          verifier: config.smartAccountEd25519Verifier,
          vaultContractId: config.vaultContractId,
          marketSettlementContractId: config.marketSettlementContractId,
          usdcContractId: config.usdcSacContractId,
        }),
      );
    } catch (err) {
      res.status(500).json({
        code: "SETTLEMENT_CONTRACT_MISCONFIGURED",
        message: (err as Error).message,
      });
    }
  });

  router.post(
    "/auth/session-key/admin-action",
    requireAuth("trade"),
    sessionKeyAdminLimiter,
    async (req: AuthedRequest, res) => {
      const user = engine.requireUser(req.auth!.userId);
      if (
        user.accountKind !== "smart-account" ||
        !user.sessionKeyPublic ||
        !user.sessionKeySecretEnc
      ) {
        res.status(400).json({
          code: "SESSION_KEY_NOT_READY",
          message: "The smart-account session key is not available for recovery.",
        });
        return;
      }
      const func = typeof req.body?.func === "string" ? req.body.func : null;
      const auth = Array.isArray(req.body?.auth) ? req.body.auth : null;
      if (
        !func ||
        func.length > 24_000 ||
        !auth ||
        auth.length !== 1 ||
        typeof auth[0] !== "string" ||
        auth[0].length > 12_000
      ) {
        res.status(400).json({
          code: "BAD_REQUEST",
          message: "A signed smart-account rule update is required.",
        });
        return;
      }
      try {
        const confirmed = await stellar.submitSessionKeyRuleRepair({
          account: user.stellarAddress,
          sessionKeyPublic: user.sessionKeyPublic,
          sessionSecretEnc: user.sessionKeySecretEnc,
          func,
          auth: auth as string[],
        });
        if (!confirmed) {
          res.status(422).json({
            code: "SESSION_KEY_RULE_REPAIR_REJECTED",
            message: "The signed rule update did not match this account's D5 session-key repair.",
          });
          return;
        }
        res.json({ tx_hash: confirmed.hash, status: "confirmed" });
      } catch {
        res.status(502).json({
          code: "SESSION_KEY_RULE_REPAIR_FAILED",
          message: "Stellar did not confirm the smart-account rule update. Retry once the network is healthy.",
        });
      }
    },
  );

  router.post("/auth/session-key/confirm", requireAuth("trade"), async (req: AuthedRequest, res) => {
    const parsed = ConfirmSessionKeySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ code: "BAD_REQUEST", message: parsed.error.message });
      return;
    }
    const user = engine.requireUser(req.auth!.userId);
    if (user.accountKind !== "smart-account") {
      res.status(400).json({
        code: "SMART_ACCOUNT_REQUIRED",
        message: "Session-key rules are only available to passkey smart accounts.",
      });
      return;
    }
    if (user.sessionKeyPublic !== parsed.data.public_key) {
      res.status(400).json({
        code: "SESSION_KEY_MISMATCH",
        message: "Confirmed public key does not match the prepared session key.",
      });
      return;
    }
    const sessionRulesReady = await stellar.hasSmartAccountContextSigners({
      account: user.stellarAddress,
      requirements: [
        {
          contextTarget: config.marketSettlementContractId,
          verifier: config.smartAccountEd25519Verifier,
          publicKeyHex: parsed.data.public_key,
        },
      ],
    });
    if (!sessionRulesReady) {
      res.status(409).json({
        code: "SESSION_KEY_RULES_INCOMPLETE",
        message: "The D5 settlement session rule is not installed yet.",
      });
      return;
    }
    res.json({
      session_key_ready: true,
      user: formatUserSummary(user, engine),
    });
  });

  router.post("/auth/bot", botAuthLimiter, (req, res) => {
    const secret = req.header("x-mm-bot-secret") ?? "";
    if (!config.mmBotAuthSecret || !secureStringEqual(secret, config.mmBotAuthSecret)) {
      res.status(401).json({ code: "UNAUTHORIZED", message: "Invalid market-maker bot secret" });
      return;
    }
    const parsed = BotAuthSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ code: "BAD_REQUEST", message: parsed.error.message });
      return;
    }
    const requested = (parsed.data.username ?? "D5_MarketMaker").trim();
    const isDemoTaker = requested.toLowerCase() === "d5_demotaker";
    const user = engine.ensureUser({
      userId: isDemoTaker ? "usr_demo_taker" : "usr_mm_quoter",
      username: isDemoTaker ? "D5_DemoTaker" : requested || "D5_MarketMaker",
      stellarAddress: isDemoTaker
        ? "GD5DEMOTAKERSTELLARTESTNET00000000000000000000000004"
        : "GD5MMQUOTERSTELLARTESTNET000000000000000000000000003",
      initialCashStroops: 1_000_000n * 10_000_000n,
      initialCreditStroops: 0n,
      accountKind: "bot",
    });
    const token = engine.issueSessionToken(user.userId);
    res.status(201).json({
      token,
      user: formatUserSummary(user, engine),
    });
  });

  // --- Portfolio, Balances, Faucet & API Keys --------------------------------

  router.get("/portfolio/account", requireAuth("read"), async (req: AuthedRequest, res) => {
    const user = engine.requireUser(req.auth!.userId);
    if (user.accountKind === "smart-account") {
      const vault = await syncSmartAccountVaultBalance(user);
      if (vault === null) {
        throw new ApiError(
          503,
          "D5VAULT_BALANCE_UNAVAILABLE",
          "Could not verify D5Vault USDC balance. Try again shortly.",
        );
      }
    }
    res.json({ account: formatUserSummary(user, engine) });
  });

  router.get("/portfolio/balance", requireAuth("read"), async (req: AuthedRequest, res) => {
    const user = engine.requireUser(req.auth!.userId);
    const livePasskeyAccount = user.accountKind === "passkey" || user.accountKind === "smart-account";
    const liveVaultAccount = livePasskeyAccount || hasOnchainTradingSigner(user);
    let vaultAvailable = user.vaultAvailableStroops;
    if (user.accountKind === "smart-account" || hasOnchainTradingSigner(user)) {
      const live = await stellar.readVaultBalance(user.stellarAddress);
      if (live === null) {
        engine.updateVaultState(user.userId, { vaultAvailableStroops: 0n });
        throw new ApiError(
          503,
          "D5VAULT_BALANCE_UNAVAILABLE",
          "Could not verify D5Vault USDC balance. Try again shortly.",
        );
      }
      vaultAvailable = live;
      engine.updateVaultState(user.userId, { vaultAvailableStroops: live });
    }
    const buyingPower = liveVaultAccount
      ? engine.getAvailableVaultBuyingPowerStroops(user)
      : engine.getAvailableBuyingPowerStroops(user);
    res.json({
      balance: {
        cash: stroopsToDollarsStr(liveVaultAccount ? 0n : user.cashStroops),
        held: stroopsToDollarsStr(liveVaultAccount ? 0n : user.heldStroops),
        buying_power: stroopsToDollarsStr(buyingPower),
        vault_buying_power: stroopsToDollarsStr(engine.getAvailableVaultBuyingPowerStroops(user)),
        trade_credit: stroopsToDollarsStr(liveVaultAccount ? 0n : user.tradeCreditStroops),
        vault_available: stroopsToDollarsStr(vaultAvailable),
        last_vault_tx: user.lastVaultTx,
        currency: "USDC",
        network: config.stellarNetwork,
        demo_cash: !liveVaultAccount,
      },
    });
  });

  router.get("/portfolio/vault", requireAuth("read"), async (req: AuthedRequest, res) => {
    const user = engine.requireUser(req.auth!.userId);
    const vault =
      user.accountKind === "guest"
        ? null
        : await stellar.readVaultBalance(user.stellarAddress);
    const walletUsdc =
      user.accountKind === "guest"
        ? null
        : await stellar.readTokenBalance(config.usdcSacContractId, user.stellarAddress);
    const [vaultWithdrawRulesReady, vaultDepositRulesReady, settlementRuleReady, sessionKeyRecoveryRequired] = await Promise.all([
      user.accountKind === "smart-account"
        ? stellar.hasSmartAccountContextSigners({
            account: user.stellarAddress,
            requirements: [
              {
                contextTarget: config.vaultContractId,
                verifier: config.smartAccountWebauthnVerifier,
              },
            ],
          })
        : Promise.resolve(false),
      user.accountKind === "smart-account"
        ? stellar.hasSmartAccountContextSigners({
            account: user.stellarAddress,
            requirements: [
              {
                contextTarget: config.vaultContractId,
                verifier: config.smartAccountWebauthnVerifier,
              },
              {
                contextTarget: config.usdcSacContractId,
                verifier: config.smartAccountWebauthnVerifier,
              },
            ],
          })
        : Promise.resolve(false),
      user.accountKind === "smart-account" && user.sessionKeyPublic
        ? stellar.hasSmartAccountContextSigners({
            account: user.stellarAddress,
            requirements: [
              {
                contextTarget: config.marketSettlementContractId,
                verifier: config.smartAccountEd25519Verifier,
                publicKeyHex: user.sessionKeyPublic,
              },
            ],
          })
        : Promise.resolve(false),
      user.accountKind === "smart-account"
        ? stellar.hasUnrecoverableDefaultSessionSigner({
            account: user.stellarAddress,
            sessionKeyPublic: user.sessionKeyPublic,
            sessionKeySecretAvailable: Boolean(user.sessionKeySecretEnc),
          })
        : Promise.resolve(false),
    ]);
    const onchainRulesReady = vaultDepositRulesReady && settlementRuleReady;
    if (vault !== null) {
      engine.updateVaultState(user.userId, { vaultAvailableStroops: vault });
    }
    res.json({
      account_kind: user.accountKind,
      stellar_address: user.stellarAddress,
      vault_contract: config.vaultContractId,
      usdc_sac: config.usdcSacContractId,
      vault_available: vault !== null ? stroopsToDollarsStr(vault) : null,
      wallet_usdc: walletUsdc !== null ? stroopsToDollarsStr(walletUsdc) : null,
      last_vault_tx: user.lastVaultTx,
      demo_cash: stroopsToDollarsStr(
        user.accountKind === "passkey" ||
          user.accountKind === "smart-account" ||
          hasOnchainTradingSigner(user)
          ? 0n
          : user.cashStroops,
      ),
      session_key_ready: Boolean(user.sessionKeyPublic && user.sessionKeySecretEnc),
      session_key_recovery_required: sessionKeyRecoveryRequired,
      vault_withdraw_rules_ready: vaultWithdrawRulesReady,
      vault_deposit_rules_ready: vaultDepositRulesReady,
      onchain_rules_ready: onchainRulesReady,
    });
  });

  router.post("/portfolio/vault/deposit/confirm", requireAuth("trade"), async (req: AuthedRequest, res) => {
    const parsed = ConfirmVaultDepositSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ code: "BAD_REQUEST", message: parsed.error.message });
      return;
    }
    const user = engine.requireUser(req.auth!.userId);
    if (user.accountKind !== "smart-account") {
      res.status(400).json({
        code: "SMART_ACCOUNT_REQUIRED",
        message: "D5Vault deposits require a passkey smart account.",
      });
      return;
    }
    const confirmed = await stellar.confirmTransaction(parsed.data.tx_hash);
    if (!confirmed) {
      res.status(400).json({
        code: "TX_NOT_CONFIRMED",
        message: "Deposit transaction was not confirmed on Stellar Testnet.",
      });
      return;
    }
    const vault = await stellar.readVaultBalance(user.stellarAddress);
    if (vault === null) {
      engine.updateVaultState(user.userId, { vaultAvailableStroops: 0n });
      throw new ApiError(
        503,
        "D5VAULT_BALANCE_UNAVAILABLE",
        "Deposit was confirmed, but D5Vault USDC balance could not be read. Refresh the account shortly.",
      );
    }
    engine.updateVaultState(user.userId, {
      vaultAvailableStroops: vault,
      lastVaultTx: confirmed.hash,
    });
    res.json({
      tx_hash: confirmed.hash,
      explorer_url: `https://stellar.expert/explorer/testnet/tx/${confirmed.hash}`,
      vault_available: stroopsToDollarsStr(vault),
      account: formatUserSummary(engine.requireUser(user.userId), engine),
    });
  });

  router.post("/portfolio/vault/withdraw/confirm", requireAuth("trade"), async (req: AuthedRequest, res) => {
    const parsed = ConfirmVaultWithdrawalSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ code: "BAD_REQUEST", message: parsed.error.message });
      return;
    }
    const user = engine.requireUser(req.auth!.userId);
    if (user.accountKind !== "smart-account") {
      res.status(400).json({
        code: "SMART_ACCOUNT_REQUIRED",
        message: "D5Vault withdrawals require a passkey smart account.",
      });
      return;
    }
    const confirmed = await stellar.confirmTransaction(parsed.data.tx_hash);
    if (!confirmed) {
      res.status(400).json({
        code: "TX_NOT_CONFIRMED",
        message: "Withdrawal transaction was not confirmed on Stellar Testnet.",
      });
      return;
    }
    const [vault, walletUsdc] = await Promise.all([
      stellar.readVaultBalance(user.stellarAddress),
      stellar.readTokenBalance(config.usdcSacContractId, user.stellarAddress),
    ]);
    if (vault === null || walletUsdc === null) {
      throw new ApiError(
        503,
        "VAULT_WITHDRAWAL_BALANCE_UNAVAILABLE",
        "Withdrawal was confirmed, but the updated USDC balances could not be read. Refresh the account shortly.",
      );
    }
    engine.updateVaultState(user.userId, {
      vaultAvailableStroops: vault,
      lastVaultTx: confirmed.hash,
    });
    res.json({
      tx_hash: confirmed.hash,
      explorer_url: `https://stellar.expert/explorer/testnet/tx/${confirmed.hash}`,
      vault_available: stroopsToDollarsStr(vault),
      wallet_usdc: stroopsToDollarsStr(walletUsdc),
      account: formatUserSummary(engine.requireUser(user.userId), engine),
    });
  });

  router.post("/portfolio/faucet", requireAuth("trade"), (req: AuthedRequest, res) => {
    const parsed = FaucetRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ code: "BAD_REQUEST", message: parsed.error.message });
      return;
    }
    const user = engine.faucetDeposit(req.auth!.userId, parsed.data.amount_dollars);
    res.json({
      credited_dollars: parsed.data.amount_dollars.toFixed(2),
      demo: true,
      note: "Demo cash for the off-chain matching engine. This does not deposit Testnet USDC into D5Vault.",
      balance: {
        cash: stroopsToDollarsStr(user.cashStroops),
        buying_power: stroopsToDollarsStr(engine.getAvailableBuyingPowerStroops(user)),
        trade_credit: stroopsToDollarsStr(user.tradeCreditStroops),
      },
    });
  });

  router.post("/portfolio/rewards/claim", requireAuth("trade"), (req: AuthedRequest, res) => {
    const result = engine.claimCreatorRewards(req.auth!.userId);
    res.json({
      claimed_dollars: result.claimed_dollars,
      points_spent: result.points_spent,
      account: formatUserSummary(result.user, engine),
    });
  });

  router.get("/portfolio/api-keys", requireAuth("read"), (req: AuthedRequest, res) => {
    const keys = Array.from(engine.apiKeysByHash.values())
      .filter((k) => k.userId === req.auth!.userId)
      .map(({ keyHash: _omit, ...rest }) => rest);
    res.json({ api_keys: keys });
  });

  router.post("/portfolio/api-keys", requireAuth("trade"), (req: AuthedRequest, res) => {
    const name = typeof req.body?.name === "string" && req.body.name.trim() ? req.body.name.trim() : "Trading Bot";
    const mode = req.body?.mode === "test" ? "test" : "live";
    const created = engine.createApiKey(req.auth!.userId, name, ["read", "trade"], mode);
    res.status(201).json(created);
  });

  router.get("/portfolio/fee-tier", requireAuth("read"), (req: AuthedRequest, res) => {
    const user = engine.requireUser(req.auth!.userId);
    res.json({
      taker_volume_30d_dollars: user.takerVolume30dDollars.toFixed(2),
      taker_effective_rate: engine.getUserTakerRate(user).toFixed(4),
      maker_contracts_30d: user.makerContracts30d.toFixed(2),
      maker_rebate_pct_crypto: engine.getUserMakerRebatePct(user, "crypto"),
      maker_rebate_pct_other: engine.getUserMakerRebatePct(user, "stocks"),
    });
  });

  // --- Orders & Execution ----------------------------------------------------

  router.get("/portfolio/orders", requireAuth("read"), (req: AuthedRequest, res) => {
    const status = typeof req.query.status === "string" ? req.query.status : undefined;
    const marketTicker =
      typeof req.query.market_ticker === "string" ? req.query.market_ticker : undefined;
    const clientOrderId =
      typeof req.query.client_order_id === "string" ? req.query.client_order_id : undefined;

    const orders = engine.getOrdersForUser(req.auth!.userId, {
      status,
      market_ticker: marketTicker,
      client_order_id: clientOrderId,
    });
    res.json({ orders });
  });

  router.get("/portfolio/orders/:orderId", requireAuth("read"), (req: AuthedRequest, res) => {
    const order = engine.getOrderById(req.auth!.userId, String(req.params.orderId));
    res.json({ order });
  });

  router.post("/portfolio/orders", requireAuth("trade"), async (req: AuthedRequest, res) => {
    const parsed = CreateOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ code: "INVALID_ORDER", message: parsed.error.message });
      return;
    }
    await syncOnchainOrderCollateral(req.auth!.userId, parsed.data.market_ticker);
    const order = await engine.placeOrder(
      req.auth!.userId,
      parsed.data,
      Boolean(req.auth!.apiKeyId),
    );
    res.status(201).json({ order });
  });

  router.post("/portfolio/orders/batch", requireAuth("trade"), async (req: AuthedRequest, res) => {
    const parsed = BatchCreateOrdersSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ code: "INVALID_BATCH", message: parsed.error.message });
      return;
    }
    const results = [];
    for (const item of parsed.data.orders) {
      try {
        await syncOnchainOrderCollateral(req.auth!.userId, item.market_ticker);
        results.push({
          order: await engine.placeOrder(
            req.auth!.userId,
            item,
            Boolean(req.auth!.apiKeyId),
          ),
        });
      } catch (err) {
        results.push({
          error: {
            code: err instanceof ApiError ? err.code : "ORDER_REJECTED",
            message: (err as Error).message,
            client_order_id: item.client_order_id,
          },
        });
      }
    }
    res.status(207).json({ results });
  });

  router.post("/portfolio/quick-buy", requireAuth("trade"), async (req: AuthedRequest, res) => {
    const parsed = MarketQuickBuySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ code: "INVALID_ORDER", message: parsed.error.message });
      return;
    }
    await syncOnchainOrderCollateral(req.auth!.userId, parsed.data.market_ticker);
    const result = await engine.quickMarketTrade(req.auth!.userId, parsed.data);
    res.status(201).json(result);
  });

  router.post("/portfolio/bundle", requireAuth("trade"), async (req: AuthedRequest, res) => {
    const parsed = BundleOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ code: "INVALID_BUNDLE", message: parsed.error.message });
      return;
    }
    const userId = req.auth!.userId;
    const picks = [];
    for (const pick of parsed.data.picks) {
      try {
        await syncOnchainOrderCollateral(userId, pick.market_ticker);
        const resPick = await engine.quickMarketTrade(userId, pick);
        picks.push({
          status: "filled" as const,
          market_ticker: pick.market_ticker,
          ...resPick,
        });
      } catch (err) {
        picks.push({
          status: "rejected" as const,
          market_ticker: pick.market_ticker,
          error: (err as Error).message,
        });
      }
    }
    if (parsed.data.take_body && picks.some((p) => p.status === "filled")) {
      const firstFilled = picks.find((p) => p.status === "filled");
      if (firstFilled && "order" in firstFilled) {
        engine.postTake(userId, {
          market_ticker: firstFilled.market_ticker,
          outcome: firstFilled.order.outcome,
          amount: firstFilled.spent_dollars,
          entry_price: firstFilled.avg_price,
          body: parsed.data.take_body,
        });
      }
    }
    res.status(201).json({ picks });
  });

  router.delete("/portfolio/orders/:orderId", requireAuth("trade"), (req: AuthedRequest, res) => {
    const order = engine.cancelOrder(req.auth!.userId, String(req.params.orderId));
    res.json({ order });
  });

  router.delete("/portfolio/orders", requireAuth("trade"), (req: AuthedRequest, res) => {
    const marketTicker =
      typeof req.query.market_ticker === "string" ? req.query.market_ticker : undefined;
    const seriesTicker =
      typeof req.query.series_ticker === "string" ? req.query.series_ticker : undefined;
    const canceled = engine.cancelAllOrders(req.auth!.userId, {
      market_ticker: marketTicker,
      series_ticker: seriesTicker,
    });
    res.json({ canceled });
  });

  router.delete("/portfolio/orders/batch", requireAuth("trade"), (req: AuthedRequest, res) => {
    const parsed = BatchCancelOrdersSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ code: "INVALID_BATCH", message: parsed.error.message });
      return;
    }
    const results = parsed.data.order_ids.map((orderId) => {
      try {
        return { order: engine.cancelOrder(req.auth!.userId, orderId) };
      } catch (err) {
        return {
          error: {
            code: err instanceof ApiError ? err.code : "ORDER_NOT_FOUND",
            message: (err as Error).message,
            order_id: orderId,
          },
        };
      }
    });
    res.json({ results });
  });

  // --- Positions, Fills & Boosts ---------------------------------------------

  router.get("/portfolio/positions", requireAuth("read"), (req: AuthedRequest, res) => {
    res.json({ positions: engine.getPositionsForUser(req.auth!.userId) });
  });

  router.get("/portfolio/curve-positions", requireAuth("read"), (req: AuthedRequest, res) => {
    if (!curves) {
      res.json({ positions: [] });
      return;
    }
    res.json({ positions: curves.getPositionsForUser(req.auth!.userId) });
  });

  router.get("/portfolio/fills", requireAuth("read"), (req: AuthedRequest, res) => {
    const limit = Math.min(200, Number(req.query.limit ?? 100) || 100);
    res.json({ fills: engine.getFillsForUser(req.auth!.userId, limit) });
  });

  router.get("/portfolio/boosts/quote", (req, res) => {
    const marketTicker = String(req.query.market_ticker ?? "");
    const outcome = req.query.outcome === "down" ? "down" : "up";
    const stake = Number(req.query.stake ?? 10);
    if (!marketTicker || !Number.isFinite(stake) || stake < 1 || stake > 100) {
      res.status(400).json({ code: "BAD_REQUEST", message: "Invalid market_ticker or stake (1..100)" });
      return;
    }
    res.json({ quote: engine.getQuoteForBoost(marketTicker, outcome, stake) });
  });

  router.get("/portfolio/boosts", requireAuth("read"), (req: AuthedRequest, res) => {
    res.json({ boosts: engine.getBoostsForUser(req.auth!.userId) });
  });

  router.get("/portfolio/boosts/:boostId", requireAuth("read"), (req: AuthedRequest, res) => {
    res.json({ boost: engine.getBoostById(req.auth!.userId, String(req.params.boostId)) });
  });

  router.post("/portfolio/boosts", requireAuth("trade"), (req: AuthedRequest, res) => {
    const parsed = CreateBoostSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ code: "INVALID_BOOST", message: parsed.error.message });
      return;
    }
    const boost = engine.placeBoostOrder(req.auth!.userId, parsed.data);
    res.status(201).json({ boost });
  });

  router.post("/portfolio/boosts/:boostId/sell", requireAuth("trade"), (req: AuthedRequest, res) => {
    const boost = engine.cashOutBoost(req.auth!.userId, String(req.params.boostId));
    res.json({ boost });
  });

  // --- Social Feed, Takes, ELO & Tournament ----------------------------------

  router.get("/social/feed", (req, res) => {
    const limit = Math.min(100, Number(req.query.limit ?? 50) || 50);
    res.json(engine.getRecentFeed(limit));
  });

  router.post("/social/takes", requireAuth("trade"), (req: AuthedRequest, res) => {
    const parsed = CreateTakeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ code: "BAD_REQUEST", message: parsed.error.message });
      return;
    }
    const take = engine.postTake(req.auth!.userId, parsed.data);
    res.status(201).json({ take });
  });

  router.post("/social/takes/:takeId/like", requireAuth("trade"), (req: AuthedRequest, res) => {
    const take = engine.likeTake(req.auth!.userId, String(req.params.takeId));
    res.json({ take });
  });

  router.post("/social/takes/:takeId/copy", requireAuth("trade"), async (req: AuthedRequest, res) => {
    const parsed = CopyTakeSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ code: "BAD_REQUEST", message: parsed.error.message });
      return;
    }
    const result = await engine.copyTake(
      req.auth!.userId,
      String(req.params.takeId),
      parsed.data.amount_dollars,
    );
    res.status(201).json(result);
  });

  router.get("/social/leaderboard", (req, res) => {
    const mode =
      req.query.mode === "pnl"
        ? "pnl"
        : req.query.mode === "tournament"
          ? "tournament"
          : "elo";
    res.json({ mode, leaderboard: engine.getLeaderboard(mode) });
  });

  router.get("/social/tournament", (_req, res) => {
    res.json({ tournament: engine.getSlidingTournament() });
  });

  router.get("/social/users/:username", async (req, res) => {
    const uid = engine.usersByUsername.get(String(req.params.username).toLowerCase());
    if (!uid) {
      res.status(404).json({ code: "NOT_FOUND", message: "Trader not found" });
      return;
    }
    const user = engine.requireUser(uid);
    if (hasOnchainTradingSigner(user)) {
      const vault = await stellar.readVaultBalance(user.stellarAddress);
      if (vault === null) {
        throw new ApiError(
          503,
          "D5VAULT_BALANCE_UNAVAILABLE",
          "Could not verify D5Vault USDC balance. Try again shortly.",
        );
      }
      engine.updateVaultState(user.userId, { vaultAvailableStroops: vault });
    }
    res.json({
      profile: formatUserSummary(user, engine),
      positions: engine.getPositionsForUser(uid),
    });
  });

  // Error handler for ApiError
  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ApiError) {
      res.status(err.statusCode).json({ code: err.code, message: err.message });
      return;
    }
    console.error("[api error]", err);
    res.status(500).json({ code: "INTERNAL_ERROR", message: "Internal server error" });
  });

  return router;
}

function secureStringEqual(value: string, expected: string): boolean {
  const valueBytes = Buffer.from(value);
  const expectedBytes = Buffer.from(expected);
  return valueBytes.length === expectedBytes.length && crypto.timingSafeEqual(valueBytes, expectedBytes);
}

function formatUserSummary(
  user: ReturnType<MatchingEngine["requireUser"]>,
  engine: MatchingEngine,
) {
  const tier = getEloTier(user.elo);
  const livePasskeyAccount = user.accountKind === "passkey" || user.accountKind === "smart-account";
  const onchainMarketMaker = hasOnchainTradingSigner(user);
  const liveVaultAccount = livePasskeyAccount || onchainMarketMaker;
  const onchainPositions = onchainMarketMaker ? engine.getPositionsForUser(user.userId) : null;
  const onchainFills = onchainMarketMaker
    ? engine.getFillsForUser(user.userId).filter((fill) => fill.onchain_status === "confirmed")
    : null;
  const settledOnchainPositions = onchainPositions?.filter((position) => position.settled_payout !== null);
  const onchainRealizedPnl = onchainPositions?.reduce(
    (sum, position) => sum + Number(position.realized_pnl),
    0,
  );
  const onchainVolume = onchainFills?.reduce(
    (sum, fill) => sum + Number(fill.price) * Number(fill.count),
    0,
  );
  return {
    user_id: user.userId,
    username: user.username,
    stellar_address: user.stellarAddress,
    account_kind: user.accountKind,
    avatar_seed: user.avatarSeed,
    cash: stroopsToDollarsStr(
      liveVaultAccount ? engine.getAvailableVaultBuyingPowerStroops(user) : user.cashStroops,
    ),
    buying_power: stroopsToDollarsStr(
      liveVaultAccount
        ? engine.getAvailableVaultBuyingPowerStroops(user)
        : engine.getAvailableBuyingPowerStroops(user),
    ),
    trade_credit: stroopsToDollarsStr(liveVaultAccount ? 0n : user.tradeCreditStroops),
    vault_available: stroopsToDollarsStr(user.vaultAvailableStroops),
    last_vault_tx: user.lastVaultTx,
    session_key_ready: Boolean(user.sessionKeyPublic),
    elo: user.elo,
    elo_tier: tier.label,
    wins: settledOnchainPositions
      ? settledOnchainPositions.filter((position) => Number(position.realized_pnl) >= 0).length
      : user.wins,
    losses: settledOnchainPositions
      ? settledOnchainPositions.filter((position) => Number(position.realized_pnl) < 0).length
      : user.losses,
    volume: onchainVolume?.toFixed(2) ?? user.volumeDollars.toFixed(2),
    realized_pnl:
      onchainRealizedPnl !== undefined
        ? onchainRealizedPnl.toFixed(2)
        : stroopsToDollarsStr(user.realizedPnlStroops),
    reward_points: user.rewardPoints,
  };
}
