import type {
  BoostOrderRecord,
  CurveMarketSnapshot,
  CurvePositionRecord,
  CurveQuoteRecord,
  FillRecord,
  LeaderboardRow,
  MarketWindow,
  OrderRecord,
  OrderbookSnapshot,
  Outcome,
  PositionRecord,
  PublicTradeRecord,
  SeriesConfig,
  SocialTakeRecord,
  WalletBirthProvenance,
} from "@d5markets/shared";

export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
export const WS_BASE =
  process.env.NEXT_PUBLIC_WS_URL ?? "ws://localhost:4000/trade-api/ws/v1";

export interface UserSummary {
  user_id: string;
  username: string;
  stellar_address: string;
  account_kind?: "guest" | "passkey" | "smart-account" | "bot";
  avatar_seed: string;
  cash: string;
  buying_power: string;
  trade_credit: string;
  vault_available?: string;
  last_vault_tx?: string | null;
  session_key_ready?: boolean;
  elo: number;
  elo_tier: string;
  wins: number;
  losses: number;
  volume: string;
  realized_pnl: string;
  reward_points: number;
}

export interface ApiKeyInfo {
  keyId: string;
  prefix: string;
  name: string;
  permissions: string[];
  mode: string;
  maxOrderDollars: number;
  createdTsMs: number;
}

export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string | null;

  constructor(status: number, message: string, code: string | null = null) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.code = code;
  }
}

async function apiFetch<T>(
  path: string,
  opts: RequestInit = {},
  token?: string | null,
): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(opts.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(`${API_BASE}${path}`, {
    ...opts,
    headers,
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiRequestError(
      res.status,
      (data as { message?: string }).message ?? `HTTP ${res.status}`,
      typeof (data as { code?: unknown }).code === "string"
        ? (data as { code: string }).code
        : null,
    );
  }
  return data as T;
}

export const d5Api = {
  getExchangeStatus: () =>
    apiFetch<{
      exchange_active: boolean;
      network: string;
      onchain_fill_mirror_enabled: boolean;
      contracts: Record<string, string | null>;
      oracle_guard?: {
        contract_id?: string;
        admin?: string | null;
        primary_oracle: string;
        secondary_oracle: string | null;
        max_staleness_secs?: number | null;
        max_deviation_bps?: number | null;
        window_secs?: number | null;
        min_samples?: number | null;
        lookback_records?: number | null;
        health_ok?: boolean;
        health_issues?: string[];
        deviation_guard_enabled: boolean;
        secondary_checked_symbols?: string[];
        single_source_symbols?: string[];
        explorer_url?: string;
        note: string;
      };
    }>("/trade-api/v1/exchange/status"),

  getSeries: () => apiFetch<{ series: SeriesConfig[] }>("/trade-api/v1/series"),

  getMarkets: (params?: { status?: string; series_ticker?: string; category?: string }) => {
    const q = new URLSearchParams();
    if (params?.status) q.set("status", params.status);
    if (params?.series_ticker) q.set("series_ticker", params.series_ticker);
    if (params?.category) q.set("category", params.category);
    const qs = q.toString();
    return apiFetch<{ markets: MarketWindow[] }>(
      `/trade-api/v1/markets${qs ? `?${qs}` : ""}`,
    );
  },

  getMarket: (ticker: string) =>
    apiFetch<{
      market: MarketWindow;
      price_history: Array<{ price: number; t_ms: number }>;
    }>(`/trade-api/v1/markets/${encodeURIComponent(ticker)}`),

  getOrderbook: (ticker: string, mode?: "live" | "paper") =>
    apiFetch<{ orderbook: OrderbookSnapshot }>(
      `/trade-api/v1/markets/${encodeURIComponent(ticker)}/orderbook${mode ? `?mode=${mode}` : ""}`,
    ),

  getMarketTrades: (ticker: string, mode?: "live" | "paper") =>
    apiFetch<{ trades: PublicTradeRecord[] }>(
      `/trade-api/v1/markets/${encodeURIComponent(ticker)}/trades${mode ? `?mode=${mode}` : ""}`,
    ),

  authPasskey: () => {
    throw new Error("Use signInWithPasskey() or createPasskeyWallet() for verified WebAuthn auth.");
  },

  authGuest: (username?: string) =>
    apiFetch<{ token: string; user: UserSummary }>("/trade-api/v1/auth/guest", {
      method: "POST",
      body: JSON.stringify(username ? { username } : {}),
    }),

  revokeSession: (token: string) =>
    apiFetch<{ revoked: boolean }>(
      "/trade-api/v1/auth/session/revoke",
      { method: "POST", body: "{}" },
      token,
    ),

  getAccount: (token: string) =>
    apiFetch<{ account: UserSummary }>("/trade-api/v1/portfolio/account", {}, token),

  faucet: (token: string, amount_dollars = 100) =>
    apiFetch<{ credited_dollars: string }>(
      "/trade-api/v1/portfolio/faucet",
      { method: "POST", body: JSON.stringify({ amount_dollars }) },
      token,
    ),

  claimRewards: (token: string) =>
    apiFetch<{ claimed_dollars: string; points_spent: number; account: UserSummary }>(
      "/trade-api/v1/portfolio/rewards/claim",
      { method: "POST", body: "{}" },
      token,
    ),

  quickBuy: (
    token: string,
    body: {
      market_ticker: string;
      outcome: Outcome;
      amount_dollars: number;
      max_price?: string;
    },
  ) =>
    apiFetch<{
      order: OrderRecord;
      spent_dollars: string;
      credit_used_dollars: string;
      cash_used_dollars: string;
      contracts: string;
      avg_price: string;
    }>("/trade-api/v1/portfolio/quick-buy", { method: "POST", body: JSON.stringify(body) }, token),

  placeLimitOrder: (
    token: string,
    body: {
      market_ticker: string;
      outcome: Outcome;
      action: "buy" | "sell";
      price: string;
      count: string;
      post_only: boolean;
      client_order_id: string;
    },
  ) =>
    apiFetch<{ order: OrderRecord }>(
      "/trade-api/v1/portfolio/orders",
      { method: "POST", body: JSON.stringify(body) },
      token,
    ),

  cancelOrder: (token: string, orderId: string) =>
    apiFetch<{ order: OrderRecord }>(
      `/trade-api/v1/portfolio/orders/${encodeURIComponent(orderId)}`,
      { method: "DELETE" },
      token,
    ),

  placeBundle: (
    token: string,
    body: {
      picks: Array<{ market_ticker: string; outcome: Outcome; amount_dollars: number }>;
      take_body?: string;
    },
  ) =>
    apiFetch<{
      picks: Array<{
        status: "filled" | "rejected";
        market_ticker: string;
        spent_dollars?: string;
        contracts?: string;
        avg_price?: string;
        error?: string;
      }>;
    }>("/trade-api/v1/portfolio/bundle", { method: "POST", body: JSON.stringify(body) }, token),

  getBoostQuote: (marketTicker: string, outcome: Outcome, stake: number) =>
    apiFetch<{
      quote: {
        stake: string;
        multiplier: string;
        max_payout: string;
        rate_per_step: string;
        step_dollars: string;
        strike_price: string;
        contract_ask: string;
      };
    }>(
      `/trade-api/v1/portfolio/boosts/quote?market_ticker=${encodeURIComponent(marketTicker)}&outcome=${outcome}&stake=${stake}`,
    ),

  placeBoost: (
    token: string,
    body: {
      market_ticker: string;
      outcome: Outcome;
      stake: string;
      client_order_id: string;
    },
  ) =>
    apiFetch<{ boost: BoostOrderRecord }>(
      "/trade-api/v1/portfolio/boosts",
      { method: "POST", body: JSON.stringify(body) },
      token,
    ),

  cashOutBoost: (token: string, boostId: string) =>
    apiFetch<{ boost: BoostOrderRecord }>(
      `/trade-api/v1/portfolio/boosts/${encodeURIComponent(boostId)}/sell`,
      { method: "POST" },
      token,
    ),

  getOrders: (token: string, status?: string) =>
    apiFetch<{ orders: OrderRecord[] }>(
      `/trade-api/v1/portfolio/orders${status ? `?status=${status}` : ""}`,
      {},
      token,
    ),

  getPositions: (token: string) =>
    apiFetch<{ positions: PositionRecord[] }>("/trade-api/v1/portfolio/positions", {}, token),

  getFills: (token: string) =>
    apiFetch<{ fills: FillRecord[] }>("/trade-api/v1/portfolio/fills", {}, token),

  getBoosts: (token: string) =>
    apiFetch<{ boosts: BoostOrderRecord[] }>("/trade-api/v1/portfolio/boosts", {}, token),

  getApiKeys: (token: string) =>
    apiFetch<{ api_keys: ApiKeyInfo[] }>("/trade-api/v1/portfolio/api-keys", {}, token),

  createApiKey: (token: string, name: string) =>
    apiFetch<{ api_key: string; record: ApiKeyInfo }>(
      "/trade-api/v1/portfolio/api-keys",
      { method: "POST", body: JSON.stringify({ name, mode: "live" }) },
      token,
    ),

  getFeed: () =>
    apiFetch<{ trades: PublicTradeRecord[]; takes: SocialTakeRecord[] }>(
      "/trade-api/v1/social/feed",
    ),

  postTake: (
    token: string,
    body: {
      market_ticker: string;
      outcome: Outcome;
      amount: string;
      entry_price: string;
      body: string;
    },
  ) =>
    apiFetch<{ take: SocialTakeRecord }>(
      "/trade-api/v1/social/takes",
      { method: "POST", body: JSON.stringify(body) },
      token,
    ),

  likeTake: (token: string, takeId: string) =>
    apiFetch<{ take: SocialTakeRecord }>(
      `/trade-api/v1/social/takes/${encodeURIComponent(takeId)}/like`,
      { method: "POST" },
      token,
    ),

  copyTake: (token: string, takeId: string, amount_dollars = 5) =>
    apiFetch<{
      take: SocialTakeRecord;
      spent_dollars: string;
      avg_price: string;
      credited_copy: boolean;
      reward_points_awarded: number;
    }>(
      `/trade-api/v1/social/takes/${encodeURIComponent(takeId)}/copy`,
      { method: "POST", body: JSON.stringify({ amount_dollars }) },
      token,
    ),

  getLeaderboard: (mode: "elo" | "pnl" | "tournament") =>
    apiFetch<{ mode: string; leaderboard: LeaderboardRow[] }>(
      `/trade-api/v1/social/leaderboard?mode=${mode}`,
    ),

  getTournament: () =>
    apiFetch<{
      tournament: {
        title: string;
        kind: "sliding";
        demo_cash: true;
        prize_pool_usdc: null;
        prizes: string[];
        min_volume_dollars: number;
        window_ms: number;
        starts_ts_ms: number;
        ends_ts_ms: number;
        standings: LeaderboardRow[];
      };
    }>("/trade-api/v1/social/tournament"),

  bindSmartAccount: (
    token: string,
    contract_id: string,
    credential_id?: string,
    wallet_provenance?: WalletBirthProvenance,
  ) =>
    apiFetch<{ user: UserSummary }>(
      "/trade-api/v1/auth/passkey/smart-account",
      {
        method: "POST",
        body: JSON.stringify({ contract_id, credential_id, wallet_provenance }),
      },
      token,
    ),

  getPasskeyWalletProvenance: (token: string) =>
    apiFetch<{
      credential_id: string | null;
      contract_id: string;
      public_key: string | null;
      wallet_provenance: WalletBirthProvenance | null;
    }>(
      "/trade-api/v1/auth/passkey/provenance",
      {},
      token,
    ),

  prepareSessionKey: (token: string) =>
    apiFetch<{
      public_key: string;
      verifier: string;
      note: string;
      vault_contract_id?: string;
      market_settlement_contract_id?: string;
      usdc_contract_id?: string;
      settlement_rule_name?: string;
    }>(
      "/trade-api/v1/auth/session-key/prepare",
      { method: "POST", body: "{}" },
      token,
    ),

  submitSessionKeyAdminAction: (
    token: string,
    payload: { func: string; auth: string[] },
  ) =>
    apiFetch<{ tx_hash: string; status: "confirmed" }>(
      "/trade-api/v1/auth/session-key/admin-action",
      { method: "POST", body: JSON.stringify(payload) },
      token,
    ),

  confirmSessionKey: (token: string, public_key: string) =>
    apiFetch<{ session_key_ready: boolean; user: UserSummary }>(
      "/trade-api/v1/auth/session-key/confirm",
      { method: "POST", body: JSON.stringify({ public_key }) },
      token,
    ),

  getVault: (token: string) =>
    apiFetch<{
      account_kind: string;
      stellar_address: string;
      vault_available: string | null;
      wallet_usdc: string | null;
      last_vault_tx: string | null;
      demo_cash: string;
      session_key_ready: boolean;
      session_key_recovery_required: boolean;
      vault_withdraw_rules_ready: boolean;
      vault_deposit_rules_ready: boolean;
      onchain_rules_ready: boolean;
    }>("/trade-api/v1/portfolio/vault", {}, token),

  confirmVaultDeposit: (token: string, tx_hash: string, amount_dollars?: number) =>
    apiFetch<{
      tx_hash: string;
      explorer_url: string;
      vault_available: string | null;
      account: UserSummary;
    }>(
      "/trade-api/v1/portfolio/vault/deposit/confirm",
      { method: "POST", body: JSON.stringify({ tx_hash, amount_dollars }) },
      token,
    ),

  confirmVaultWithdrawal: (token: string, tx_hash: string) =>
    apiFetch<{
      tx_hash: string;
      explorer_url: string;
      vault_available: string;
      wallet_usdc: string;
      account: UserSummary;
    }>(
      "/trade-api/v1/portfolio/vault/withdraw/confirm",
      { method: "POST", body: JSON.stringify({ tx_hash }) },
      token,
    ),

  getCurveMarket: (ticker: string) =>
    apiFetch<{ market: CurveMarketSnapshot }>(
      `/trade-api/v1/curve-markets/${encodeURIComponent(ticker)}`,
    ),

  quoteCurveMarket: (
    ticker: string,
    body: { mean: number; sigma: number; stake: number | string },
  ) =>
    apiFetch<{ quote: CurveQuoteRecord }>(
      `/trade-api/v1/curve-markets/${encodeURIComponent(ticker)}/quote`,
      { method: "POST", body: JSON.stringify(body) },
    ),

  placeCurveTrade: (
    token: string,
    ticker: string,
    body: { mean: number; sigma: number; stake: number | string; client_order_id: string },
  ) =>
    apiFetch<{ position: CurvePositionRecord }>(
      `/trade-api/v1/curve-markets/${encodeURIComponent(ticker)}/trade`,
      { method: "POST", body: JSON.stringify(body) },
      token,
    ),

  getCurvePositions: (token: string) =>
    apiFetch<{ positions: CurvePositionRecord[] }>(
      "/trade-api/v1/portfolio/curve-positions",
      {},
      token,
    ),

  getX402Info: () =>
    apiFetch<{
      protocol: string;
      network: string;
      asset: string;
      payTo: string;
      facilitatorMode: string;
      endpoints: Array<{ method: string; path: string; price: string; description: string }>;
    }>("/trade-api/v1/x402/info"),
};
