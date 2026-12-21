"use client";

import { useEffect, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { d5Api, WS_BASE } from "@/lib/api";
import { useD5Store } from "@/lib/store";
import type { OrderbookSnapshot, PriceTick, PublicTradeRecord, SocialTakeRecord } from "@d5markets/shared";

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { staleTime: 5_000, retry: 1 } },
      }),
  );

  const setAuth = useD5Store((s) => s.setAuth);
  const setTheme = useD5Store((s) => s.setTheme);
  const setSeries = useD5Store((s) => s.setSeries);
  const setMarkets = useD5Store((s) => s.setMarkets);
  const setFeed = useD5Store((s) => s.setFeed);
  const setWsOnline = useD5Store((s) => s.setWsOnline);
  const pushPriceTick = useD5Store((s) => s.pushPriceTick);
  const upsertTicker = useD5Store((s) => s.upsertTicker);
  const setOrderbook = useD5Store((s) => s.setOrderbook);
  const pushTrade = useD5Store((s) => s.pushTrade);
  const pushTake = useD5Store((s) => s.pushTake);
  const addNotification = useD5Store((s) => s.addNotification);
  const pushToast = useD5Store((s) => s.pushToast);

  // Restore saved theme and session token
  useEffect(() => {
    const savedTheme = localStorage.getItem("d5_theme");
    if (savedTheme === "light" || savedTheme === "dark") {
      setTheme(savedTheme);
    } else if (document.documentElement.classList.contains("light")) {
      setTheme("light");
    }
    const savedToken = localStorage.getItem("d5_token");
    if (savedToken) {
      d5Api
        .getAccount(savedToken)
        .then((res) => setAuth(savedToken, res.account, "delegated-session"))
        .catch(() => setAuth(null, null));
    }
  }, [setAuth, setTheme]);

  // Initial data load + periodic market refresh
  useEffect(() => {
    let active = true;
    const loadAll = async () => {
      try {
        const [seriesRes, marketsRes, feedRes] = await Promise.all([
          d5Api.getSeries(),
          d5Api.getMarkets(),
          d5Api.getFeed(),
        ]);
        if (!active) return;
        setSeries(seriesRes.series);
        setMarkets(marketsRes.markets);
        setFeed(feedRes.trades, feedRes.takes);
      } catch {
        // API may still be starting
      }
    };
    void loadAll();
    const timer = setInterval(() => {
      void d5Api.getMarkets().then((r) => active && setMarkets(r.markets)).catch(() => {});
    }, 10_000);

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [setSeries, setMarkets, setFeed]);

  // Live WebSocket stream
  useEffect(() => {
    let ws: WebSocket | null = null;
    let closedByCleanup = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      try {
        ws = new WebSocket(WS_BASE);
      } catch {
        return;
      }

      ws.onopen = () => {
        setWsOnline(true);
        ws?.send(
          JSON.stringify({
            id: 1,
            cmd: "subscribe",
            params: {
              channels: [
                "prices",
                "ticker",
                "orderbook_delta",
                "trade",
                "window_lifecycle",
                "feed",
              ],
            },
          }),
        );
      };

      ws.onmessage = (ev) => {
        try {
          const env = JSON.parse(String(ev.data)) as { type: string; msg: unknown };
          if (env.type === "price") {
            pushPriceTick(env.msg as PriceTick);
          } else if (env.type === "ticker") {
            upsertTicker(
              env.msg as {
                market_ticker: string;
                up_bid: string | null;
                up_bid_size: string | null;
                up_ask: string | null;
                up_ask_size: string | null;
              },
            );
          } else if (env.type === "orderbook_snapshot") {
            const book = env.msg as OrderbookSnapshot;
            setOrderbook(book.market_ticker, book);
          } else if (env.type === "trade") {
            pushTrade(env.msg as PublicTradeRecord);
          } else if (env.type === "take") {
            pushTake(env.msg as SocialTakeRecord);
          } else if (env.type === "window_lifecycle") {
            const lc = env.msg as {
              event?: string;
              market_ticker?: string;
              series_ticker?: string;
              result?: string;
              settlement_price?: string;
              settlement_source?: string;
            };
            if (lc.event === "settled" && lc.market_ticker) {
              const side = lc.result === "up" ? "Up Won" : "Down Won";
              const sourceLabel =
                lc.settlement_source === "oracle-guard"
                  ? "OracleGuard"
                  : lc.settlement_source === "local-twap-fallback"
                    ? "local 60s TWAP fallback"
                    : "live 60s TWAP";
              addNotification({
                title: `${lc.market_ticker} · ${side}`,
                detail: `Settled at $${lc.settlement_price ?? "—"} via ${sourceLabel}`,
                tone: lc.result === "up" ? "up" : "down",
              });
              pushToast({
                title: `${lc.series_ticker?.toUpperCase() ?? "Window"} · ${side}`,
                detail: `Final $${lc.settlement_price ?? "—"}`,
                tone: lc.result === "up" ? "up" : "down",
              });
              const curToken = useD5Store.getState().token;
              const curMethod = useD5Store.getState().passkeyMethod;
              if (curToken) {
                void d5Api
                  .getAccount(curToken)
                  .then((a) => setAuth(curToken, a.account, curMethod))
                  .catch(() => {});
              }
            }
            void d5Api.getMarkets().then((r) => setMarkets(r.markets)).catch(() => {});
          }
        } catch {
          // Ignore malformed WS message
        }
      };

      ws.onclose = () => {
        setWsOnline(false);
        if (!closedByCleanup) {
          reconnectTimer = setTimeout(connect, 2_000);
        }
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();
    return () => {
      closedByCleanup = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [setWsOnline, pushPriceTick, upsertTicker, setOrderbook, pushTrade, pushTake, setMarkets, addNotification, pushToast, setAuth]);

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
