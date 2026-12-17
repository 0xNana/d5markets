import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, WebSocket } from "ws";
import type { WsClientCommand, WsServerEnvelope } from "@d5markets/shared";

type ChannelName =
  | "orderbook_delta"
  | "ticker"
  | "trade"
  | "window_lifecycle"
  | "prices"
  | "user_orders"
  | "fill"
  | "market_positions"
  | "feed";

interface Subscription {
  sid: number;
  channel: ChannelName;
  marketTickers: Set<string>;
  seriesTickers: Set<string>;
  symbols: Set<string>;
  seq: number;
}

interface ClientSession {
  ws: WebSocket;
  userId: string | null;
  apiKeyId: string | null;
  cancelOnDisconnect: boolean;
  nextSid: number;
  subscriptions: Map<number, Subscription>;
}

export class WsHub {
  private readonly wss: WebSocketServer;
  private readonly clients = new Set<ClientSession>();
  private onDisconnectCancelHandler: ((userId: string) => void) | null = null;
  private authenticateToken: ((token: string) => { userId: string; apiKeyId?: string } | null) | null =
    null;

  constructor() {
    this.wss = new WebSocketServer({ noServer: true });
    this.wss.on("connection", (ws, req) => this.handleConnection(ws, req));
  }

  setAuthResolver(
    resolver: (token: string) => { userId: string; apiKeyId?: string } | null,
  ): void {
    this.authenticateToken = resolver;
  }

  setCancelOnDisconnectHandler(handler: (userId: string) => void): void {
    this.onDisconnectCancelHandler = handler;
  }

  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    this.wss.handleUpgrade(req, socket, head, (ws) => {
      this.wss.emit("connection", ws, req);
    });
  }

  private handleConnection(ws: WebSocket, req: IncomingMessage): void {
    let userId: string | null = null;
    let apiKeyId: string | null = null;

    const authHeader = req.headers.authorization;
    const url = new URL(req.url ?? "/", "http://localhost");
    const tokenParam = url.searchParams.get("token");
    const rawToken = authHeader?.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : tokenParam;

    if (rawToken && this.authenticateToken) {
      const resolved = this.authenticateToken(rawToken);
      if (!resolved) {
        ws.close(4401, "Invalid API key or token");
        return;
      }
      userId = resolved.userId;
      apiKeyId = resolved.apiKeyId ?? null;
    }

    const session: ClientSession = {
      ws,
      userId,
      apiKeyId,
      cancelOnDisconnect: false,
      nextSid: 1,
      subscriptions: new Map(),
    };
    this.clients.add(session);

    ws.on("message", (raw) => {
      try {
        const parsed = JSON.parse(raw.toString()) as WsClientCommand;
        this.handleCommand(session, parsed);
      } catch {
        this.send(ws, {
          type: "error",
          ts_ms: Date.now(),
          msg: { code: "BAD_REQUEST", message: "Invalid JSON command" },
        });
      }
    });

    ws.on("close", () => {
      this.clients.delete(session);
      if (session.cancelOnDisconnect && session.userId && this.onDisconnectCancelHandler) {
        this.onDisconnectCancelHandler(session.userId);
      }
    });
  }

  private handleCommand(session: ClientSession, cmd: WsClientCommand): void {
    const now = Date.now();
    if (cmd.cmd === "cancel_on_disconnect") {
      if (!session.userId) {
        this.send(session.ws, {
          id: cmd.id,
          type: "error",
          ts_ms: now,
          msg: { code: "UNAUTHORIZED", message: "Authentication required" },
        });
        return;
      }
      session.cancelOnDisconnect = Boolean(cmd.params.enabled);
      this.send(session.ws, {
        id: cmd.id,
        type: "ok",
        ts_ms: now,
        msg: { cancel_on_disconnect: session.cancelOnDisconnect },
      });
      return;
    }

    if (cmd.cmd === "list_subscriptions") {
      const subscriptions = Array.from(session.subscriptions.values()).map((s) => ({
        sid: s.sid,
        channel: s.channel,
        market_tickers: Array.from(s.marketTickers),
        series_tickers: Array.from(s.seriesTickers),
        symbols: Array.from(s.symbols),
      }));
      this.send(session.ws, {
        id: cmd.id,
        type: "ok",
        ts_ms: now,
        msg: { subscriptions },
      });
      return;
    }

    if (cmd.cmd === "unsubscribe") {
      for (const sid of cmd.params.sids) {
        if (session.subscriptions.delete(sid)) {
          this.send(session.ws, {
            id: cmd.id,
            type: "unsubscribed",
            ts_ms: now,
            msg: { sid },
          });
        }
      }
      return;
    }

    if (cmd.cmd === "subscribe") {
      const privateChannels = new Set<ChannelName>([
        "user_orders",
        "fill",
        "market_positions",
      ]);

      for (const ch of cmd.params.channels) {
        if (privateChannels.has(ch) && !session.userId) {
          this.send(session.ws, {
            id: cmd.id,
            type: "error",
            ts_ms: now,
            msg: { code: "UNAUTHORIZED", message: `Channel ${ch} requires auth` },
          });
          continue;
        }
        const sid = session.nextSid++;
        const sub: Subscription = {
          sid,
          channel: ch,
          marketTickers: new Set(cmd.params.market_tickers ?? []),
          seriesTickers: new Set(cmd.params.series_tickers ?? []),
          symbols: new Set((cmd.params.symbols ?? []).map((s) => s.toUpperCase())),
          seq: 1,
        };
        session.subscriptions.set(sid, sub);
        this.send(session.ws, {
          id: cmd.id,
          type: "subscribed",
          ts_ms: now,
          msg: { channel: ch, sid },
        });
      }
    }
  }

  broadcastMarketEvent(
    channel: "orderbook_delta" | "ticker" | "trade" | "window_lifecycle",
    type: string,
    marketTicker: string,
    seriesTicker: string,
    msg: unknown,
  ): void {
    const now = Date.now();
    for (const client of this.clients) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;
      for (const sub of client.subscriptions.values()) {
        if (sub.channel !== channel) continue;
        const matchAll = sub.marketTickers.size === 0 && sub.seriesTickers.size === 0;
        if (
          matchAll ||
          sub.marketTickers.has(marketTicker) ||
          sub.seriesTickers.has(seriesTicker)
        ) {
          this.send(client.ws, {
            type,
            sid: sub.sid,
            seq: sub.seq++,
            ts_ms: now,
            msg,
          });
        }
      }
    }
  }

  broadcastPriceTick(symbol: string, msg: unknown): void {
    const upper = symbol.toUpperCase();
    const now = Date.now();
    for (const client of this.clients) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;
      for (const sub of client.subscriptions.values()) {
        if (sub.channel !== "prices") continue;
        if (sub.symbols.size === 0 || sub.symbols.has(upper)) {
          this.send(client.ws, {
            type: "price",
            sid: sub.sid,
            seq: sub.seq++,
            ts_ms: now,
            msg,
          });
        }
      }
    }
  }

  broadcastFeedEvent(type: string, msg: unknown): void {
    const now = Date.now();
    for (const client of this.clients) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;
      for (const sub of client.subscriptions.values()) {
        if (sub.channel !== "feed") continue;
        this.send(client.ws, {
          type,
          sid: sub.sid,
          seq: sub.seq++,
          ts_ms: now,
          msg,
        });
      }
    }
  }

  sendUserEvent(
    userId: string,
    channel: "user_orders" | "fill" | "market_positions",
    type: string,
    msg: unknown,
  ): void {
    const now = Date.now();
    for (const client of this.clients) {
      if (client.ws.readyState !== WebSocket.OPEN || client.userId !== userId) continue;
      for (const sub of client.subscriptions.values()) {
        if (sub.channel !== channel) continue;
        this.send(client.ws, {
          type,
          sid: sub.sid,
          seq: sub.seq++,
          ts_ms: now,
          msg,
        });
      }
    }
  }

  private send(ws: WebSocket, envelope: WsServerEnvelope): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(envelope));
    }
  }
}
