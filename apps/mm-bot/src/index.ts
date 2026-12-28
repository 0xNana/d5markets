import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";
import dotenv from "dotenv";
import WebSocket from "ws";
import {
  type MarketWindow,
  centsToPriceStr,
} from "@d5markets/shared";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootEnv = path.resolve(__dirname, "../../../.env");
if (fs.existsSync(rootEnv)) dotenv.config({ path: rootEnv });

const API_URL = process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
const WS_URL =
  process.env.WS_URL ?? process.env.NEXT_PUBLIC_WS_URL ?? "ws://localhost:4000/trade-api/ws/v1";

const BASE_HALF_SPREAD_CENTS = Number(process.env.MM_HALF_SPREAD_CENTS ?? 2);
const REQUOTE_THRESHOLD_CENTS = Number(process.env.MM_REQUOTE_THRESHOLD_CENTS ?? 2);
const LEVEL_SIZE_CONTRACTS = Number(process.env.MM_LEVEL_SIZE ?? 1);
const HEALTH_PORT = Number(process.env.PORT ?? 4010);
const ENABLE_DEMO_TAKER = process.env.ENABLE_DEMO_TAKER === "true";
const DEMO_TAKER_MAX_CONTRACTS = Number(process.env.DEMO_TAKER_MAX_CONTRACTS ?? 4);
const DEMO_TAKER_INTERVAL_MS = Number(process.env.DEMO_TAKER_INTERVAL_MS ?? 12_000);

interface QuoteState {
  lastFairCents: number;
  lastQuotedAtMs: number;
}

interface BotHealth {
  ok: boolean;
  authenticated: boolean;
  wsConnected: boolean;
  quoteReady: boolean;
  openWindows: number;
  lastQuoteAtMs: number | null;
  lastError: string | null;
  demoTaker: boolean;
}

/**
 * Standard normal CDF approximation (Abramowitz & Stegun) for binary option fair probability.
 */
function normalCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804014327 * Math.exp((-x * x) / 2);
  const prob =
    d *
    t *
    (0.31938153 +
      t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - prob : prob;
}

function computeFairUpCents(win: MarketWindow, spotPrice: number): number {
  const target = Number(win.price_to_beat ?? spotPrice);
  if (target <= 0 || spotPrice <= 0) return 50;

  const secsLeft = Math.max(5, (win.close_ts_ms - Date.now()) / 1000);
  const annualVol =
    win.category === "crypto"
      ? 0.72
      : win.category === "stocks"
        ? 0.35
        : 0.28;
  const timeYears = secsLeft / (365 * 24 * 3600);
  const sigmaT = Math.max(annualVol * Math.sqrt(timeYears), 0.00025);
  const d2 = Math.log(spotPrice / target) / sigmaT;
  const prob = normalCdf(d2);
  return Math.min(96, Math.max(4, Math.round(prob * 100)));
}

class ApiSession {
  token = "";
  apiKey = process.env.MM_API_KEY ?? "";
  authenticating: Promise<void> | null = null;

  constructor(
    readonly username: string,
    readonly label: string,
  ) {}

  get bearer(): string {
    return this.apiKey || this.token;
  }

  async authenticate(): Promise<void> {
    if (this.authenticating) return this.authenticating;
    this.authenticating = this.doAuthenticate().finally(() => {
      this.authenticating = null;
    });
    return this.authenticating;
  }

  private async doAuthenticate(): Promise<void> {
    const botSecret = process.env.MM_BOT_AUTH_SECRET ?? "d5-mm-bot-dev-secret";
    const authRes = await fetch(`${API_URL}/trade-api/v1/auth/bot`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-mm-bot-secret": botSecret,
      },
      body: JSON.stringify({ username: this.username }),
    });
    if (!authRes.ok) {
      throw new Error(`${this.label} auth failed: ${authRes.status} ${await authRes.text()}`);
    }
    const authData = (await authRes.json()) as {
      token: string;
      user: { user_id: string; username: string };
    };
    this.token = authData.token;

    const keyRes = await fetch(`${API_URL}/trade-api/v1/portfolio/api-keys`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.token}`,
      },
      body: JSON.stringify({ name: `${this.label} key`, mode: "live" }),
    });
    if (!keyRes.ok) {
      throw new Error(`${this.label} API key mint failed: ${keyRes.status} ${await keyRes.text()}`);
    }
    const keyData = (await keyRes.json()) as { api_key: string };
    this.apiKey = keyData.api_key;
    console.log(`[${this.label}] Authenticated as ${authData.user.username}`);
  }

  async fetch(pathname: string, init: RequestInit = {}, retry = true): Promise<Response> {
    const headers = new Headers(init.headers);
    if (this.bearer) headers.set("Authorization", `Bearer ${this.bearer}`);
    const res = await fetch(`${API_URL}${pathname}`, { ...init, headers });
    if (res.status === 401 && retry) {
      console.warn(`[${this.label}] Received 401 — refreshing bot session`);
      this.apiKey = "";
      this.token = "";
      await this.authenticate();
      return this.fetch(pathname, init, false);
    }
    return res;
  }
}

class D5MarketMakerBot {
  private readonly session = new ApiSession("D5_MarketMaker", "mm-bot");
  private readonly takerSession = new ApiSession("D5_DemoTaker", "demo-taker");
  private ws: WebSocket | null = null;
  private openWindows = new Map<string, MarketWindow>();
  private latestPrices = new Map<string, number>();
  private quoteStates = new Map<string, QuoteState>();
  private requoting = new Set<string>();
  private stopped = false;
  private lastQuoteAtMs: number | null = null;
  private lastError: string | null = null;
  private healthServer: http.Server | null = null;
  private demoTimer: NodeJS.Timeout | null = null;

  async start(): Promise<void> {
    this.startHealthServer();
    await this.authenticateWithRetry();
    if (ENABLE_DEMO_TAKER) {
      await this.takerSession.authenticate();
      this.demoTimer = setInterval(() => {
        if (!this.stopped) void this.runDemoTaker();
      }, DEMO_TAKER_INTERVAL_MS);
      console.log("[mm-bot] Demo taker enabled");
    }
    await this.syncOpenMarkets();
    this.connectWs();

    setInterval(() => {
      if (!this.stopped) {
        void this.syncOpenMarkets();
      }
    }, 10_000);
  }

  stop(): void {
    this.stopped = true;
    this.ws?.close();
    this.healthServer?.close();
    if (this.demoTimer) clearInterval(this.demoTimer);
  }

  health(): BotHealth {
    const now = Date.now();
    return {
      ok: Boolean(this.session.bearer) && !this.stopped,
      authenticated: Boolean(this.session.bearer),
      wsConnected: this.ws?.readyState === WebSocket.OPEN,
      quoteReady:
        this.ws?.readyState === WebSocket.OPEN &&
        this.openWindows.size > 0 &&
        this.lastQuoteAtMs !== null &&
        now - this.lastQuoteAtMs < 60_000 &&
        this.lastError === null,
      openWindows: this.openWindows.size,
      lastQuoteAtMs: this.lastQuoteAtMs,
      lastError: this.lastError,
      demoTaker: ENABLE_DEMO_TAKER,
    };
  }

  private startHealthServer(): void {
    this.healthServer = http.createServer((req, res) => {
      if (req.url === "/health" || req.url === "/") {
        const body = this.health();
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ service: "d5markets-mm-bot", ...body, ts_ms: Date.now() }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    this.healthServer.listen(HEALTH_PORT, () => {
      console.log(`[mm-bot] Health listening on http://localhost:${HEALTH_PORT}/health`);
    });
  }

  private async authenticateWithRetry(): Promise<void> {
    const maxAttempts = 20;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        if (process.env.MM_API_KEY) {
          this.session.apiKey = process.env.MM_API_KEY;
          console.log("[mm-bot] Using provided MM_API_KEY");
          return;
        }
        await this.session.authenticate();
        return;
      } catch (err) {
        this.lastError = (err as Error).message;
        if (attempt === maxAttempts) throw err;
        console.warn(
          `[mm-bot] Waiting for API at ${API_URL} (attempt ${attempt}/${maxAttempts}): ${(err as Error).message}`,
        );
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
  }

  private async syncOpenMarkets(): Promise<void> {
    try {
      const res = await fetch(`${API_URL}/trade-api/v1/markets?status=open`);
      if (!res.ok) return;
      const data = (await res.json()) as { markets: MarketWindow[] };

      const activeTickers = new Set<string>();
      for (const m of data.markets) {
        const isNew = !this.openWindows.has(m.ticker);
        activeTickers.add(m.ticker);
        this.openWindows.set(m.ticker, m);
        if (m.current_price) {
          this.latestPrices.set(m.symbol, Number(m.current_price));
        }
        if (isNew) this.quoteStates.delete(m.ticker);
        await this.maybeRequote(m, isNew);
      }

      for (const ticker of this.openWindows.keys()) {
        if (!activeTickers.has(ticker)) {
          try {
            await this.session.fetch(
              `/trade-api/v1/portfolio/orders?market_ticker=${encodeURIComponent(ticker)}`,
              { method: "DELETE" },
            );
          } catch (err) {
            console.warn(`[mm-bot] Failed to cancel leftover quotes on ${ticker}:`, (err as Error).message);
          }
          this.openWindows.delete(ticker);
          this.quoteStates.delete(ticker);
        }
      }
    } catch (err) {
      this.lastError = (err as Error).message;
      console.warn("[mm-bot] Market sync failed:", this.lastError);
    }
  }

  private connectWs(): void {
    const ws = new WebSocket(WS_URL, {
      headers: { Authorization: `Bearer ${this.session.bearer}` },
    });
    this.ws = ws;

    ws.on("open", () => {
      console.log("[mm-bot] Connected to WebSocket; enabling cancel_on_disconnect");
      ws.send(JSON.stringify({ id: 1, cmd: "cancel_on_disconnect", params: { enabled: true } }));
      ws.send(
        JSON.stringify({
          id: 2,
          cmd: "subscribe",
          params: {
            channels: ["prices", "window_lifecycle", "fill"],
          },
        }),
      );
    });

    ws.on("message", (raw) => {
      try {
        const env = JSON.parse(raw.toString()) as { type: string; msg: Record<string, unknown> };
        if (env.type === "price") {
          const sym = String(env.msg.symbol ?? "");
          const twap = Number(env.msg.twap_60s ?? env.msg.price ?? 0);
          if (sym && twap > 0) {
            this.latestPrices.set(sym, twap);
            for (const win of this.openWindows.values()) {
              if (win.symbol === sym) {
                void this.maybeRequote(win);
              }
            }
          }
        } else if (env.type === "window_lifecycle") {
          if (env.msg.event === "open" || env.msg.event === "settled") {
            const ticker = String(env.msg.market_ticker ?? "");
            if (ticker) this.quoteStates.delete(ticker);
            void this.syncOpenMarkets();
          }
        } else if (env.type === "fill") {
          console.log(
            `[mm-bot] Fill: ${env.msg.market_ticker} ${env.msg.outcome} ${env.msg.count} @ ${env.msg.price} (rebate: $${env.msg.rebate})`,
          );
        }
      } catch {
        // Ignore malformed frame
      }
    });

    ws.on("close", () => {
      if (!this.stopped) {
        console.warn("[mm-bot] WebSocket disconnected — reconnecting in 2s...");
        setTimeout(() => {
          void this.reconnectWs();
        }, 2000);
      }
    });

    ws.on("error", (err) => {
      this.lastError = err.message;
      console.warn("[mm-bot] WS error:", err.message);
    });
  }

  private async reconnectWs(): Promise<void> {
    try {
      await this.session.authenticate();
    } catch (err) {
      this.lastError = (err as Error).message;
      console.warn("[mm-bot] Re-auth before WS reconnect failed:", this.lastError);
    }
    if (!this.stopped) this.connectWs();
  }

  private async maybeRequote(win: MarketWindow, force = false): Promise<void> {
    if (this.requoting.has(win.ticker)) return;
    if (win.status !== "open" || Date.now() >= win.close_ts_ms - 3_000) return;

    const spot = this.latestPrices.get(win.symbol) ?? Number(win.current_price ?? win.price_to_beat ?? 0);
    if (!spot) return;

    const fairUpCents = computeFairUpCents(win, spot);
    const prev = this.quoteStates.get(win.ticker);
    if (
      !force &&
      prev &&
      Math.abs(prev.lastFairCents - fairUpCents) < REQUOTE_THRESHOLD_CENTS &&
      Date.now() - prev.lastQuotedAtMs < 30_000
    ) {
      return;
    }

    this.requoting.add(win.ticker);
    try {
      await this.session.fetch(
        `/trade-api/v1/portfolio/orders?market_ticker=${encodeURIComponent(win.ticker)}`,
        { method: "DELETE" },
      );

      const batchOrders: Array<Record<string, unknown>> = [];
      const tsNonce = crypto.randomBytes(3).toString("hex");

      for (let lvl = 0; lvl < 3; lvl++) {
        const offset = BASE_HALF_SPREAD_CENTS + lvl * 3;
        const size = (LEVEL_SIZE_CONTRACTS * (lvl + 1)).toFixed(2);

        const upBidCents = fairUpCents - offset;
        if (upBidCents >= 1 && upBidCents <= 98) {
          batchOrders.push({
            market_ticker: win.ticker,
            outcome: "up",
            action: "buy",
            price: centsToPriceStr(upBidCents),
            count: size,
            time_in_force: "good_till_canceled",
            post_only: true,
            client_order_id: `mm-${win.ticker}-u${lvl}-${tsNonce}`.slice(0, 64),
          });
        }

        const downBidCents = 100 - fairUpCents - offset;
        if (downBidCents >= 1 && downBidCents <= 98) {
          batchOrders.push({
            market_ticker: win.ticker,
            outcome: "down",
            action: "buy",
            price: centsToPriceStr(downBidCents),
            count: size,
            time_in_force: "good_till_canceled",
            post_only: true,
            client_order_id: `mm-${win.ticker}-d${lvl}-${tsNonce}`.slice(0, 64),
          });
        }
      }

      if (batchOrders.length > 0) {
        const batchRes = await this.session.fetch(`/trade-api/v1/portfolio/orders/batch`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orders: batchOrders }),
        });
        const payload = (await batchRes.json().catch(() => null)) as
          | { results?: Array<{ order?: unknown; error?: { code?: string; message?: string } }> }
          | null;
        const results = Array.isArray(payload?.results) ? payload.results : [];
        const accepted = results.filter((result) => result.order).length;
        const rejected = results.filter((result) => result.error);
        const firstError = rejected[0]?.error;

        if (!batchRes.ok || accepted === 0) {
          this.lastError = firstError
            ? `batch quote rejected (${firstError.code ?? "ORDER_REJECTED"}): ${firstError.message ?? "no details"}`
            : `batch quote failed: ${batchRes.status} (${accepted}/${batchOrders.length} accepted)`;
          console.warn(`[mm-bot] ${win.ticker}: ${this.lastError}`);
        } else {
          this.quoteStates.set(win.ticker, {
            lastFairCents: fairUpCents,
            lastQuotedAtMs: Date.now(),
          });
          this.lastQuoteAtMs = Date.now();
          this.lastError = rejected.length > 0
            ? `batch quote partial (${accepted}/${results.length} accepted): ${firstError?.code ?? "ORDER_REJECTED"}`
            : null;
        }
      }
    } catch (err) {
      this.lastError = (err as Error).message;
      console.warn(`[mm-bot] Requote failed for ${win.ticker}:`, this.lastError);
    } finally {
      this.requoting.delete(win.ticker);
    }
  }

  private async runDemoTaker(): Promise<void> {
    const windows = Array.from(this.openWindows.values()).filter(
      (w) => w.status === "open" && w.close_ts_ms - Date.now() > 20_000,
    );
    if (windows.length === 0) return;
    const win = windows[Math.floor(Math.random() * windows.length)]!;
    const takeUp = Math.random() >= 0.5;
    const ask = takeUp ? win.up_ask : win.down_ask;
    if (!ask) return;
    const askCents = Math.round(Number(ask) * 100);
    const limitCents = Math.min(99, Math.max(1, askCents + 1));
    const count = (1 + Math.floor(Math.random() * DEMO_TAKER_MAX_CONTRACTS)).toFixed(2);

    try {
      const res = await this.takerSession.fetch("/trade-api/v1/portfolio/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          market_ticker: win.ticker,
          outcome: takeUp ? "up" : "down",
          action: "buy",
          price: centsToPriceStr(limitCents),
          count,
          time_in_force: "immediate_or_cancel",
          post_only: false,
          client_order_id: `demo-${win.ticker}-${Date.now()}`.slice(0, 64),
        }),
      });
      if (res.ok) {
        console.log(`[demo-taker] Crossed ${win.ticker} ${takeUp ? "up" : "down"} ${count} @ ${centsToPriceStr(limitCents)}`);
      }
    } catch (err) {
      console.warn("[demo-taker] Order failed:", (err as Error).message);
    }
  }
}

const bot = new D5MarketMakerBot();
bot.start().catch((err) => {
  console.error("[mm-bot] Fatal error:", err);
  process.exit(1);
});

process.on("SIGINT", () => {
  bot.stop();
  process.exit(0);
});
process.on("SIGTERM", () => {
  bot.stop();
  process.exit(0);
});
