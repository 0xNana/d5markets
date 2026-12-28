import http from "node:http";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { Redis } from "ioredis";
import { assertProductionConfig, config } from "./config.js";
import { WsHub } from "./services/ws-hub.js";
import { StellarClient } from "./services/stellar-client.js";
import { MatchingEngine } from "./services/matching-engine.js";
import { WindowScheduler } from "./services/window-scheduler.js";
import { WebAuthnService } from "./services/webauthn.js";
import { PersistenceService } from "./services/persistence.js";
import { seedDemoSocialActivity } from "./services/demo-social.js";
import { createApiRouter } from "./routes/api.js";
import { createX402Router } from "./routes/x402.js";
import { createRelayerRouter } from "./routes/relayer.js";
import { OnchainSettlementService } from "./services/onchain-settlement.js";
import { CurveMarketService } from "./services/curve-market.js";
import type { RateLimitStore } from "./middleware/rate-limit.js";

async function main(): Promise<void> {
  assertProductionConfig();
  const app = express();
  if (config.trustProxyHops > 0) app.set("trust proxy", config.trustProxyHops);
  app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
  const corsOrigins = Array.from(
    new Set([
      "https://d5markets.vercel.app",
      ...config.corsOrigin
        .split(",")
        .map((origin) => origin.trim())
        .filter((origin) => origin && origin !== "*"),
    ]),
  );
  app.use(cors({ origin: corsOrigins }));
  app.use(express.json({ limit: "64kb" }));

  // Optional Redis connection for pub/sub & health checks (non-fatal if offline)
  let redisConnected = false;
  const redis = new Redis(config.redisUrl, {
    family: 0,
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    retryStrategy: () => null,
  });
  redis.on("error", () => {
    redisConnected = false;
  });
  try {
    await redis.connect();
    redisConnected = true;
  } catch {
    console.warn("[redis] Unavailable — running with in-memory orderbook & feed");
  }
  const rateLimitStore: RateLimitStore | undefined = redisConnected
    ? {
        async increment(key, windowMs) {
          const result = (await redis.eval(
            "local count = redis.call('INCR', KEYS[1]); if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]); end; local ttl = redis.call('PTTL', KEYS[1]); return {count, ttl}",
            1,
            `d5:rate-limit:${key}`,
            windowMs,
          )) as [number | string, number | string];
          return {
            count: Number(result[0]),
            resetAfterMs: Math.max(1, Number(result[1])),
          };
        },
      }
    : undefined;

  const wsHub = new WsHub();
  const stellar = new StellarClient();
  const engine = new MatchingEngine(wsHub);
  const curves = new CurveMarketService(engine);
  const webauthn = new WebAuthnService();

  let persistence: PersistenceService | null = null;
  let persistenceMode: "postgres" | "memory" = "memory";
  if (!config.databaseUrl) {
    console.warn("[db] DATABASE_URL is not set — using in-memory persistence (state resets on restart)");
  } else {
    try {
      persistence = await PersistenceService.connect(config.databaseUrl);
      persistence.setCurveMarket(curves);
      await persistence.hydrate(engine, webauthn);
      const releasedHolds = engine.releaseUntradableOrderHolds();
      if (releasedHolds > 0) {
        console.warn(`[startup] released ${releasedHolds} stale resting order hold(s) on untradable windows`);
      }
      persistenceMode = "postgres";
      const schedule = () => persistence?.scheduleFlush(engine, webauthn);
      engine.setPersistHook(schedule);
      webauthn.setPersistHook(schedule);
      curves.setPersistHook(schedule);
      persistence.scheduleFlush(engine, webauthn);
      console.log("[db] Postgres persistence enabled");
    } catch (err) {
      console.error("[db] DATABASE_URL is set but Postgres could not be initialized:", err);
      process.exit(1);
    }
  }

  // Re-seed system accounts if they were missing from a fresh database
  engine.ensureUser({
    userId: "usr_mm_bot",
    username: "d5_Liquidity",
    stellarAddress: "GD5MMBOTLIQUIDITYPROVIDERSTELLARTESTNET0000000000000001",
    initialCashStroops: 1_000_000n * 10_000_000n,
    elo: 1420,
  });
  engine.ensureUser({
    userId: "usr_alpha_bot",
    username: "StellarQuoter",
    stellarAddress: "GD5ALPHAQUOTERSTELLARTESTNET00000000000000000000000002",
    initialCashStroops: 250_000n * 10_000_000n,
    elo: 1680,
  });

  wsHub.setAuthResolver((token) => engine.resolveAuthToken(token));
  wsHub.setCancelOnDisconnectHandler((userId) => {
    engine.cancelAllOrders(userId, { apiOnly: true });
  });

  const onchain = new OnchainSettlementService(engine, stellar);
  if (config.enableOnchainFillMirror) {
    if (!config.enableOnchainTx) {
      throw new Error(
        "ENABLE_ONCHAIN_FILL_MIRROR requires ENABLE_ONCHAIN_TX=true",
      );
    }
    if (!stellar.operatorKeypair && !stellar.adminKeypair) {
      throw new Error(
        "ENABLE_ONCHAIN_FILL_MIRROR requires OPERATOR_SECRET_KEY or ADMIN_SECRET_KEY",
      );
    }
    const [settlementContractExists, vaultContractExists] = await Promise.all([
      stellar.contractExists(config.marketSettlementContractId),
      stellar.contractExists(config.vaultContractId),
    ]);
    if (!settlementContractExists || !vaultContractExists) {
      throw new Error(
        "ENABLE_ONCHAIN_FILL_MIRROR requires deployed MarketSettlement and D5Vault contracts on the configured Stellar network",
      );
    }
  }
  const canceledLiveOrders = engine.cancelUnsafeLiveAccountOrders(config.enableOnchainFillMirror);
  if (canceledLiveOrders > 0) {
    console.warn(`[startup] canceled ${canceledLiveOrders} resting order(s) incompatible with settlement mode`);
  }
  const releasedStartupHolds = engine.releaseUntradableOrderHolds();
  if (releasedStartupHolds > 0) {
    console.warn(`[startup] released ${releasedStartupHolds} stale resting order hold(s) on untradable windows`);
  }
  engine.ensureUser({
    userId: "usr_mm_quoter",
    username: "D5_MarketMaker",
    stellarAddress: "GD5MMQUOTERSTELLARTESTNET000000000000000000000000003",
    initialCashStroops: 1_000_000n * 10_000_000n,
    initialCreditStroops: 0n,
    accountKind: "bot",
  });
  if (config.enableOnchainFillMirror) {
    onchain.bindMarketMakerAddresses();
    engine.setFillHook((event) => onchain.mirrorFill(event));
    console.warn(
      "[onchain] Chain-confirmed fill settlement is enabled for supported crypto windows; unconfirmed fills fail closed.",
    );
  }

  const scheduler = new WindowScheduler(engine, stellar, wsHub, onchain, curves);

  app.get("/health", (_req, res) => {
    res.json({
      ok: true,
      service: "d5markets-api",
      network: config.stellarNetwork,
      redis: redisConnected,
      persistence: persistenceMode,
      open_windows: engine.getMarkets({ status: "open" }).length,
      ts_ms: Date.now(),
    });
  });

  app.get("/ready", async (_req, res) => {
    const databaseReady = persistence ? await persistence.isHealthy() : true;
    const ready = databaseReady;
    res.status(ready ? 200 : 503).json({
      ok: ready,
      service: "d5markets-api",
      network: config.stellarNetwork,
      database: persistence ? (databaseReady ? "ready" : "unavailable") : "not_configured",
      redis: redisConnected,
      persistence: persistenceMode,
      open_windows: engine.getMarkets({ status: "open" }).length,
      ts_ms: Date.now(),
    });
  });

  app.use("/trade-api/v1", async (req, res, next) => {
    if (
      !persistence ||
      req.method === "GET" ||
      req.method === "HEAD" ||
      req.method === "OPTIONS"
    ) {
      next();
      return;
    }
    if (!(await persistence.isHealthy())) {
      res.status(503).json({
        code: "PERSISTENCE_UNAVAILABLE",
        message: "The database is unavailable. No account or trade change was accepted.",
      });
      return;
    }
    next();
  });

  app.use("/trade-api/v1/x402", createX402Router(engine, stellar));
  app.use("/trade-api/v1/relayer", createRelayerRouter(stellar, engine, rateLimitStore));
  app.use("/trade-api/v1", createApiRouter(engine, stellar, webauthn, rateLimitStore, curves));

  const server = http.createServer(app);
  server.on("upgrade", (req, socket, head) => {
    const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
    if (pathname === "/trade-api/ws/v1") {
      wsHub.handleUpgrade(req, socket, head);
    } else {
      socket.destroy();
    }
  });

  // Bind /health before the first on-chain reconcile. Railway fails the deploy
  // if scheduler.start() spends the healthcheck window submitting window txs.
  await new Promise<void>((resolve) => {
    server.listen(config.port, () => {
      console.log(`[d5markets-api] REST listening on http://localhost:${config.port}/trade-api/v1`);
      console.log(`[d5markets-api] WS listening on   ws://localhost:${config.port}/trade-api/ws/v1`);
      console.log(`[d5markets-api] x402 enabled on   http://localhost:${config.port}/trade-api/v1/x402`);
      resolve();
    });
  });

  await scheduler.start();
  const demoSeed = seedDemoSocialActivity(engine);
  if (demoSeed.takesAdded > 0 || demoSeed.tradesAdded > 0) {
    console.log(
      `[demo] Seeded ${demoSeed.takesAdded} labeled demo takes and ${demoSeed.tradesAdded} labeled demo fills`,
    );
  }
  persistence?.scheduleFlush(engine, webauthn);

  const shutdown = () => {
    scheduler.stop();
    server.close();
    redis.disconnect();
    void persistence?.flush(engine, webauthn).finally(() => {
      void persistence?.close();
      process.exit(0);
    });
    if (!persistence) process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("[fatal]", err);
  process.exit(1);
});
