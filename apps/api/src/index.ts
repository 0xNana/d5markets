import http from "node:http";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { Redis } from "ioredis";
import { config } from "./config.js";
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

async function main(): Promise<void> {
  const app = express();
  app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
  const corsOrigins = [
    "https://d5markets.vercel.app",
    ...config.corsOrigin.split(",").map((origin) => origin.trim()).filter(Boolean),
  ];
  app.use(cors({ origin: config.corsOrigin === "*" ? true : corsOrigins, credentials: true }));
  app.use(express.json());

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

  const wsHub = new WsHub();
  const stellar = new StellarClient();
  const engine = new MatchingEngine(wsHub);
  const webauthn = new WebAuthnService();

  let persistence: PersistenceService | null = null;
  let persistenceMode: "postgres" | "memory" = "memory";
  if (!config.databaseUrl) {
    console.warn("[db] DATABASE_URL is not set — using in-memory persistence (state resets on restart)");
  } else {
    try {
      persistence = await PersistenceService.connect(config.databaseUrl);
      await persistence.hydrate(engine, webauthn);
      persistenceMode = "postgres";
      const schedule = () => persistence?.scheduleFlush(engine, webauthn);
      engine.setPersistHook(schedule);
      webauthn.setPersistHook(schedule);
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
  engine.ensureUser({
    userId: "usr_mm_quoter",
    username: "D5_MarketMaker",
    stellarAddress: "GD5MMQUOTERSTELLARTESTNET000000000000000000000000003",
    initialCashStroops: 1_000_000n * 10_000_000n,
    initialCreditStroops: 0n,
    accountKind: "bot",
  });
  onchain.bindMarketMakerAddresses();
  void onchain.ensureMarketMakerVaultInventory();
  engine.setFillHook((event) => {
    void onchain.mirrorFill(event);
  });

  const scheduler = new WindowScheduler(engine, stellar, wsHub, onchain);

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

  app.use("/trade-api/v1/x402", createX402Router(engine, stellar));
  app.use("/trade-api/v1/relayer", createRelayerRouter(stellar));
  app.use("/trade-api/v1", createApiRouter(engine, stellar, webauthn));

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
