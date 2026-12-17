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
import { createApiRouter } from "./routes/api.js";
import { createX402Router } from "./routes/x402.js";

async function main(): Promise<void> {
  const app = express();
  app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
  app.use(cors({ origin: config.corsOrigin === "*" ? true : config.corsOrigin.split(","), credentials: true }));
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

  wsHub.setAuthResolver((token) => engine.resolveAuthToken(token));
  wsHub.setCancelOnDisconnectHandler((userId) => {
    engine.cancelAllOrders(userId, { apiOnly: true });
  });

  const scheduler = new WindowScheduler(engine, stellar, wsHub);
  await scheduler.start();

  app.get("/health", (_req, res) => {
    res.json({
      ok: true,
      service: "d5markets-api",
      network: config.stellarNetwork,
      redis: redisConnected,
      open_windows: engine.getMarkets({ status: "open" }).length,
      ts_ms: Date.now(),
    });
  });

  app.use("/trade-api/v1/x402", createX402Router(engine, stellar));
  app.use("/trade-api/v1", createApiRouter(engine, stellar));

  const server = http.createServer(app);
  server.on("upgrade", (req, socket, head) => {
    const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
    if (pathname === "/trade-api/ws/v1") {
      wsHub.handleUpgrade(req, socket, head);
    } else {
      socket.destroy();
    }
  });

  server.listen(config.port, () => {
    console.log(`[d5markets-api] REST listening on http://localhost:${config.port}/trade-api/v1`);
    console.log(`[d5markets-api] WS listening on   ws://localhost:${config.port}/trade-api/ws/v1`);
    console.log(`[d5markets-api] x402 enabled on   http://localhost:${config.port}/trade-api/v1/x402`);
  });

  const shutdown = () => {
    scheduler.stop();
    server.close();
    redis.disconnect();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("[fatal]", err);
  process.exit(1);
});
