"use client";

import { create } from "zustand";
import type {
  MarketWindow,
  OrderbookSnapshot,
  Outcome,
  PriceTick,
  PublicTradeRecord,
  SeriesConfig,
  SocialTakeRecord,
} from "@d5markets/shared";
import type { UserSummary } from "./api";
import { persistAuthState } from "./session";

export interface BundlePick {
  market_ticker: string;
  symbol: string;
  cadence_secs: number;
  outcome: Outcome;
  price: string;
  amount_dollars: number;
  close_ts_ms: number;
}

export interface AppNotification {
  id: string;
  title: string;
  detail: string;
  tone: "up" | "down" | "info" | "boost";
  tsMs: number;
  read: boolean;
}

export interface ToastItem {
  id: string;
  title: string;
  detail?: string;
  tone: "up" | "down" | "info" | "boost";
}

interface D5Store {
  token: string | null;
  user: UserSummary | null;
  passkeyMethod: "webauthn-passkey" | "delegated-session" | null;
  authReady: boolean;
  theme: "dark" | "light";
  wsOnline: boolean;

  series: SeriesConfig[];
  markets: MarketWindow[];
  livePrices: Record<string, PriceTick>;
  priceSeriesBuffer: Record<string, Array<{ time: number; value: number }>>;
  orderbooks: Record<string, OrderbookSnapshot>;
  feedTrades: PublicTradeRecord[];
  feedTakes: SocialTakeRecord[];

  notifications: AppNotification[];
  toasts: ToastItem[];

  watchlist: string[];
  bundleEnabled: boolean;
  bundleAmountPerMarket: number;
  bundlePicks: BundlePick[];

  loginModalOpen: boolean;
  searchModalOpen: boolean;
  depositModalOpen: boolean;

  setAuth: (
    token: string | null,
    user: UserSummary | null,
    method?: "webauthn-passkey" | "delegated-session" | null,
  ) => void;
  setAuthReady: (ready: boolean) => void;
  setTheme: (theme: "dark" | "light") => void;
  setWsOnline: (online: boolean) => void;
  setSeries: (series: SeriesConfig[]) => void;
  setMarkets: (markets: MarketWindow[]) => void;
  upsertTicker: (msg: {
    market_ticker: string;
    up_bid: string | null;
    up_bid_size: string | null;
    up_ask: string | null;
    up_ask_size: string | null;
  }) => void;
  pushPriceTick: (tick: PriceTick) => void;
  seedPriceHistory: (symbol: string, pts: Array<{ price: number; t_ms: number }>) => void;
  setOrderbook: (ticker: string, book: OrderbookSnapshot) => void;
  setFeed: (trades: PublicTradeRecord[], takes: SocialTakeRecord[]) => void;
  pushTrade: (trade: PublicTradeRecord) => void;
  pushTake: (take: SocialTakeRecord) => void;
  toggleWatchlist: (symbol: string) => void;

  addNotification: (n: Omit<AppNotification, "id" | "tsMs" | "read">) => void;
  markAllNotificationsRead: () => void;
  pushToast: (t: Omit<ToastItem, "id">) => void;
  dismissToast: (id: string) => void;

  setBundleEnabled: (enabled: boolean) => void;
  setBundleAmountPerMarket: (amt: number) => void;
  toggleBundlePick: (pick: Omit<BundlePick, "amount_dollars">) => void;
  updateBundlePickAmount: (ticker: string, amount: number) => void;
  clearBundle: () => void;

  setLoginModalOpen: (open: boolean) => void;
  setSearchModalOpen: (open: boolean) => void;
  setDepositModalOpen: (open: boolean) => void;
}

export const useD5Store = create<D5Store>((set) => ({
  token: null,
  user: null,
  passkeyMethod: null,
  authReady: false,
  theme: "dark",
  wsOnline: false,

  series: [],
  markets: [],
  livePrices: {},
  priceSeriesBuffer: {},
  orderbooks: {},
  feedTrades: [],
  feedTakes: [],

  notifications: [],
  toasts: [],

  watchlist: ["BTC", "XLM", "SOL"],
  bundleEnabled: false,
  bundleAmountPerMarket: 5,
  bundlePicks: [],

  loginModalOpen: false,
  searchModalOpen: false,
  depositModalOpen: false,

  setAuth: (token, user, method = null) => {
    persistAuthState(token, user, method);
    set({ token, user, passkeyMethod: method });
  },
  setAuthReady: (authReady) => set({ authReady }),

  setTheme: (theme) => {
    if (typeof document !== "undefined") {
      document.documentElement.classList.toggle("light", theme === "light");
      localStorage.setItem("d5_theme", theme);
    }
    set({ theme });
  },

  setWsOnline: (wsOnline) => set({ wsOnline }),
  setSeries: (series) => set({ series }),
  setMarkets: (markets) => set({ markets }),

  upsertTicker: (msg) =>
    set((s) => ({
      markets: s.markets.map((m) =>
        m.ticker === msg.market_ticker
          ? {
              ...m,
              up_bid: msg.up_bid,
              up_bid_size: msg.up_bid_size,
              up_ask: msg.up_ask,
              up_ask_size: msg.up_ask_size,
              down_bid: msg.up_ask ? (1 - Number(msg.up_ask)).toFixed(2) : m.down_bid,
              down_ask: msg.up_bid ? (1 - Number(msg.up_bid)).toFixed(2) : m.down_ask,
            }
          : m,
      ),
    })),

  pushPriceTick: (tick) =>
    set((s) => {
      const prev = s.priceSeriesBuffer[tick.symbol] ?? [];
      const timeSec = Math.floor(tick.t_ms / 1000);
      const val = Number(tick.price || tick.twap_60s);
      const last = prev[prev.length - 1];
      const nextArr =
        last && last.time === timeSec
          ? [...prev.slice(0, -1), { time: timeSec, value: val }]
          : [...prev.slice(-600), { time: timeSec, value: val }];

      return {
        livePrices: { ...s.livePrices, [tick.symbol]: tick },
        priceSeriesBuffer: { ...s.priceSeriesBuffer, [tick.symbol]: nextArr },
        markets: s.markets.map((m) =>
          m.symbol === tick.symbol && m.status === "open"
            ? { ...m, current_price: tick.price || tick.twap_60s }
            : m,
        ),
      };
    }),

  seedPriceHistory: (symbol, pts) =>
    set((s) => {
      const dedup = new Map<number, number>();
      for (const p of pts) {
        dedup.set(Math.floor(p.t_ms / 1000), p.price);
      }
      const arr = Array.from(dedup.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([time, value]) => ({ time, value }));
      return {
        priceSeriesBuffer: { ...s.priceSeriesBuffer, [symbol]: arr },
      };
    }),

  setOrderbook: (ticker, book) =>
    set((s) => ({
      orderbooks: {
        ...s.orderbooks,
        ...(book.execution_mode === "paper"
          ? { [`${ticker}:paper`]: book }
          : book.execution_mode === "live"
            ? { [ticker]: book }
            : { [ticker]: book, [`${ticker}:paper`]: book }),
      },
    })),

  setFeed: (feedTrades, feedTakes) => set({ feedTrades, feedTakes }),

  pushTrade: (trade) =>
    set((s) => ({
      feedTrades: [trade, ...s.feedTrades.filter((t) => t.trade_id !== trade.trade_id)].slice(0, 80),
    })),

  pushTake: (take) =>
    set((s) => ({
      feedTakes: [take, ...s.feedTakes.filter((t) => t.take_id !== take.take_id)].slice(0, 80),
    })),

  toggleWatchlist: (symbol) =>
    set((s) => {
      const exists = s.watchlist.includes(symbol);
      const next = exists
        ? s.watchlist.filter((x) => x !== symbol)
        : [...s.watchlist, symbol];
      return { watchlist: next };
    }),

  addNotification: (n) =>
    set((s) => {
      const item: AppNotification = {
        ...n,
        id: `ntf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        tsMs: Date.now(),
        read: false,
      };
      return { notifications: [item, ...s.notifications].slice(0, 50) };
    }),

  markAllNotificationsRead: () =>
    set((s) => ({
      notifications: s.notifications.map((n) => ({ ...n, read: true })),
    })),

  pushToast: (t) =>
    set((s) => {
      const id = `tst_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      setTimeout(() => {
        set((curr) => ({ toasts: curr.toasts.filter((x) => x.id !== id) }));
      }, 4200);
      return { toasts: [...s.toasts.slice(-3), { ...t, id }] };
    }),

  dismissToast: (id) =>
    set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })),

  setBundleEnabled: (bundleEnabled) =>
    set((s) => ({
      bundleEnabled,
      bundlePicks: bundleEnabled ? s.bundlePicks : [],
    })),

  setBundleAmountPerMarket: (amt) =>
    set((s) => ({
      bundleAmountPerMarket: amt,
      bundlePicks: s.bundlePicks.map((p) => ({ ...p, amount_dollars: amt })),
    })),

  toggleBundlePick: (pick) =>
    set((s) => {
      const existing = s.bundlePicks.find((p) => p.market_ticker === pick.market_ticker);
      if (existing) {
        if (existing.outcome === pick.outcome) {
          return {
            bundlePicks: s.bundlePicks.filter((p) => p.market_ticker !== pick.market_ticker),
          };
        }
        return {
          bundlePicks: s.bundlePicks.map((p) =>
            p.market_ticker === pick.market_ticker ? { ...p, outcome: pick.outcome, price: pick.price } : p,
          ),
        };
      }
      if (s.bundlePicks.length >= 20) return s;
      return {
        bundlePicks: [
          ...s.bundlePicks,
          { ...pick, amount_dollars: s.bundleAmountPerMarket },
        ],
      };
    }),

  updateBundlePickAmount: (ticker, amount) =>
    set((s) => ({
      bundlePicks: s.bundlePicks.map((p) =>
        p.market_ticker === ticker ? { ...p, amount_dollars: amount } : p,
      ),
    })),

  clearBundle: () => set({ bundlePicks: [] }),

  setLoginModalOpen: (loginModalOpen) => set({ loginModalOpen }),
  setSearchModalOpen: (searchModalOpen) => set({ searchModalOpen }),
  setDepositModalOpen: (depositModalOpen) => set({ depositModalOpen }),
}));
