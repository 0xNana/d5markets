import crypto from "node:crypto";
import { Keypair } from "@stellar/stellar-sdk";
import {
  type AccountKind,
  type BoostOrderRecord,
  type FillRecord,
  type LeaderboardRow,
  type MarketWindow,
  type OrderAction,
  type OrderRecord,
  type OrderbookLevel,
  type OrderbookMode,
  type OrderbookSnapshot,
  type Outcome,
  type PositionRecord,
  type PublicTradeRecord,
  type SeriesConfig,
  type SocialTakeRecord,
  type TimeInForce,
  type TournamentSnapshot,
  BOOST_STEP_DOLLARS,
  COPY_TRADE_AMOUNT_DOLLARS,
  COPY_TRADE_REWARD_POINTS,
  SLIDING_TOURNAMENT_MIN_VOLUME_DOLLARS,
  SLIDING_TOURNAMENT_WINDOW_MS,
  STROOPS_PER_CENT_PER_CENTI,
  STROOPS_PER_DOLLAR,
  TAKER_TIERS,
  MAKER_TIERS,
  calculateEloDelta,
  calculateMakerRebateStroops,
  calculateTakerFeeStroops,
  centiToContractsStr,
  centsToPriceStr,
  computeBoostQuote,
  contractsStrToCenti,
  dollarsToStroops,
  getEloTier,
  priceStrToCents,
  stroopsToDollarsStr,
} from "@d5markets/shared";
import { config } from "../config.js";
import type { WsHub } from "./ws-hub.js";

export const MAX_RECENT_FILLS = 2_000;
export const MAX_RECENT_TRADES = 1_000;

export class ApiError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface UserAccount {
  userId: string;
  username: string;
  stellarAddress: string;
  credentialId: string | null;
  accountKind: AccountKind;
  sessionKeyPublic: string | null;
  sessionKeySecretEnc: string | null;
  lastVaultTx: string | null;
  vaultAvailableStroops: bigint;
  avatarSeed: string;
  cashStroops: bigint;
  heldStroops: bigint;
  tradeCreditStroops: bigint;
  elo: number;
  wins: number;
  losses: number;
  settledCount: number;
  volumeDollars: number;
  realizedPnlStroops: bigint;
  takerVolume30dDollars: number;
  makerContracts30d: number;
  rewardPoints: number;
  createdTsMs: number;
  faucetWindowStartMs: number;
  faucetWindowCount: number;
  faucetDayKey: string;
  faucetDayDollars: number;
}

export interface ApiKeyEntry {
  keyId: string;
  keyHash: string;
  prefix: string;
  userId: string;
  name: string;
  permissions: Array<"read" | "trade">;
  mode: "live" | "test";
  maxOrderDollars: number;
  createdTsMs: number;
}

export const SYSTEM_BOT_USER_IDS = [
  "usr_mm_bot",
  "usr_alpha_bot",
  "usr_mm_quoter",
  "usr_demo_taker",
  "usr_demo_take_maya",
  "usr_demo_take_kenji",
  "usr_demo_take_rio",
] as const;

const ONCHAIN_MARKET_MAKER_USER_IDS = new Set(["usr_mm_quoter"]);

export function hasOnchainTradingSigner(user: UserAccount): boolean {
  if (user.accountKind === "smart-account" && user.sessionKeySecretEnc) return true;
  if (
    user.accountKind !== "bot" ||
    !ONCHAIN_MARKET_MAKER_USER_IDS.has(user.userId) ||
    !config.mmBotSecretKey.startsWith("S")
  ) {
    return false;
  }
  try {
    return Keypair.fromSecret(config.mmBotSecretKey).publicKey() === user.stellarAddress;
  } catch {
    return false;
  }
}

export interface EngineSnapshot {
  users: UserAccount[];
  apiKeys: ApiKeyEntry[];
  windows: MarketWindow[];
  orders: Array<{
    orderId: string;
    clientOrderId: string;
    userId: string;
    marketTicker: string;
    outcome: Outcome;
    action: OrderAction;
    priceCents: number;
    timeInForce: TimeInForce;
    postOnly: boolean;
    status: "resting" | "executed" | "canceled";
    countCenti: number;
    fillCenti: number;
    remainingCenti: number;
    fillNotionalStroops: bigint;
    feesPaidStroops: bigint;
    heldStroops: bigint;
    heldVaultStroops: bigint;
    vaultBacked: boolean;
    heldContractsCenti: number;
    createdTsMs: number;
    updatedTsMs: number;
    seq: number;
    isApiOrder: boolean;
  }>;
  fills: FillRecord[];
  trades: PublicTradeRecord[];
  positions: Array<{
    userId: string;
    marketTicker: string;
    seriesTicker: string;
    upCenti: number;
    downCenti: number;
    upCostStroops: bigint;
    downCostStroops: bigint;
    realizedPnlStroops: bigint;
    settledPayoutStroops: bigint | null;
    claimed: boolean;
    onchainPayoutTx: string | null;
    onchainBacked: boolean;
  }>;
  boosts: Array<{
    boostId: string;
    clientOrderId: string;
    userId: string;
    marketTicker: string;
    outcome: Outcome;
    stakeStroops: bigint;
    betCostStroops: bigint;
    maxPayoutStroops: bigint;
    multiplier: number;
    strikePrice: number;
    priceToBeat: number;
    stepDollars: number;
    ratePerStepDollars: number;
    status: "open" | "settled" | "cashed_out";
    payoutStroops: bigint | null;
    createdTsMs: number;
    closeTsMs: number;
  }>;
  takes: SocialTakeRecord[];
  takeLikes: string[];
  takeCopies: string[];
}

export interface InternalOrder {
  orderId: string;
  clientOrderId: string;
  userId: string;
  marketTicker: string;
  outcome: Outcome;
  action: OrderAction;
  priceCents: number;
  timeInForce: TimeInForce;
  postOnly: boolean;
  status: "resting" | "executed" | "canceled";
  countCenti: number;
  fillCenti: number;
  remainingCenti: number;
  fillNotionalStroops: bigint;
  feesPaidStroops: bigint;
  heldStroops: bigint;
  heldVaultStroops: bigint;
  vaultBacked: boolean;
  heldContractsCenti: number;
  createdTsMs: number;
  updatedTsMs: number;
  seq: number;
  isApiOrder: boolean;
}

export interface OnchainFillEvent {
  window: MarketWindow;
  taker: InternalOrder;
  maker: InternalOrder;
  fillCenti: number;
  takerPriceCents: number;
  takerFeeStroops: bigint;
  makerRebateStroops: bigint;
  takerFillId: string;
  makerFillId: string;
}

export interface OnchainFillReceipt {
  txHash: string;
  method: "mint_pair" | "transfer_position";
}

type FillHook = (event: OnchainFillEvent) => Promise<OnchainFillReceipt | null>;

interface InternalPosition {
  userId: string;
  marketTicker: string;
  seriesTicker: string;
  upCenti: number;
  downCenti: number;
  upCostStroops: bigint;
  downCostStroops: bigint;
  realizedPnlStroops: bigint;
  settledPayoutStroops: bigint | null;
  claimed: boolean;
  onchainPayoutTx: string | null;
  onchainBacked: boolean;
}

interface InternalBoost {
  boostId: string;
  clientOrderId: string;
  userId: string;
  marketTicker: string;
  outcome: Outcome;
  stakeStroops: bigint;
  betCostStroops: bigint;
  maxPayoutStroops: bigint;
  multiplier: number;
  strikePrice: number;
  priceToBeat: number;
  stepDollars: number;
  ratePerStepDollars: number;
  status: "open" | "settled" | "cashed_out";
  payoutStroops: bigint | null;
  createdTsMs: number;
  closeTsMs: number;
}

export const DEFAULT_SERIES: SeriesConfig[] = [
  {
    series_ticker: "btc-5m",
    symbol: "BTC",
    name: "Bitcoin",
    category: "crypto",
    cadence_secs: 300,
    price_decimals: 2,
    boost_enabled: true,
    boost_step_dollars: BOOST_STEP_DOLLARS["btc-5m"],
    status: "active",
  },
  {
    series_ticker: "btc-15m",
    symbol: "BTC",
    name: "Bitcoin",
    category: "crypto",
    cadence_secs: 900,
    price_decimals: 2,
    boost_enabled: true,
    boost_step_dollars: BOOST_STEP_DOLLARS["btc-15m"],
    status: "active",
  },
  {
    series_ticker: "eth-5m",
    symbol: "ETH",
    name: "Ethereum",
    category: "crypto",
    cadence_secs: 300,
    price_decimals: 2,
    boost_enabled: true,
    boost_step_dollars: BOOST_STEP_DOLLARS["eth-5m"],
    status: "active",
  },
  {
    series_ticker: "sol-5m",
    symbol: "SOL",
    name: "Solana",
    category: "crypto",
    cadence_secs: 300,
    price_decimals: 2,
    boost_enabled: true,
    boost_step_dollars: BOOST_STEP_DOLLARS["sol-5m"],
    status: "active",
  },
  {
    series_ticker: "xlm-5m",
    symbol: "XLM",
    name: "Stellar Lumens",
    category: "crypto",
    cadence_secs: 300,
    price_decimals: 4,
    boost_enabled: true,
    boost_step_dollars: BOOST_STEP_DOLLARS["xlm-5m"],
    status: "active",
  },
];

// Keep only as long as persisted demo windows need orderly closeout. These are
// hidden from public catalogs, cannot accept orders, and never open new windows.
const RETIRED_SERIES: SeriesConfig[] = [
  {
    series_ticker: "aapl-15m",
    symbol: "AAPL",
    name: "Apple",
    category: "stocks",
    cadence_secs: 900,
    price_decimals: 4,
    boost_enabled: true,
    boost_step_dollars: 1,
    status: "paused",
  },
  {
    series_ticker: "nvda-15m",
    symbol: "NVDA",
    name: "Nvidia",
    category: "stocks",
    cadence_secs: 900,
    price_decimals: 4,
    boost_enabled: true,
    boost_step_dollars: 1,
    status: "paused",
  },
  {
    series_ticker: "openai-15m",
    symbol: "OPENAI",
    name: "OpenAI",
    category: "pre-ipo",
    cadence_secs: 900,
    price_decimals: 2,
    boost_enabled: false,
    boost_step_dollars: 0,
    status: "paused",
  },
];

function crc32Simple(input: string): number {
  let crc = 0xffffffff;
  for (let i = 0; i < input.length; i++) {
    crc ^= input.charCodeAt(i);
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export class MatchingEngine {
  static readonly sessionTtlMs = 12 * 60 * 60 * 1000;
  readonly series = new Map<string, SeriesConfig>();
  readonly windows = new Map<string, MarketWindow>();
  readonly users = new Map<string, UserAccount>();
  readonly usersByAddress = new Map<string, string>();
  readonly usersByUsername = new Map<string, string>();
  readonly apiKeysByHash = new Map<string, ApiKeyEntry>();
  private readonly sessionTokens = new Map<string, { userId: string; expiresAtMs: number }>();

  private readonly orders = new Map<string, InternalOrder>();
  private readonly ordersByClientId = new Map<string, string>(); // `${userId}:${clientOrderId}` -> orderId
  private readonly positions = new Map<string, InternalPosition>(); // `${userId}:${ticker}`
  private readonly fills: FillRecord[] = [];
  private readonly trades: PublicTradeRecord[] = [];
  private readonly boosts = new Map<string, InternalBoost>();
  private readonly boostsByClientId = new Map<string, string>();
  private readonly takes: SocialTakeRecord[] = [];
  private readonly takeLikes = new Set<string>(); // `${takeId}:${userId}`
  private readonly takeCopies = new Set<string>(); // `${takeId}:${userId}`

  private orderSeq = 1;
  private fillSeq = 1;
  private tradeSeq = 1;
  private boostSeq = 1;
  private takeSeq = 1;
  private persistHook: (() => void) | null = null;
  private hydrating = false;
  private fillHook: FillHook | null = null;
  private vaultReserveHook: ((userId: string) => bigint) | null = null;
  private vaultLedgerHook: ((userId: string) => bigint) | null = null;
  private orderQueue: Promise<void> = Promise.resolve();
  private readonly pendingFillOrders = new Set<string>();

  constructor(private readonly wsHub: WsHub) {
    for (const s of [...DEFAULT_SERIES, ...RETIRED_SERIES]) {
      this.series.set(s.series_ticker, s);
    }

    // Seed system Market Maker & Underwriter accounts for continuous Testnet liquidity
    this.ensureUser({
      userId: "usr_mm_bot",
      username: "d5_Liquidity",
      stellarAddress: "GD5MMBOTLIQUIDITYPROVIDERSTELLARTESTNET0000000000000001",
      initialCashStroops: 1_000_000n * STROOPS_PER_DOLLAR,
      elo: 1420,
      accountKind: "bot",
    });
    this.ensureUser({
      userId: "usr_alpha_bot",
      username: "StellarQuoter",
      stellarAddress: "GD5ALPHAQUOTERSTELLARTESTNET00000000000000000000000002",
      initialCashStroops: 250_000n * STROOPS_PER_DOLLAR,
      elo: 1680,
      accountKind: "bot",
    });
  }

  private requireActiveSeries(window: MarketWindow): SeriesConfig {
    const series = this.series.get(window.series_ticker);
    if (!series || series.status !== "active") {
      throw new ApiError(409, "SERIES_PAUSED", "This market series is no longer trading.");
    }
    return series;
  }

  ensureUser(params: {
    userId?: string;
    username?: string;
    stellarAddress: string;
    credentialId?: string | null;
    initialCashStroops?: bigint;
    initialCreditStroops?: bigint;
    elo?: number;
    accountKind?: AccountKind;
  }): UserAccount {
    const existingById = params.userId ? this.users.get(params.userId) : undefined;
    if (existingById) {
      if (params.credentialId && !existingById.credentialId) {
        existingById.credentialId = params.credentialId;
        this.notifyPersist();
      }
      return existingById;
    }
    const existingId = this.usersByAddress.get(params.stellarAddress);
    if (existingId) {
      const existing = this.users.get(existingId)!;
      if (params.credentialId && !existing.credentialId) {
        existing.credentialId = params.credentialId;
        this.notifyPersist();
      }
      return existing;
    }

    const accountKind = params.accountKind ?? (params.credentialId ? "passkey" : "guest");
    const getsDemoCash = accountKind === "guest" || accountKind === "bot";
    const userId = params.userId ?? `usr_${crypto.randomBytes(6).toString("hex")}`;
    const rawUsername =
      params.username ??
      `Orbit${crypto.createHash("sha256").update(params.stellarAddress).digest("hex").slice(0, 6)}`;
    let username = rawUsername;
    if (this.usersByUsername.has(username.toLowerCase())) {
      username = `${rawUsername}_${crypto.randomBytes(2).toString("hex")}`;
    }

    const user: UserAccount = {
      userId,
      username,
      stellarAddress: params.stellarAddress,
      credentialId: params.credentialId ?? null,
      accountKind,
      sessionKeyPublic: null,
      sessionKeySecretEnc: null,
      lastVaultTx: null,
      vaultAvailableStroops: 0n,
      avatarSeed: crypto.createHash("sha256").update(userId).digest("hex").slice(0, 12),
      cashStroops: params.initialCashStroops ?? (getsDemoCash ? 100n * STROOPS_PER_DOLLAR : 0n),
      heldStroops: 0n,
      tradeCreditStroops: params.initialCreditStroops ?? (accountKind === "guest" ? 10n * STROOPS_PER_DOLLAR : 0n),
      elo: params.elo ?? 100,
      wins: 0,
      losses: 0,
      settledCount: 0,
      volumeDollars: 0,
      realizedPnlStroops: 0n,
      takerVolume30dDollars: 0,
      makerContracts30d: 0,
      rewardPoints: 0,
      createdTsMs: Date.now(),
      faucetWindowStartMs: 0,
      faucetWindowCount: 0,
      faucetDayKey: "",
      faucetDayDollars: 0,
    };
    this.users.set(userId, user);
    this.usersByAddress.set(params.stellarAddress, userId);
    this.usersByUsername.set(username.toLowerCase(), userId);
    this.notifyPersist();
    return user;
  }

  issueSessionToken(userId: string, nowMs = Date.now()): string {
    if (!this.users.has(userId)) {
      throw new ApiError(404, "USER_NOT_FOUND", "User not found");
    }
    const token = `d5s_${crypto.randomBytes(24).toString("hex")}`;
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    this.sessionTokens.set(tokenHash, {
      userId,
      expiresAtMs: nowMs + MatchingEngine.sessionTtlMs,
    });
    return token;
  }

  revokeSessionToken(token: string): boolean {
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    return this.sessionTokens.delete(tokenHash);
  }

  createApiKey(
    userId: string,
    name: string,
    permissions: Array<"read" | "trade"> = ["read", "trade"],
    mode: "live" | "test" = "live",
    maxOrderDollars = 1000,
  ): { api_key: string; record: Omit<ApiKeyEntry, "keyHash"> } {
    const rawKey = `d5_${mode}_${crypto.randomBytes(20).toString("hex")}`;
    const keyHash = crypto.createHash("sha256").update(rawKey).digest("hex");
    const entry: ApiKeyEntry = {
      keyId: `key_${crypto.randomBytes(5).toString("hex")}`,
      keyHash,
      prefix: rawKey.slice(0, 14),
      userId,
      name,
      permissions,
      mode,
      maxOrderDollars,
      createdTsMs: Date.now(),
    };
    this.apiKeysByHash.set(keyHash, entry);
    this.notifyPersist();
    const { keyHash: _omit, ...safeRecord } = entry;
    return { api_key: rawKey, record: safeRecord };
  }

  resolveAuthToken(
    token: string,
    nowMs = Date.now(),
  ): { userId: string; apiKeyId?: string; permissions: Array<"read" | "trade"> } | null {
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    const session = this.sessionTokens.get(tokenHash);
    if (session && session.expiresAtMs <= nowMs) {
      this.sessionTokens.delete(tokenHash);
    } else if (session && this.users.has(session.userId)) {
      return { userId: session.userId, permissions: ["read", "trade"] };
    }
    const apiKey = this.apiKeysByHash.get(tokenHash);
    if (apiKey && this.users.has(apiKey.userId)) {
      return {
        userId: apiKey.userId,
        apiKeyId: apiKey.keyId,
        permissions: apiKey.permissions,
      };
    }
    return null;
  }

  faucetDeposit(userId: string, amountDollars: number): UserAccount {
    const user = this.requireUser(userId);
    if (user.accountKind !== "guest") {
      throw new ApiError(403, "DEMO_ACCOUNT_REQUIRED", "Demo cash is only available in guest sessions.");
    }
    if (amountDollars <= 0 || amountDollars > 1_000) {
      throw new ApiError(400, "FAUCET_LIMIT", "Demo faucet credits are limited to $1,000 per request.");
    }

    const now = Date.now();
    if (now - user.faucetWindowStartMs > 10 * 60_000) {
      user.faucetWindowStartMs = now;
      user.faucetWindowCount = 0;
    }
    if (user.faucetWindowCount >= 6) {
      throw new ApiError(429, "FAUCET_RATE_LIMIT", "Demo faucet is limited to 6 requests every 10 minutes.");
    }

    const dayKey = new Date(now).toISOString().slice(0, 10);
    if (user.faucetDayKey !== dayKey) {
      user.faucetDayKey = dayKey;
      user.faucetDayDollars = 0;
    }
    if (user.faucetDayDollars + amountDollars > 5_000) {
      throw new ApiError(429, "FAUCET_DAILY_CAP", "Demo faucet is limited to $5,000 per UTC day.");
    }

    user.faucetWindowCount += 1;
    user.faucetDayDollars += amountDollars;
    user.cashStroops += dollarsToStroops(amountDollars);
    this.notifyPersist();
    return user;
  }

  claimCreatorRewards(userId: string): {
    claimed_dollars: string;
    points_spent: number;
    user: UserAccount;
  } {
    const user = this.requireUser(userId);
    if (user.accountKind !== "guest") {
      throw new ApiError(403, "DEMO_ACCOUNT_REQUIRED", "Demo trade credit is only available in guest sessions.");
    }
    const blocks = Math.min(20, Math.floor(user.rewardPoints / 500));
    if (blocks <= 0) {
      throw new ApiError(400, "INSUFFICIENT_POINTS", "Need at least 500 pts to claim $5.00 credit.");
    }
    const pointsSpent = blocks * 500;
    const dollars = blocks * 5;
    user.rewardPoints -= pointsSpent;
    user.tradeCreditStroops += dollarsToStroops(dollars);
    this.notifyPersist();
    return {
      claimed_dollars: dollars.toFixed(2),
      points_spent: pointsSpent,
      user,
    };
  }

  getAvailableBuyingPowerStroops(user: UserAccount): bigint {
    return user.cashStroops - user.heldStroops;
  }

  getAvailableVaultBuyingPowerStroops(user: UserAccount): bigint {
    let reserved = 0n;
    const nowMs = Date.now();
    for (const order of this.orders.values()) {
      if (order.userId !== user.userId || order.status !== "resting") continue;
      if (!this.isOrderWindowTradable(order, nowMs)) continue;
      reserved += order.heldVaultStroops;
    }
    reserved += this.vaultReserveHook?.(user.userId) ?? 0n;
    const ledger = this.vaultLedgerHook?.(user.userId) ?? 0n;
    const available = user.vaultAvailableStroops - reserved + ledger;
    return available > 0n ? available : 0n;
  }

  isWindowTradable(window: MarketWindow | undefined, nowMs = Date.now()): boolean {
    return Boolean(window && window.status === "open" && nowMs < window.close_ts_ms);
  }

  /**
   * Resting quotes on closed, settling, or settled windows cannot trade, so their
   * cash and D5Vault holds must be released immediately. Settlement can lag the
   * close boundary while OracleGuard confirms, and a restart can rehydrate stale
   * resting orders after a window is already settled.
   */
  releaseUntradableOrderHolds(nowMs = Date.now()): number {
    let released = 0;
    const touchedWindows = new Set<string>();
    for (const order of this.orders.values()) {
      if (order.status !== "resting") continue;
      if (this.pendingFillOrders.has(order.orderId)) continue;
      if (this.isOrderWindowTradable(order, nowMs)) continue;
      order.status = "canceled";
      order.updatedTsMs = nowMs;
      this.releaseOrderHolds(order);
      this.wsHub.sendUserEvent(order.userId, "user_orders", "user_order", this.toOrderRecord(order));
      this.discardTerminalMarketMakerOrder(order);
      touchedWindows.add(order.marketTicker);
      released += 1;
    }
    this.recomputeUserCashHolds();
    for (const ticker of touchedWindows) {
      const window = this.windows.get(ticker);
      if (!window) continue;
      this.refreshWindowBBO(ticker);
      this.broadcastBookSnapshot(window);
    }
    if (released > 0) this.notifyPersist();
    return released;
  }

  getUserTakerRate(user: UserAccount): number {
    let rate: number = TAKER_TIERS[0].rate;
    for (const t of TAKER_TIERS) {
      if (user.takerVolume30dDollars >= t.minVolumeDollars) {
        rate = t.rate;
      }
    }
    return rate;
  }

  getUserMakerRebatePct(user: UserAccount, category: string): number {
    let tier: (typeof MAKER_TIERS)[number] = MAKER_TIERS[0];
    for (const t of MAKER_TIERS) {
      if (user.makerContracts30d >= t.minContracts) {
        tier = t;
      }
    }
    return category === "crypto" ? tier.cryptoRebatePct : tier.otherRebatePct;
  }

  upsertWindow(win: MarketWindow): void {
    this.windows.set(win.ticker, win);
    this.refreshWindowBBO(win.ticker);
    this.notifyPersist();
  }

  /**
   * Places a limit order (resting or crossing) with binary complement matching:
   * - Buy Up at p matches Sell Up <= p OR Buy Down >= (100 - p).
   * - Sell Up at p matches Buy Up >= p.
   */
  placeOrder(
    userId: string,
    input: {
      market_ticker: string;
      outcome: Outcome;
      action: OrderAction;
      price: string;
      count: string;
      time_in_force: TimeInForce;
      post_only: boolean;
      client_order_id: string;
    },
    isApiOrder = false,
  ): Promise<OrderRecord> {
    const run = this.orderQueue.then(() =>
      this.placeOrderSerialized(userId, input, isApiOrder),
    );
    this.orderQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async placeOrderSerialized(
    userId: string,
    input: {
      market_ticker: string;
      outcome: Outcome;
      action: OrderAction;
      price: string;
      count: string;
      time_in_force: TimeInForce;
      post_only: boolean;
      client_order_id: string;
    },
    isApiOrder: boolean,
  ): Promise<OrderRecord> {
    const user = this.requireUser(userId);
    const idempKey = `${userId}:${input.client_order_id}`;
    const existingId = this.ordersByClientId.get(idempKey);
    if (existingId) {
      const existing = this.orders.get(existingId)!;
      const requestedCents = priceStrToCents(input.price);
      const requestedCenti = contractsStrToCenti(input.count);
      if (
        existing.marketTicker !== input.market_ticker ||
        existing.outcome !== input.outcome ||
        existing.action !== input.action ||
        existing.priceCents !== requestedCents ||
        existing.countCenti !== requestedCenti
      ) {
        throw new ApiError(409, "IDEMPOTENCY_CONFLICT", "client_order_id reused with different order");
      }
      return this.toOrderRecord(existing);
    }

    const window = this.windows.get(input.market_ticker);
    if (!window) {
      throw new ApiError(404, "MARKET_NOT_FOUND", `Unknown market ${input.market_ticker}`);
    }
    this.requireActiveSeries(window);
    if (window.status !== "open" || Date.now() >= window.close_ts_ms) {
      throw new ApiError(400, "MARKET_NOT_OPEN", "This window isn't trading right now.");
    }
    const vaultBacked = this.isVaultBackedCryptoOrder(user, window);
    const paperCryptoAccount = this.isPaperCryptoAccount(user);
    if (
      config.enableOnchainFillMirror &&
      window.category === "crypto" &&
      !vaultBacked &&
      !paperCryptoAccount
    ) {
      throw new ApiError(
        403,
        "ONCHAIN_ACCOUNT_REQUIRED",
        "Crypto orders require a confirmed D5Vault smart account. Guest sessions use the separate demo book.",
      );
    }
    if (vaultBacked && !this.fillHook) {
      throw new ApiError(
        503,
        "ONCHAIN_SETTLEMENT_UNAVAILABLE",
        "Chain-confirmed settlement is enabled but its settlement service is unavailable.",
      );
    }
    if (vaultBacked && window.onchain_open_status !== "confirmed") {
      throw new ApiError(409, "ONCHAIN_WINDOW_NOT_READY", "This crypto window is not confirmed on Stellar.");
    }

    const priceCents = priceStrToCents(input.price);
    const countCenti = contractsStrToCenti(input.count);
    const takerRate = this.getUserTakerRate(user);

    // Pre-flight collateral / position checks
    let maxHoldStroops = 0n;
    let maxVaultHoldStroops = 0n;
    let holdContractsCenti = 0;
    if (this.isLivePasskeyAccount(user) && !vaultBacked) {
      throw new ApiError(
        409,
        "D5VAULT_SETTLEMENT_REQUIRED",
        "Passkey accounts can trade only when D5Vault USDC settlement is available on a confirmed Stellar market.",
      );
    }

    if (input.action === "buy") {
      const baseCost = BigInt(countCenti) * BigInt(priceCents) * STROOPS_PER_CENT_PER_CENTI;
      const maxFee = input.post_only ? 0n : calculateTakerFeeStroops(countCenti, priceCents, takerRate);
      maxHoldStroops = baseCost + maxFee;
      if (vaultBacked) {
        maxVaultHoldStroops = maxHoldStroops;
        if (this.getAvailableVaultBuyingPowerStroops(user) < maxVaultHoldStroops) {
          throw new ApiError(
            400,
            "INSUFFICIENT_VAULT_COLLATERAL",
            "Your available D5Vault USDC is too low for that order. Deposit Circle Testnet USDC into D5Vault and retry.",
          );
        }
      } else if (this.getAvailableBuyingPowerStroops(user) < maxHoldStroops) {
        throw new ApiError(400, "INSUFFICIENT_BALANCE", "Insufficient demo cash for that order.");
      }
    } else {
      const pos = this.getOrCreatePosition(userId, input.market_ticker, window.series_ticker);
      if (vaultBacked && !pos.onchainBacked) {
        throw new ApiError(
          409,
          "ONCHAIN_POSITION_REQUIRED",
          "This position was not created by a Stellar-confirmed fill, so it cannot be sold from D5Vault.",
        );
      }
      if (vaultBacked && !input.post_only) {
        maxVaultHoldStroops = calculateTakerFeeStroops(countCenti, priceCents, takerRate);
        if (this.getAvailableVaultBuyingPowerStroops(user) < maxVaultHoldStroops) {
          throw new ApiError(
            400,
            "INSUFFICIENT_VAULT_COLLATERAL",
            "Your D5Vault USDC must cover the taker fee for this sell order.",
          );
        }
      }
      const availableContracts =
        (input.outcome === "up" ? pos.upCenti : pos.downCenti) -
        this.getRestingSellReserved(userId, input.market_ticker, input.outcome);
      if (availableContracts < countCenti) {
        throw new ApiError(400, "INSUFFICIENT_POSITION", "You don't hold that many contracts to sell.");
      }
      holdContractsCenti = countCenti;
    }

    const now = Date.now();
    const order: InternalOrder = {
      orderId: `o${100000 + this.orderSeq}`,
      clientOrderId: input.client_order_id,
      userId,
      marketTicker: input.market_ticker,
      outcome: input.outcome,
      action: input.action,
      priceCents,
      timeInForce: input.time_in_force,
      postOnly: input.post_only,
      status: "resting",
      countCenti,
      fillCenti: 0,
      remainingCenti: countCenti,
      fillNotionalStroops: 0n,
      feesPaidStroops: 0n,
      heldStroops: vaultBacked ? 0n : maxHoldStroops,
      heldVaultStroops: maxVaultHoldStroops,
      vaultBacked,
      heldContractsCenti: holdContractsCenti,
      createdTsMs: now,
      updatedTsMs: now,
      seq: this.orderSeq++,
      isApiOrder,
    };

    // Check post_only crossing before reserving funds
    const candidates = this.findMatchingCandidates(order);
    if (order.postOnly && candidates.length > 0) {
      throw new ApiError(
        400,
        "POST_ONLY_CROSS",
        'That price would trade right away — untick "resting order only" or choose a price that rests.',
      );
    }

    // Reserve collateral
    user.heldStroops += order.heldStroops;
    this.orders.set(order.orderId, order);
    this.ordersByClientId.set(idempKey, order.orderId);

    // Match against resting book
    let settlementFailed = false;
    let settlementError: unknown;
    for (const maker of candidates) {
      if (order.remainingCenti <= 0) break;
      if (maker.userId === order.userId) continue; // Self-trade prevention
      if (maker.status !== "resting" || maker.remainingCenti <= 0) continue;
      if (config.enableOnchainFillMirror && window.category === "crypto") {
        const makerUser = this.users.get(maker.userId);
        if (!makerUser || maker.vaultBacked !== order.vaultBacked) {
          continue;
        }
        if (order.vaultBacked && !hasOnchainTradingSigner(makerUser)) {
          continue;
        }
        if (
          maker.action === "buy" &&
          maker.vaultBacked &&
          maker.heldVaultStroops <
            BigInt(maker.remainingCenti) * BigInt(maker.priceCents) * STROOPS_PER_CENT_PER_CENTI
        ) {
          continue;
        }
      }

      const fillCenti = Math.min(order.remainingCenti, maker.remainingCenti);
      const execPriceCents = this.determineExecutionPriceCents(order, maker);
      this.pendingFillOrders.add(order.orderId);
      this.pendingFillOrders.add(maker.orderId);
      try {
        const settled = await this.executeMatch(
          window,
          order,
          maker,
          fillCenti,
          execPriceCents,
        );
        if (!settled) {
          settlementFailed = true;
          break;
        }
        this.discardTerminalMarketMakerOrder(maker);
      } catch (err) {
        settlementError = err;
        settlementFailed = true;
        break;
      } finally {
        this.pendingFillOrders.delete(order.orderId);
        this.pendingFillOrders.delete(maker.orderId);
      }
    }

    // Finalize order state after matching
    if (settlementFailed) {
      order.status = "canceled";
      this.releaseOrderHolds(order);
    } else if (order.remainingCenti === 0) {
      order.status = "executed";
      this.releaseOrderHolds(order);
    } else if (order.timeInForce === "immediate_or_cancel") {
      order.status = "canceled";
      this.releaseOrderHolds(order);
    } else {
      // Adjust remaining cash hold to actual remaining quantity
      this.recomputeRemainingHold(order, takerRate);
    }
    order.updatedTsMs = Date.now();

    if (settlementFailed && order.fillCenti === 0) {
      this.orders.delete(order.orderId);
      this.ordersByClientId.delete(idempKey);
      this.notifyPersist();
      if (settlementError instanceof ApiError) throw settlementError;
      throw new ApiError(
        503,
        "ONCHAIN_SETTLEMENT_FAILED",
        "The trade was not recorded because Stellar did not confirm settlement.",
      );
    }

    const record = this.toOrderRecord(order);
    this.discardTerminalMarketMakerOrder(order);
    this.wsHub.sendUserEvent(userId, "user_orders", "user_order", record);
    this.refreshWindowBBO(window.ticker);
    this.broadcastBookSnapshot(window);
    this.notifyPersist();
    return record;
  }

  /**
   * Quick dollar-budgeted buy/sell from the ticket UI (uses trade credit before cash for buys).
   */
  async quickMarketTrade(
    userId: string,
    input: {
      market_ticker: string;
      outcome: Outcome;
      amount_dollars: number;
      max_price?: string;
      client_order_id?: string;
    },
  ): Promise<{
    order: OrderRecord;
    spent_dollars: string;
    credit_used_dollars: string;
    cash_used_dollars: string;
    contracts: string;
    avg_price: string;
  }> {
    const user = this.requireUser(userId);
    const window = this.windows.get(input.market_ticker);
    if (!window) {
      throw new ApiError(404, "MARKET_NOT_FOUND", `Unknown market ${input.market_ticker}`);
    }
    this.requireActiveSeries(window);
    if (window.status !== "open" || Date.now() >= window.close_ts_ms) {
      throw new ApiError(400, "MARKET_NOT_OPEN", "This window isn't trading right now.");
    }

    const vaultBacked = this.isVaultBackedCryptoOrder(user, window);
    const separateBooks = config.enableOnchainFillMirror && window.category === "crypto";
    const book = this.getOrderbook(
      input.market_ticker,
      separateBooks ? (vaultBacked ? "live" : "paper") : undefined,
    );
    const bidLevel = input.outcome === "up" ? book.down[0] : book.up[0];
    const askStr = separateBooks
      ? bidLevel
        ? centsToPriceStr(100 - priceStrToCents(bidLevel[0]))
        : null
      : input.outcome === "up"
        ? window.up_ask
        : window.down_ask;
    if (!askStr) {
      throw new ApiError(400, "NO_LIQUIDITY", `No one is selling ${input.outcome} right now.`);
    }
    const limitCents = input.max_price
      ? priceStrToCents(input.max_price)
      : Math.min(99, priceStrToCents(askStr) + 3); // 3c price protection

    // Convert budget into contracts accounting for ask + fee
    const askCents = priceStrToCents(askStr);
    const estContracts = Math.min(
      10_000,
      Math.max(0.01, Math.floor((input.amount_dollars / (askCents / 100)) * 100) / 100),
    );
    const clientOrderId =
      input.client_order_id ?? `qb-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;

    // Credit covers immediate buys first
    const maxSpendStroops = dollarsToStroops(input.amount_dollars);
    const creditBefore = user.tradeCreditStroops;
    const creditReserve = vaultBacked
      ? 0n
      : creditBefore > 0n
        ? creditBefore < maxSpendStroops
          ? creditBefore
          : maxSpendStroops
        : 0n;
    if (creditReserve > 0n) {
      // Temporarily convert reserved trade credit into cash for matching; unused portion is reverted
      user.tradeCreditStroops -= creditReserve;
      user.cashStroops += creditReserve;
    }

    let order: OrderRecord;
    try {
      order = await this.placeOrder(userId, {
        market_ticker: input.market_ticker,
        outcome: input.outcome,
        action: "buy",
        price: centsToPriceStr(limitCents),
        count: estContracts.toFixed(2),
        time_in_force: "immediate_or_cancel",
        post_only: false,
        client_order_id: clientOrderId,
      });
    } catch (err) {
      // Refund unused temporary credit conversion
      user.cashStroops -= creditReserve;
      user.tradeCreditStroops += creditReserve;
      throw err;
    }

    const filledCenti = contractsStrToCenti(order.fill_count);
    const avgCents = order.average_fill_price ? priceStrToCents(order.average_fill_price) : askCents;
    const spentStroops =
      BigInt(filledCenti) * BigInt(avgCents) * STROOPS_PER_CENT_PER_CENTI +
      dollarsToStroops(order.fees_paid);

    const creditUsed = spentStroops < creditReserve ? spentStroops : creditReserve;
    const unusedCredit = creditReserve - creditUsed;
    if (unusedCredit > 0n) {
      user.cashStroops -= unusedCredit;
      user.tradeCreditStroops += unusedCredit;
    }

    if (filledCenti === 0) {
      throw new ApiError(
        400,
        "NO_FILL",
        "Your order could not be filled. No contracts were purchased.",
      );
    }

    const cashUsed = vaultBacked ? 0n : spentStroops - creditUsed;
    this.notifyPersist();
    return {
      order,
      spent_dollars: stroopsToDollarsStr(spentStroops),
      credit_used_dollars: stroopsToDollarsStr(creditUsed),
      cash_used_dollars: stroopsToDollarsStr(cashUsed),
      contracts: order.fill_count,
      avg_price: order.average_fill_price ?? askStr,
    };
  }

  cancelOrder(userId: string, orderId: string): OrderRecord {
    const order = this.orders.get(orderId);
    if (!order || order.userId !== userId) {
      throw new ApiError(404, "ORDER_NOT_FOUND", "Order not found.");
    }
    if (this.pendingFillOrders.has(orderId)) {
      throw new ApiError(
        409,
        "SETTLEMENT_PENDING",
        "This order is in a chain settlement attempt. Try canceling it again shortly.",
      );
    }
    if (order.status !== "resting") {
      return this.toOrderRecord(order);
    }
    order.status = "canceled";
    order.updatedTsMs = Date.now();
    this.releaseOrderHolds(order);

    const rec = this.toOrderRecord(order);
    this.wsHub.sendUserEvent(userId, "user_orders", "user_order", rec);
    const window = this.windows.get(order.marketTicker);
    if (window) {
      this.refreshWindowBBO(window.ticker);
      this.broadcastBookSnapshot(window);
    }
    this.discardTerminalMarketMakerOrder(order);
    this.notifyPersist();
    return rec;
  }

  private discardTerminalMarketMakerOrder(order: InternalOrder): void {
    if (!ONCHAIN_MARKET_MAKER_USER_IDS.has(order.userId) || order.status === "resting") {
      return;
    }
    this.orders.delete(order.orderId);
    const clientOrderKey = `${order.userId}:${order.clientOrderId}`;
    if (this.ordersByClientId.get(clientOrderKey) === order.orderId) {
      this.ordersByClientId.delete(clientOrderKey);
    }
  }

  cancelAllOrders(
    userId: string,
    filter?: { market_ticker?: string; series_ticker?: string; apiOnly?: boolean },
  ): OrderRecord[] {
    const canceled: OrderRecord[] = [];
    for (const order of this.orders.values()) {
      if (order.userId !== userId || order.status !== "resting") continue;
      if (this.pendingFillOrders.has(order.orderId)) continue;
      if (filter?.apiOnly && !order.isApiOrder) continue;
      if (filter?.market_ticker && order.marketTicker !== filter.market_ticker) continue;
      if (filter?.series_ticker) {
        const w = this.windows.get(order.marketTicker);
        if (!w || w.series_ticker !== filter.series_ticker) continue;
      }
      canceled.push(this.cancelOrder(userId, order.orderId));
    }
    return canceled;
  }

  getQuoteForBoost(
    marketTicker: string,
    outcome: Outcome,
    stakeDollars: number,
  ): {
    stake: string;
    multiplier: string;
    max_payout: string;
    rate_per_step: string;
    step_dollars: string;
    strike_price: string;
    contract_ask: string;
  } {
    const window = this.windows.get(marketTicker);
    if (!window) throw new ApiError(404, "MARKET_NOT_FOUND", "Market not found");
    const series = this.requireActiveSeries(window);
    if (!series.boost_enabled) {
      throw new ApiError(403, "BOOST_UNAVAILABLE", "Boost is not offered on this market");
    }
    const secondsLeft = Math.floor((window.close_ts_ms - Date.now()) / 1000);
    if (secondsLeft <= 60) {
      throw new ApiError(400, "MARKET_NOT_OPEN", "Closed for the last 1 minute");
    }
    const askStr = outcome === "up" ? window.up_ask : window.down_ask;
    if (!askStr) {
      throw new ApiError(400, "ORDER_REJECTED", "No liquidity for this side right now");
    }
    const spot = Number(window.current_price ?? window.price_to_beat ?? 100);
    const quote = computeBoostQuote({
      totalStakeStroops: dollarsToStroops(stakeDollars),
      contractAskCents: priceStrToCents(askStr),
      stepDollars: series.boost_step_dollars,
      spotPrice: spot,
      secondsLeft,
    });
    return {
      stake: stakeDollars.toFixed(2),
      multiplier: quote.multiplier.toFixed(2),
      max_payout: stroopsToDollarsStr(quote.maxPayoutStroops),
      rate_per_step: quote.ratePerStepDollars.toFixed(2),
      step_dollars: series.boost_step_dollars.toString(),
      strike_price: spot.toFixed(series.price_decimals),
      contract_ask: askStr,
    };
  }

  placeBoostOrder(
    userId: string,
    input: {
      market_ticker: string;
      outcome: Outcome;
      stake: string;
      expected_price?: string;
      expected_max_payout?: string;
      client_order_id: string;
    },
  ): BoostOrderRecord {
    const user = this.requireUser(userId);
    const idempKey = `${userId}:${input.client_order_id}`;
    const existingId = this.boostsByClientId.get(idempKey);
    if (existingId) {
      return this.toBoostRecord(this.boosts.get(existingId)!);
    }

    const window = this.windows.get(input.market_ticker);
    if (!window || window.status !== "open") {
      throw new ApiError(400, "MARKET_NOT_OPEN", "This window isn't trading right now.");
    }
    const series = this.requireActiveSeries(window);
    const secondsLeft = Math.floor((window.close_ts_ms - Date.now()) / 1000);
    if (secondsLeft <= 60) {
      throw new ApiError(400, "MARKET_NOT_OPEN", "Boost is closed in the last minute.");
    }

    if (this.isLivePasskeyAccount(user)) {
      throw new ApiError(
        403,
        "BOOST_UNAVAILABLE",
        "Boost is not yet backed by D5Vault USDC. Use an eligible standard crypto order instead.",
      );
    }

    if (!series.boost_enabled) {
      throw new ApiError(403, "BOOST_UNAVAILABLE", "Boost unavailable on this market.");
    }

    const totalStakeStroops = dollarsToStroops(input.stake);
    if (this.getAvailableBuyingPowerStroops(user) < totalStakeStroops) {
      throw new ApiError(400, "INSUFFICIENT_BALANCE", "Not enough cash for this Boost stake.");
    }

    const askStr = input.outcome === "up" ? window.up_ask : window.down_ask;
    if (!askStr) {
      throw new ApiError(400, "ORDER_REJECTED", "No sellers available on this side.");
    }

    const spot = Number(window.current_price ?? window.price_to_beat ?? 100);
    const quote = computeBoostQuote({
      totalStakeStroops,
      contractAskCents: priceStrToCents(askStr),
      stepDollars: series.boost_step_dollars,
      spotPrice: spot,
      secondsLeft,
      takerRate: this.getUserTakerRate(user),
    });

    if (input.expected_max_payout) {
      const expected = dollarsToStroops(input.expected_max_payout);
      if (quote.maxPayoutStroops * 10n < expected * 9n) {
        throw new ApiError(
          400,
          "ORDER_REJECTED",
          "The price moved — check the new payout and try again.",
        );
      }
    }

    user.cashStroops -= totalStakeStroops;
    user.volumeDollars += Number(input.stake);

    const boost: InternalBoost = {
      boostId: `bst_${crypto.randomUUID()}`,
      clientOrderId: input.client_order_id,
      userId,
      marketTicker: input.market_ticker,
      outcome: input.outcome,
      stakeStroops: totalStakeStroops,
      betCostStroops: quote.betCostStroops,
      maxPayoutStroops: quote.maxPayoutStroops,
      multiplier: quote.multiplier,
      strikePrice: spot,
      priceToBeat: Number(window.price_to_beat ?? spot),
      stepDollars: series.boost_step_dollars,
      ratePerStepDollars: quote.ratePerStepDollars,
      status: "open",
      payoutStroops: null,
      createdTsMs: Date.now(),
      closeTsMs: window.close_ts_ms,
    };

    this.boosts.set(boost.boostId, boost);
    this.boostsByClientId.set(idempKey, boost.boostId);
    const rec = this.toBoostRecord(boost);
    this.wsHub.broadcastFeedEvent("boost_trade", rec);
    this.notifyPersist();
    return rec;
  }

  cashOutBoost(userId: string, boostId: string): BoostOrderRecord {
    const user = this.requireUser(userId);
    if (this.isLivePasskeyAccount(user)) {
      throw new ApiError(403, "BOOST_UNAVAILABLE", "Boost cash-outs are not available for D5Vault accounts.");
    }
    const boost = this.boosts.get(boostId);
    if (!boost || boost.userId !== userId) {
      throw new ApiError(404, "BOOST_NOT_FOUND", "Boost order not found.");
    }
    if (boost.status !== "open") {
      throw new ApiError(400, "BOOST_CLOSED", "Boost order already closed.");
    }
    const window = this.windows.get(boost.marketTicker);
    if (!window || window.status !== "open" || window.close_ts_ms - Date.now() <= 60_000) {
      throw new ApiError(400, "MARKET_NOT_OPEN", "Cash out closed in the last minute.");
    }

    const proceeds = this.computeBoostLiveValueStroops(boost, window, true);
    boost.status = "cashed_out";
    boost.payoutStroops = proceeds;

    user.cashStroops += proceeds;
    this.applyBoostOutcome(user, boost.stakeStroops, proceeds);
    this.notifyPersist();
    return this.toBoostRecord(boost);
  }

  /**
   * Settles a closed window: cancels resting orders, pays $1.00 per winning contract,
   * settles Boost orders, and updates trader ELO ratings.
   */
  settleWindow(
    ticker: string,
    finalPriceStr: string,
    settlementSource: MarketWindow["settlement_source"] = "local-twap-fallback",
    authoritativeWinner?: Outcome,
  ): MarketWindow {
    const window = this.windows.get(ticker);
    if (!window) throw new ApiError(404, "MARKET_NOT_FOUND", "Window not found");
    if (window.status === "settled") return window;

    const target = Number(window.price_to_beat ?? finalPriceStr);
    const finalNum = Number(finalPriceStr);
    const winner: Outcome = authoritativeWinner ?? (finalNum >= target ? "up" : "down");
    const unchanged = finalPriceStr === window.price_to_beat;

    window.final_price = finalPriceStr;
    window.winner = winner;
    window.unchanged = unchanged;
    window.status = "settled";
    window.settlement_source = settlementSource;

    // 1. Cancel any resting orders on this window
    for (const order of this.orders.values()) {
      if (order.marketTicker === ticker && order.status === "resting") {
        order.status = "canceled";
        order.updatedTsMs = Date.now();
        this.releaseOrderHolds(order);
        this.wsHub.sendUserEvent(order.userId, "user_orders", "user_order", this.toOrderRecord(order));
        this.discardTerminalMarketMakerOrder(order);
      }
    }
    this.recomputeUserCashHolds();

    // 2. Settle binary positions ($1.00 per winning contract)
    for (const pos of this.positions.values()) {
      if (pos.marketTicker !== ticker || pos.claimed) continue;
      pos.claimed = true;
      const winningCenti = winner === "up" ? pos.upCenti : pos.downCenti;
      const payoutStroops = BigInt(winningCenti) * 100_000n;
      const totalCost = pos.upCostStroops + pos.downCostStroops;
      const pnl = payoutStroops - totalCost;
      pos.settledPayoutStroops = payoutStroops;
      pos.realizedPnlStroops += pnl;

      const user = this.users.get(pos.userId);
      if (user) {
        if (!pos.onchainBacked && !this.isLivePasskeyAccount(user)) {
          user.cashStroops += payoutStroops;
        }
        user.realizedPnlStroops += pnl;

        if (totalCost > 0n) {
          const won = pnl >= 0n;
          if (won) user.wins += 1;
          else user.losses += 1;
          user.settledCount += 1;

          const totalCenti = pos.upCenti + pos.downCenti;
          const avgEntryCents =
            totalCenti > 0
              ? Math.round(Number(totalCost / (BigInt(totalCenti) * STROOPS_PER_CENT_PER_CENTI)))
              : 50;
          const delta = calculateEloDelta({
            entryPriceCents: avgEntryCents,
            won,
            costDollars: Number(totalCost) / 10_000_000,
            settledCount: user.settledCount,
          });
          user.elo = Math.max(0, user.elo + delta);
        }

        this.wsHub.sendUserEvent(
          user.userId,
          "market_positions",
          "market_position",
          this.toPositionRecord(pos),
        );
      }
    }

    // 3. Settle Boost orders on this window
    for (const boost of this.boosts.values()) {
      if (boost.marketTicker !== ticker || boost.status !== "open") continue;
      const wonSide = boost.outcome === winner;
      const contractPay = wonSide ? boost.stakeStroops : 0n;
      const distance =
        boost.outcome === "up"
          ? Math.max(0, finalNum - boost.strikePrice)
          : Math.max(0, boost.strikePrice - finalNum);
      const steps = Math.floor(distance / boost.stepDollars);
      const optionPay = dollarsToStroops(steps * boost.ratePerStepDollars);
      const totalPay =
        contractPay + optionPay > boost.maxPayoutStroops
          ? boost.maxPayoutStroops
          : contractPay + optionPay;

      boost.status = "settled";
      boost.payoutStroops = totalPay;
      const user = this.users.get(boost.userId);
      if (user) {
        if (!this.isLivePasskeyAccount(user)) user.cashStroops += totalPay;
        this.applyBoostOutcome(user, boost.stakeStroops, totalPay);
      }
    }

    this.wsHub.broadcastMarketEvent("window_lifecycle", "window_lifecycle", ticker, window.series_ticker, {
      event: "settled",
      market_ticker: ticker,
      series_ticker: window.series_ticker,
      result: winner,
      settlement_price: finalPriceStr,
      settlement_source: settlementSource,
      unchanged,
    });

    this.notifyPersist();
    return window;
  }

  postTake(
    userId: string,
    input: {
      market_ticker: string;
      outcome: Outcome;
      amount: string;
      entry_price: string;
      body: string;
      gif_url?: string | null;
    },
  ): SocialTakeRecord {
    const user = this.requireUser(userId);
    const window = this.windows.get(input.market_ticker);
    if (!window) throw new ApiError(404, "MARKET_NOT_FOUND", "Market not found");

    const entryCents = priceStrToCents(input.entry_price);
    const isHotTake = entryCents < 20;

    // Creator reward points (10 pts per take >= $1, +5 pts for GIF)
    if (Number(input.amount) >= 1) {
      user.rewardPoints += 10 + (input.gif_url ? 5 : 0);
    }

    const take: SocialTakeRecord = {
      take_id: `tk_${this.takeSeq++}`,
      user_id: user.userId,
      username: user.username,
      avatar_seed: user.avatarSeed,
      elo: user.elo,
      elo_tier: getEloTier(user.elo).label,
      market_ticker: input.market_ticker,
      series_ticker: window.series_ticker,
      outcome: input.outcome,
      amount: input.amount,
      entry_price: input.entry_price,
      is_hot_take: isHotTake,
      body: input.body,
      gif_url: input.gif_url ?? null,
      likes_count: 0,
      copies_count: 0,
      created_ts_ms: Date.now(),
      is_demo: false,
    };
    this.takes.unshift(take);
    if (this.takes.length > 200) this.takes.pop();
    this.wsHub.broadcastFeedEvent("take", take);
    this.notifyPersist();
    return take;
  }

  likeTake(userId: string, takeId: string): SocialTakeRecord {
    this.requireUser(userId);
    const take = this.takes.find((t) => t.take_id === takeId);
    if (!take) throw new ApiError(404, "NOT_FOUND", "Take not found");
    const key = `${takeId}:${userId}`;
    if (!this.takeLikes.has(key)) {
      this.takeLikes.add(key);
      take.likes_count += 1;
      const author = this.users.get(take.user_id);
      if (author) author.rewardPoints += 2;
      this.notifyPersist();
    }
    return take;
  }

  getTakeById(takeId: string): SocialTakeRecord | undefined {
    return this.takes.find((t) => t.take_id === takeId);
  }

  hasTradeId(tradeId: string): boolean {
    return this.trades.some((t) => t.trade_id === tradeId);
  }

  eloTierLabel(elo: number): string {
    return getEloTier(elo).label;
  }

  findWindowForSeries(seriesTicker: string): MarketWindow | undefined {
    const windows = this.getMarkets({ series_ticker: seriesTicker });
    return (
      windows.find((w) => w.status === "open") ??
      windows.find((w) => w.status === "pending") ??
      windows[0]
    );
  }

  insertSeededTake(take: SocialTakeRecord): void {
    if (this.getTakeById(take.take_id)) return;
    this.takes.unshift({ ...take, is_demo: true });
    if (this.takes.length > 200) this.takes.pop();
  }

  insertSeededTrade(trade: PublicTradeRecord): void {
    if (this.hasTradeId(trade.trade_id)) return;
    this.trades.unshift({ ...trade, is_demo: true });
    if (this.trades.length > MAX_RECENT_TRADES) this.trades.length = MAX_RECENT_TRADES;
  }

  async copyTake(
    userId: string,
    takeId: string,
    amountDollars = COPY_TRADE_AMOUNT_DOLLARS,
  ): Promise<{
    take: SocialTakeRecord;
    order: OrderRecord;
    spent_dollars: string;
    credit_used_dollars: string;
    cash_used_dollars: string;
    contracts: string;
    avg_price: string;
    credited_copy: boolean;
    reward_points_awarded: number;
  }> {
    this.requireUser(userId);
    const take = this.getTakeById(takeId);
    if (!take) throw new ApiError(404, "NOT_FOUND", "Take not found");

    const openWin =
      this.windows.get(take.market_ticker)?.status === "open"
        ? this.windows.get(take.market_ticker)
        : this.getMarkets({ status: "open", series_ticker: take.series_ticker })[0];
    if (!openWin) {
      throw new ApiError(400, "MARKET_NOT_OPEN", "No open window right now for that series.");
    }

    const fill = await this.quickMarketTrade(userId, {
      market_ticker: openWin.ticker,
      outcome: take.outcome,
      amount_dollars: amountDollars,
    });

    const copyKey = `${takeId}:${userId}`;
    let creditedCopy = false;
    let rewardPointsAwarded = 0;
    if (!this.takeCopies.has(copyKey) && take.user_id !== userId) {
      this.takeCopies.add(copyKey);
      take.copies_count += 1;
      creditedCopy = true;
      const author = this.users.get(take.user_id);
      if (author && !SYSTEM_BOT_USER_IDS.includes(author.userId as (typeof SYSTEM_BOT_USER_IDS)[number])) {
        author.rewardPoints += COPY_TRADE_REWARD_POINTS;
        rewardPointsAwarded = COPY_TRADE_REWARD_POINTS;
      }
      this.wsHub.broadcastFeedEvent("take", take);
      this.notifyPersist();
    }

    return {
      take,
      ...fill,
      credited_copy: creditedCopy,
      reward_points_awarded: rewardPointsAwarded,
    };
  }

  getOrderbook(ticker: string, mode?: OrderbookMode): OrderbookSnapshot {
    const upBids = new Map<number, number>();
    const downBids = new Map<number, number>();
    const marketWindow = this.windows.get(ticker);
    const separateBooks =
      config.enableOnchainFillMirror && marketWindow?.category === "crypto";
    const resolvedMode = separateBooks ? (mode ?? "live") : undefined;

    for (const o of this.orders.values()) {
      if (o.marketTicker !== ticker || o.status !== "resting" || o.remainingCenti <= 0) continue;
      if (separateBooks) {
        const user = this.users.get(o.userId);
        if (!user) continue;
        if (resolvedMode === "live") {
          if (!o.vaultBacked || !hasOnchainTradingSigner(user)) continue;
        } else if (o.vaultBacked || !this.isPaperCryptoAccount(user)) {
          continue;
        }
      }
      if (o.action === "buy") {
        const map = o.outcome === "up" ? upBids : downBids;
        map.set(o.priceCents, (map.get(o.priceCents) ?? 0) + o.remainingCenti);
      } else {
        // Sell Up @ p is economically equivalent to Bid Down @ (100 - p)
        const map = o.outcome === "up" ? downBids : upBids;
        const compPrice = 100 - o.priceCents;
        map.set(compPrice, (map.get(compPrice) ?? 0) + o.remainingCenti);
      }
    }

    const toSortedLevels = (map: Map<number, number>): OrderbookLevel[] =>
      Array.from(map.entries())
        .sort((a, b) => b[0] - a[0])
        .map(([c, centi]) => [centsToPriceStr(c), centiToContractsStr(centi)]);

    const up = toSortedLevels(upBids);
    const down = toSortedLevels(downBids);
    const checksum = crc32Simple(JSON.stringify({ up, down }));
    return {
      market_ticker: ticker,
      up,
      down,
      checksum,
      ...(resolvedMode ? { execution_mode: resolvedMode } : {}),
    };
  }

  getMarkets(filter?: { status?: string; series_ticker?: string; category?: string }): MarketWindow[] {
    const all = Array.from(this.windows.values()).filter((w) => {
      if (filter?.status && w.status !== filter.status) return false;
      if (filter?.series_ticker && w.series_ticker !== filter.series_ticker) return false;
      if (filter?.category && w.category !== filter.category) return false;
      return true;
    });
    return all.sort((a, b) => b.open_ts_ms - a.open_ts_ms);
  }

  getOrdersForUser(userId: string, filter?: { status?: string; market_ticker?: string; client_order_id?: string }): OrderRecord[] {
    const out: OrderRecord[] = [];
    for (const o of this.orders.values()) {
      if (o.userId !== userId) continue;
      if (filter?.status && o.status !== filter.status) continue;
      if (filter?.market_ticker && o.marketTicker !== filter.market_ticker) continue;
      if (filter?.client_order_id && o.clientOrderId !== filter.client_order_id) continue;
      out.push(this.toOrderRecord(o));
    }
    return out.sort((a, b) => b.created_ts_ms - a.created_ts_ms);
  }

  getOrderById(userId: string, orderId: string): OrderRecord {
    const o = this.orders.get(orderId);
    if (!o || o.userId !== userId) throw new ApiError(404, "ORDER_NOT_FOUND", "Order not found");
    return this.toOrderRecord(o);
  }

  getPositionsForUser(userId: string): PositionRecord[] {
    const user = this.requireUser(userId);
    const out: PositionRecord[] = [];
    for (const pos of this.positions.values()) {
      const requiresOnchainPositions =
        this.isLivePasskeyAccount(user) || hasOnchainTradingSigner(user);
      if (pos.userId === userId && (!requiresOnchainPositions || pos.onchainBacked)) {
        out.push(this.toPositionRecord(pos));
      }
    }
    return out;
  }

  getFillsForUser(userId: string, limit = 100): FillRecord[] {
    const userOrderIds = new Set<string>();
    for (const o of this.orders.values()) {
      if (o.userId === userId) userOrderIds.add(o.orderId);
    }
    return this.fills.filter((f) => userOrderIds.has(f.order_id)).slice(0, limit);
  }

  getTradesForMarket(ticker: string, limit = 50, mode?: OrderbookMode): PublicTradeRecord[] {
    const window = this.windows.get(ticker);
    const separateBooks = config.enableOnchainFillMirror && window?.category === "crypto";
    return this.trades
      .filter((trade) => {
        if (trade.market_ticker !== ticker) return false;
        if (!separateBooks) return true;
        return mode === "paper" ? trade.is_demo : !trade.is_demo;
      })
      .slice(0, limit);
  }

  getRecentFeed(limit = 60): { trades: PublicTradeRecord[]; takes: SocialTakeRecord[] } {
    return {
      trades: this.trades.slice(0, limit),
      takes: this.takes.slice(0, limit),
    };
  }

  getBoostsForUser(userId: string): BoostOrderRecord[] {
    const user = this.requireUser(userId);
    if (this.isLivePasskeyAccount(user)) return [];
    const out: BoostOrderRecord[] = [];
    for (const b of this.boosts.values()) {
      if (b.userId === userId) out.push(this.toBoostRecord(b));
    }
    return out.sort((a, b) => b.created_ts_ms - a.created_ts_ms);
  }

  getBoostById(userId: string, boostId: string): BoostOrderRecord {
    const user = this.requireUser(userId);
    if (this.isLivePasskeyAccount(user)) {
      throw new ApiError(404, "BOOST_NOT_FOUND", "Boost not found");
    }
    const b = this.boosts.get(boostId);
    if (!b || b.userId !== userId) throw new ApiError(404, "BOOST_NOT_FOUND", "Boost not found");
    return this.toBoostRecord(b);
  }

  getPublicBoostTrades(limit = 50): BoostOrderRecord[] {
    return Array.from(this.boosts.values())
      .sort((a, b) => b.createdTsMs - a.createdTsMs)
      .slice(0, limit)
      .map((b) => this.toBoostRecord(b));
  }

  getLeaderboard(mode: "elo" | "pnl" | "tournament"): LeaderboardRow[] {
    if (mode === "tournament") {
      return this.getSlidingTournament().standings;
    }

    const rows = Array.from(this.users.values())
      .filter((u) => !SYSTEM_BOT_USER_IDS.includes(u.userId as (typeof SYSTEM_BOT_USER_IDS)[number]))
      .filter((u) => u.volumeDollars > 0 || u.wins + u.losses > 0)
      .map((u) => {
        const pnlDollars = Number(u.realizedPnlStroops) / 10_000_000;
        const roiPct = u.volumeDollars > 0 ? (pnlDollars / u.volumeDollars) * 100 : 0;
        return {
          rank: 0,
          user_id: u.userId,
          username: u.username,
          avatar_seed: u.avatarSeed,
          elo: u.elo,
          elo_tier: getEloTier(u.elo).label,
          wins: u.wins,
          losses: u.losses,
          pnl: stroopsToDollarsStr(u.realizedPnlStroops),
          volume: u.volumeDollars.toFixed(2),
          roi_pct: roiPct.toFixed(1),
          _sortScore: mode === "elo" ? u.elo : pnlDollars,
        };
      })
      .sort((a, b) => b._sortScore - a._sortScore);

    return rows.slice(0, 50).map((r, idx) => {
      const { _sortScore: _omit, ...rest } = r;
      return { ...rest, rank: idx + 1 };
    });
  }

  getSlidingTournament(nowMs = Date.now()): TournamentSnapshot {
    const starts = nowMs - SLIDING_TOURNAMENT_WINDOW_MS;
    const stats = new Map<
      string,
      { pnlStroops: bigint; volumeDollars: number; wins: number; losses: number }
    >();

    const bump = (userId: string) => {
      const current = stats.get(userId) ?? {
        pnlStroops: 0n,
        volumeDollars: 0,
        wins: 0,
        losses: 0,
      };
      stats.set(userId, current);
      return current;
    };

    for (const pos of this.positions.values()) {
      const window = this.windows.get(pos.marketTicker);
      if (!window || window.status !== "settled") continue;
      if (window.close_ts_ms < starts || window.close_ts_ms > nowMs) continue;
      if (SYSTEM_BOT_USER_IDS.includes(pos.userId as (typeof SYSTEM_BOT_USER_IDS)[number])) continue;
      const cost = pos.upCostStroops + pos.downCostStroops;
      if (cost <= 0n && pos.realizedPnlStroops === 0n) continue;
      const row = bump(pos.userId);
      row.pnlStroops += pos.realizedPnlStroops;
      row.volumeDollars += Number(cost) / 10_000_000;
      if (cost > 0n) {
        if (pos.realizedPnlStroops >= 0n) row.wins += 1;
        else row.losses += 1;
      }
    }

    for (const boost of this.boosts.values()) {
      if (boost.status !== "settled" && boost.status !== "cashed_out") continue;
      if (boost.closeTsMs < starts || boost.closeTsMs > nowMs) continue;
      if (SYSTEM_BOT_USER_IDS.includes(boost.userId as (typeof SYSTEM_BOT_USER_IDS)[number])) continue;
      const payout = boost.payoutStroops ?? 0n;
      const pnl = payout - boost.stakeStroops;
      const row = bump(boost.userId);
      row.pnlStroops += pnl;
      row.volumeDollars += Number(boost.stakeStroops) / 10_000_000;
      if (pnl >= 0n) row.wins += 1;
      else row.losses += 1;
    }

    const standings = Array.from(stats.entries())
      .map(([userId, row]) => {
        const user = this.users.get(userId);
        if (!user) return null;
        const pnlDollars = Number(row.pnlStroops) / 10_000_000;
        const roiPct = row.volumeDollars > 0 ? (pnlDollars / row.volumeDollars) * 100 : 0;
        return {
          rank: 0,
          user_id: user.userId,
          username: user.username,
          avatar_seed: user.avatarSeed,
          elo: user.elo,
          elo_tier: getEloTier(user.elo).label,
          wins: row.wins,
          losses: row.losses,
          pnl: stroopsToDollarsStr(row.pnlStroops),
          volume: row.volumeDollars.toFixed(2),
          roi_pct: roiPct.toFixed(1),
          _sortScore:
            row.volumeDollars >= SLIDING_TOURNAMENT_MIN_VOLUME_DOLLARS ? roiPct : Number.NEGATIVE_INFINITY,
        };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null)
      .filter((row) => Number.isFinite(row._sortScore))
      .sort((a, b) => b._sortScore - a._sortScore)
      .slice(0, 50)
      .map((row, idx) => {
        const { _sortScore: _omit, ...rest } = row;
        return { ...rest, rank: idx + 1 };
      });

    return {
      title: "7-day sliding ROI",
      kind: "sliding",
      demo_cash: true,
      prize_pool_usdc: null,
      prizes: [],
      min_volume_dollars: SLIDING_TOURNAMENT_MIN_VOLUME_DOLLARS,
      window_ms: SLIDING_TOURNAMENT_WINDOW_MS,
      starts_ts_ms: starts,
      ends_ts_ms: nowMs,
      standings,
    };
  }

  requireUser(userId: string): UserAccount {
    const u = this.users.get(userId);
    if (!u) throw new ApiError(401, "UNAUTHORIZED", "User account not found");
    return u;
  }

  recordWindowOnchain(
    ticker: string,
    patch: {
      onchain_open_tx?: string | null;
      onchain_settle_tx?: string | null;
      onchain_open_status?: MarketWindow["onchain_open_status"];
      onchain_settle_status?: MarketWindow["onchain_settle_status"];
      price_to_beat?: string;
      strike_source?: MarketWindow["strike_source"];
      status?: MarketWindow["status"];
    },
  ): MarketWindow | undefined {
    const window = this.windows.get(ticker);
    if (!window) return undefined;
    const priceToBeatChanged =
      patch.price_to_beat !== undefined && patch.price_to_beat !== window.price_to_beat;
    const strikeSourceChanged =
      patch.strike_source !== undefined && patch.strike_source !== window.strike_source;
    let changed = false;
    if (patch.onchain_open_tx !== undefined && patch.onchain_open_tx !== window.onchain_open_tx) {
      window.onchain_open_tx = patch.onchain_open_tx;
      changed = true;
    }
    if (
      patch.onchain_settle_tx !== undefined &&
      patch.onchain_settle_tx !== window.onchain_settle_tx
    ) {
      window.onchain_settle_tx = patch.onchain_settle_tx;
      changed = true;
    }
    if (patch.onchain_open_status && patch.onchain_open_status !== window.onchain_open_status) {
      window.onchain_open_status = patch.onchain_open_status;
      changed = true;
    }
    if (
      patch.onchain_settle_status &&
      patch.onchain_settle_status !== window.onchain_settle_status
    ) {
      window.onchain_settle_status = patch.onchain_settle_status;
      changed = true;
    }
    if (patch.strike_source !== undefined && patch.strike_source !== window.strike_source) {
      window.strike_source = patch.strike_source;
      changed = true;
    }
    if (patch.status && patch.status !== window.status) {
      window.status = patch.status;
      changed = true;
      this.wsHub.broadcastMarketEvent(
        "window_lifecycle",
        "window_lifecycle",
        ticker,
        window.series_ticker,
        {
          event: patch.status,
          market_ticker: ticker,
          series_ticker: window.series_ticker,
        },
      );
      if (patch.status !== "open") {
        this.cancelRestingOrdersOnWindow(ticker);
      }
    }
    if (priceToBeatChanged && patch.price_to_beat !== undefined) {
      window.price_to_beat = patch.price_to_beat;
      changed = true;
    }
    if (priceToBeatChanged || strikeSourceChanged) {
      this.wsHub.broadcastMarketEvent(
        "window_lifecycle",
        "window_lifecycle",
        ticker,
        window.series_ticker,
        {
          event: "onchain_open_confirmed",
          market_ticker: ticker,
          series_ticker: window.series_ticker,
          ...(priceToBeatChanged
            ? { price_to_beat: patch.price_to_beat }
            : {}),
          ...(strikeSourceChanged
            ? { strike_source: patch.strike_source }
            : {}),
        },
      );
    }
    if (changed) this.notifyPersist();
    return window;
  }

  setPersistHook(hook: (() => void) | null): void {
    this.persistHook = hook;
  }

  setFillHook(hook: FillHook | null): void {
    this.fillHook = hook;
  }

  setVaultAccountingHooks(hooks: {
    reserved?: ((userId: string) => bigint) | null;
    ledger?: ((userId: string) => bigint) | null;
  }): void {
    this.vaultReserveHook = hooks.reserved ?? null;
    this.vaultLedgerHook = hooks.ledger ?? null;
  }

  bindSmartAccount(userId: string, contractId: string, credentialId?: string | null): UserAccount {
    const user = this.requireUser(userId);
    if (!/^C[A-Z0-9]{55}$/.test(contractId)) {
      throw new ApiError(400, "INVALID_SMART_ACCOUNT", "Smart account address must be a C... contract id");
    }
    if (user.stellarAddress === contractId && user.accountKind === "smart-account") {
      if (credentialId && user.credentialId !== credentialId) {
        user.credentialId = credentialId;
        this.notifyPersist();
      }
      return user;
    }
    const taken = this.usersByAddress.get(contractId);
    if (taken && taken !== userId) {
      throw new ApiError(409, "SMART_ACCOUNT_TAKEN", "That smart account is already bound to another user");
    }
    for (const order of this.orders.values()) {
      if (order.userId === userId && order.status === "resting") {
        this.cancelOrder(userId, order.orderId);
      }
    }
    this.usersByAddress.delete(user.stellarAddress);
    user.stellarAddress = contractId;
    user.accountKind = "smart-account";
    user.cashStroops = 0n;
    user.heldStroops = 0n;
    user.tradeCreditStroops = 0n;
    if (credentialId) user.credentialId = credentialId;
    this.usersByAddress.set(contractId, userId);
    this.notifyPersist();
    return user;
  }

  updateVaultState(
    userId: string,
    patch: { vaultAvailableStroops?: bigint; lastVaultTx?: string | null },
  ): UserAccount {
    const user = this.requireUser(userId);
    if (patch.vaultAvailableStroops !== undefined) user.vaultAvailableStroops = patch.vaultAvailableStroops;
    if (patch.lastVaultTx !== undefined) user.lastVaultTx = patch.lastVaultTx;
    this.notifyPersist();
    return user;
  }

  setSessionKey(userId: string, publicKey: string, secretEnc: string): UserAccount {
    const user = this.requireUser(userId);
    user.sessionKeyPublic = publicKey;
    user.sessionKeySecretEnc = secretEnc;
    this.notifyPersist();
    return user;
  }

  recordPositionPayoutTx(userId: string, marketTicker: string, txHash: string): void {
    const pos = this.positions.get(`${userId}:${marketTicker}`);
    if (!pos) return;
    pos.onchainPayoutTx = txHash;
    pos.claimed = true;
    this.notifyPersist();
  }

  getUsersWithPositions(marketTicker: string): UserAccount[] {
    const out: UserAccount[] = [];
    for (const pos of this.positions.values()) {
      if (pos.marketTicker !== marketTicker) continue;
      if (pos.upCenti <= 0 && pos.downCenti <= 0) continue;
      const user = this.users.get(pos.userId);
      if (user) out.push(user);
    }
    return out;
  }

  getUsersWithUnpaidOnchainPositions(marketTicker: string): UserAccount[] {
    const out: UserAccount[] = [];
    for (const pos of this.positions.values()) {
      if (pos.marketTicker !== marketTicker || pos.onchainPayoutTx || !pos.onchainBacked) continue;
      if (pos.upCenti <= 0 && pos.downCenti <= 0) continue;
      const user = this.users.get(pos.userId);
      if (user) out.push(user);
    }
    return out;
  }

  rebindUserAddress(userId: string, stellarAddress: string): UserAccount {
    const user = this.requireUser(userId);
    const taken = this.usersByAddress.get(stellarAddress);
    if (taken && taken !== userId) {
      throw new ApiError(409, "ADDRESS_TAKEN", "That Stellar address is already bound to another user");
    }
    this.usersByAddress.delete(user.stellarAddress);
    user.stellarAddress = stellarAddress;
    this.usersByAddress.set(stellarAddress, userId);
    this.notifyPersist();
    return user;
  }

  markDirty(): void {
    this.notifyPersist();
  }

  /**
   * Forgets settled markets that closed before `cutoffMs` and that no one
   * traded, holds, boosted or posted about. Returns their tickers.
   */
  pruneIdleWindows(cutoffMs: number, alsoKeep: ReadonlySet<string>): string[] {
    const systemUsers = new Set<string>(SYSTEM_BOT_USER_IDS);
    const used = new Set(alsoKeep);
    for (const order of this.orders.values()) {
      if (!systemUsers.has(order.userId) || order.fillCenti > 0) used.add(order.marketTicker);
    }
    for (const fill of this.fills) used.add(fill.market_ticker);
    for (const position of this.positions.values()) used.add(position.marketTicker);
    for (const boost of this.boosts.values()) used.add(boost.marketTicker);
    for (const take of this.takes) used.add(take.market_ticker);

    const expired = new Set<string>();
    for (const win of this.windows.values()) {
      if (win.status === "settled" && win.close_ts_ms < cutoffMs && !used.has(win.ticker)) {
        expired.add(win.ticker);
      }
    }
    for (const ticker of expired) this.windows.delete(ticker);
    for (const order of this.orders.values()) {
      if (!expired.has(order.marketTicker)) continue;
      this.orders.delete(order.orderId);
      this.ordersByClientId.delete(`${order.userId}:${order.clientOrderId}`);
    }
    const trades = this.trades.filter((trade) => !expired.has(trade.market_ticker));
    this.trades.length = 0;
    this.trades.push(...trades);
    return [...expired];
  }

  dumpSnapshot(): EngineSnapshot {
    return {
      users: Array.from(this.users.values()).map((u) => ({ ...u })),
      apiKeys: Array.from(this.apiKeysByHash.values()).map((k) => ({ ...k })),
      windows: Array.from(this.windows.values()).map((w) => ({ ...w })),
      orders: Array.from(this.orders.values()).map((o) => ({ ...o })),
      fills: this.fills.map((f) => ({ ...f })),
      trades: this.trades.map((t) => ({ ...t })),
      positions: Array.from(this.positions.values()).map((p) => ({ ...p })),
      boosts: Array.from(this.boosts.values()).map((b) => ({ ...b })),
      takes: this.takes.map((t) => ({ ...t })),
      takeLikes: Array.from(this.takeLikes),
      takeCopies: Array.from(this.takeCopies),
    };
  }

  loadSnapshot(snapshot: EngineSnapshot): void {
    this.hydrating = true;
    try {
      // Session tokens are ephemeral and never belong to a persisted snapshot.
      this.sessionTokens.clear();
      for (const user of snapshot.users) {
        const hydrated: UserAccount = {
          ...user,
          accountKind: user.accountKind ?? (user.credentialId ? "passkey" : "guest"),
          sessionKeyPublic: user.sessionKeyPublic ?? null,
          sessionKeySecretEnc: user.sessionKeySecretEnc ?? null,
          lastVaultTx: user.lastVaultTx ?? null,
          vaultAvailableStroops: user.vaultAvailableStroops ?? 0n,
        };
        this.users.set(hydrated.userId, hydrated);
        this.usersByAddress.set(hydrated.stellarAddress, hydrated.userId);
        this.usersByUsername.set(hydrated.username.toLowerCase(), hydrated.userId);
      }
      for (const key of snapshot.apiKeys) {
        this.apiKeysByHash.set(key.keyHash, { ...key });
      }
      for (const win of snapshot.windows) {
        this.windows.set(win.ticker, { ...win });
      }
      for (const order of snapshot.orders) {
        this.orders.set(order.orderId, { ...order });
        this.ordersByClientId.set(`${order.userId}:${order.clientOrderId}`, order.orderId);
        this.orderSeq = Math.max(this.orderSeq, order.seq + 1);
      }
      this.fills.length = 0;
      this.fills.push(
        ...snapshot.fills.map((f) => ({
          ...f,
          onchain_tx: f.onchain_tx ?? null,
          onchain_status: f.onchain_status ?? "skipped",
          onchain_method: f.onchain_method ?? null,
        })),
      );
      this.trades.length = 0;
      this.trades.push(
        ...snapshot.trades.map((t) => ({
          ...t,
          is_demo: Boolean(t.is_demo) || t.trade_id.startsWith("tr_demo_"),
        })),
      );
      for (const fill of snapshot.fills) {
        const n = Number(fill.fill_id.replace(/^fl_/, ""));
        if (Number.isFinite(n)) this.fillSeq = Math.max(this.fillSeq, n + 1);
      }
      for (const trade of snapshot.trades) {
        const n = Number(trade.trade_id.replace(/^tr_/, ""));
        if (Number.isFinite(n)) this.tradeSeq = Math.max(this.tradeSeq, n + 1);
      }
      for (const pos of snapshot.positions) {
        this.positions.set(`${pos.userId}:${pos.marketTicker}`, {
          ...pos,
          onchainPayoutTx: pos.onchainPayoutTx ?? null,
        });
      }
      for (const boost of snapshot.boosts) {
        this.boosts.set(boost.boostId, { ...boost });
        this.boostsByClientId.set(`${boost.userId}:${boost.clientOrderId}`, boost.boostId);
      }
      this.takes.length = 0;
      this.takes.push(
        ...snapshot.takes.map((t) => ({
          ...t,
          elo_tier: t.elo_tier || getEloTier(t.elo).label,
          is_demo: Boolean(t.is_demo) || t.take_id.startsWith("tk_demo_"),
        })),
      );
      for (const take of snapshot.takes) {
        const n = Number(take.take_id.replace(/^tk_/, ""));
        if (Number.isFinite(n)) this.takeSeq = Math.max(this.takeSeq, n + 1);
      }
      this.takeLikes.clear();
      for (const like of snapshot.takeLikes) this.takeLikes.add(like);
      this.takeCopies.clear();
      for (const copy of snapshot.takeCopies ?? []) this.takeCopies.add(copy);

      for (const win of this.windows.values()) {
        if (win.status === "open") this.refreshWindowBBO(win.ticker);
      }
      this.releaseUntradableOrderHolds();
      this.recomputeUserCashHolds();
    } finally {
      this.hydrating = false;
    }
  }

  getLatestSettledFinal(seriesTicker: string): string | undefined {
    const settled = Array.from(this.windows.values())
      .filter((w) => w.series_ticker === seriesTicker && w.final_price)
      .sort((a, b) => b.close_ts_ms - a.close_ts_ms);
    return settled[0]?.final_price ?? undefined;
  }

  private notifyPersist(): void {
    if (this.hydrating) return;
    this.persistHook?.();
  }

  private applyBoostOutcome(user: UserAccount, stakeStroops: bigint, payoutStroops: bigint): void {
    const pnl = payoutStroops - stakeStroops;
    user.realizedPnlStroops += pnl;
    const won = pnl >= 0n;
    if (won) user.wins += 1;
    else user.losses += 1;
    user.settledCount += 1;
    const delta = calculateEloDelta({
      entryPriceCents: 50,
      won,
      costDollars: Number(stakeStroops) / 10_000_000,
      settledCount: user.settledCount,
    });
    user.elo = Math.max(0, user.elo + delta);
  }

  private findMatchingCandidates(taker: InternalOrder): InternalOrder[] {
    const matching: InternalOrder[] = [];
    const window = this.windows.get(taker.marketTicker);
    const separateBooks = config.enableOnchainFillMirror && window?.category === "crypto";
    for (const o of this.orders.values()) {
      if (o.marketTicker !== taker.marketTicker || o.status !== "resting" || o.remainingCenti <= 0) {
        continue;
      }
      if (separateBooks) {
        if (o.vaultBacked !== taker.vaultBacked) continue;
        const makerUser = this.users.get(o.userId);
        if (!makerUser || (!taker.vaultBacked && !this.isPaperCryptoAccount(makerUser))) continue;
      }
      if (this.ordersCross(taker, o)) {
        matching.push(o);
      }
    }
    // Price-time priority: best price for taker first, then earliest seq
    matching.sort((a, b) => {
      const pa = this.effectivePriceForTaker(taker, a);
      const pb = this.effectivePriceForTaker(taker, b);
      if (pa !== pb) return pa - pb;
      return a.seq - b.seq;
    });
    return matching;
  }

  private ordersCross(taker: InternalOrder, maker: InternalOrder): boolean {
    if (taker.outcome === maker.outcome && taker.action !== maker.action) {
      return taker.action === "buy"
        ? taker.priceCents >= maker.priceCents
        : taker.priceCents <= maker.priceCents;
    }
    if (taker.outcome !== maker.outcome && taker.action === "buy" && maker.action === "buy") {
      // Complementary minting: Up bid + Down bid >= $1.00
      return taker.priceCents + maker.priceCents >= 100;
    }
    if (taker.outcome !== maker.outcome && taker.action === "sell" && maker.action === "sell") {
      // Complementary burn: Up ask + Down ask <= $1.00
      return taker.priceCents + maker.priceCents <= 100;
    }
    return false;
  }

  private effectivePriceForTaker(taker: InternalOrder, maker: InternalOrder): number {
    if (taker.outcome === maker.outcome) {
      return taker.action === "buy" ? maker.priceCents : 100 - maker.priceCents;
    }
    return 100 - maker.priceCents;
  }

  private determineExecutionPriceCents(taker: InternalOrder, maker: InternalOrder): number {
    // Maker rests at maker.priceCents; taker receives price improvement
    if (taker.outcome === maker.outcome) {
      return maker.priceCents;
    }
    return 100 - maker.priceCents;
  }

  private async executeMatch(
    window: MarketWindow,
    taker: InternalOrder,
    maker: InternalOrder,
    fillCenti: number,
    takerPriceCents: number,
  ): Promise<boolean> {
    const takerUser = this.requireUser(taker.userId);
    const makerUser = this.requireUser(maker.userId);
    const takerVaultBacked = taker.vaultBacked;
    const makerVaultBacked = maker.vaultBacked;
    const takerRate = this.getUserTakerRate(takerUser);
    const takerFee = calculateTakerFeeStroops(fillCenti, takerPriceCents, takerRate);
    const rebatePct = this.getUserMakerRebatePct(makerUser, window.category);
    const makerRebate = calculateMakerRebateStroops(takerFee, rebatePct);

    const makerExecCents = maker.priceCents;
    const takerNotional = BigInt(fillCenti) * BigInt(takerPriceCents) * STROOPS_PER_CENT_PER_CENTI;
    const makerNotional = BigInt(fillCenti) * BigInt(makerExecCents) * STROOPS_PER_CENT_PER_CENTI;
    const takerFillId = `fl_${this.fillSeq}`;
    const makerFillId = `fl_${this.fillSeq + 1}`;
    const onchainReceipt =
      this.fillHook &&
      window.category === "crypto" &&
      taker.vaultBacked &&
      maker.vaultBacked
        ? await this.fillHook({
            window,
            taker,
            maker,
            fillCenti,
            takerPriceCents,
            takerFeeStroops: takerFee,
            makerRebateStroops: makerRebate,
            takerFillId,
            makerFillId,
          })
        : null;
    if (taker.vaultBacked && maker.vaultBacked && !onchainReceipt) {
      return false;
    }
    this.fillSeq += 2;

    // Settle cash & positions
    const takerPos = this.getOrCreatePosition(taker.userId, window.ticker, window.series_ticker);
    const makerPos = this.getOrCreatePosition(maker.userId, window.ticker, window.series_ticker);
    if (onchainReceipt) {
      takerPos.onchainBacked = true;
      makerPos.onchainBacked = true;
    }

    if (taker.action === "buy") {
      if (takerVaultBacked) {
        taker.heldVaultStroops = this.subtractFloorZero(taker.heldVaultStroops, takerNotional + takerFee);
      } else {
        takerUser.heldStroops -= takerNotional + takerFee;
        takerUser.cashStroops -= takerNotional + takerFee;
      }
      if (taker.outcome === "up") {
        takerPos.upCenti += fillCenti;
        takerPos.upCostStroops += takerNotional + takerFee;
      } else {
        takerPos.downCenti += fillCenti;
        takerPos.downCostStroops += takerNotional + takerFee;
      }
      takerUser.volumeDollars += Number(takerNotional) / 10_000_000;
      takerUser.takerVolume30dDollars += Number(takerNotional) / 10_000_000;
    } else {
      // Taker sold contracts
      if (taker.outcome === "up") {
        takerPos.upCenti -= fillCenti;
      } else {
        takerPos.downCenti -= fillCenti;
      }
      if (takerVaultBacked) {
        taker.heldVaultStroops = this.subtractFloorZero(taker.heldVaultStroops, takerFee);
      } else {
        takerUser.cashStroops += takerNotional - takerFee;
      }
      taker.heldContractsCenti -= fillCenti;
    }

    if (maker.action === "buy") {
      if (makerVaultBacked) {
        maker.heldVaultStroops = this.subtractFloorZero(maker.heldVaultStroops, makerNotional);
      } else {
        makerUser.heldStroops -= makerNotional;
        makerUser.cashStroops -= makerNotional;
        makerUser.cashStroops += makerRebate;
      }
      if (maker.outcome === "up") {
        makerPos.upCenti += fillCenti;
        makerPos.upCostStroops += makerNotional;
      } else {
        makerPos.downCenti += fillCenti;
        makerPos.downCostStroops += makerNotional;
      }
    } else {
      if (maker.outcome === "up") {
        makerPos.upCenti -= fillCenti;
      } else {
        makerPos.downCenti -= fillCenti;
      }
      if (!makerVaultBacked) makerUser.cashStroops += makerNotional + makerRebate;
      maker.heldContractsCenti -= fillCenti;
    }
    makerUser.makerContracts30d += fillCenti / 100;

    // Update orders
    taker.fillCenti += fillCenti;
    taker.remainingCenti -= fillCenti;
    taker.fillNotionalStroops += takerNotional;
    taker.feesPaidStroops += takerFee;

    maker.fillCenti += fillCenti;
    maker.remainingCenti -= fillCenti;
    maker.fillNotionalStroops += makerNotional;
    if (maker.remainingCenti === 0) {
      maker.status = "executed";
      this.releaseOrderHolds(maker);
    } else {
      this.recomputeRemainingHold(maker, this.getUserTakerRate(makerUser));
    }
    maker.updatedTsMs = Date.now();

    const tsMs = Date.now();
    const chainSeparatedPaperFill =
      config.enableOnchainFillMirror && window.category === "crypto" && !onchainReceipt;
    if (!chainSeparatedPaperFill) {
      const volPrev = Number(window.volume_contracts);
      window.volume_contracts = (volPrev + fillCenti / 100).toFixed(2);
    }

    const takerPostCenti = taker.outcome === "up" ? takerPos.upCenti : takerPos.downCenti;
    const makerPostCenti = maker.outcome === "up" ? makerPos.upCenti : makerPos.downCenti;

    const takerFill: FillRecord = {
      fill_id: takerFillId,
      order_id: taker.orderId,
      market_ticker: window.ticker,
      outcome: taker.outcome,
      action: taker.action,
      is_taker: true,
      price: centsToPriceStr(takerPriceCents),
      count: centiToContractsStr(fillCenti),
      fee: stroopsToDollarsStr(takerFee, 4),
      rebate: "0.0000",
      post_position: centiToContractsStr(takerPostCenti),
      ts_ms: tsMs,
      onchain_tx: onchainReceipt?.txHash ?? null,
      onchain_status: onchainReceipt ? "confirmed" : "skipped",
      onchain_method: onchainReceipt?.method ?? null,
    };

    const makerFill: FillRecord = {
      fill_id: makerFillId,
      order_id: maker.orderId,
      market_ticker: window.ticker,
      outcome: maker.outcome,
      action: maker.action,
      is_taker: false,
      price: centsToPriceStr(makerExecCents),
      count: centiToContractsStr(fillCenti),
      fee: "0.0000",
      rebate: stroopsToDollarsStr(makerRebate, 4),
      post_position: centiToContractsStr(makerPostCenti),
      ts_ms: tsMs,
      onchain_tx: onchainReceipt?.txHash ?? null,
      onchain_status: onchainReceipt ? "confirmed" : "skipped",
      onchain_method: onchainReceipt?.method ?? null,
    };

    this.fills.unshift(takerFill, makerFill);
    if (this.fills.length > MAX_RECENT_FILLS) this.fills.length = MAX_RECENT_FILLS;

    const pubTrade: PublicTradeRecord = {
      trade_id: `tr_${this.tradeSeq++}`,
      market_ticker: window.ticker,
      outcome: taker.outcome,
      price: centsToPriceStr(takerPriceCents),
      count: centiToContractsStr(fillCenti),
      taker_side: taker.outcome,
      ts_ms: tsMs,
      is_demo: chainSeparatedPaperFill,
    };
    this.trades.unshift(pubTrade);
    if (this.trades.length > MAX_RECENT_TRADES) this.trades.length = MAX_RECENT_TRADES;

    this.wsHub.sendUserEvent(taker.userId, "fill", "fill", takerFill);
    this.wsHub.sendUserEvent(maker.userId, "fill", "fill", makerFill);
    this.wsHub.sendUserEvent(maker.userId, "user_orders", "user_order", this.toOrderRecord(maker));
    this.wsHub.sendUserEvent(taker.userId, "market_positions", "market_position", this.toPositionRecord(takerPos));
    this.wsHub.sendUserEvent(maker.userId, "market_positions", "market_position", this.toPositionRecord(makerPos));
    this.wsHub.broadcastMarketEvent("trade", "trade", window.ticker, window.series_ticker, pubTrade);
    return true;
  }

  private releaseOrderHolds(order: InternalOrder): void {
    const user = this.users.get(order.userId);
    if (user && order.heldStroops > 0n) {
      user.heldStroops = user.heldStroops >= order.heldStroops ? user.heldStroops - order.heldStroops : 0n;
      order.heldStroops = 0n;
    }
    order.heldVaultStroops = 0n;
    order.heldContractsCenti = 0;
  }

  private recomputeRemainingHold(order: InternalOrder, takerRate: number): void {
    const user = this.users.get(order.userId);
    if (!user) return;
    if (order.action === "buy") {
      const targetHold =
        BigInt(order.remainingCenti) * BigInt(order.priceCents) * STROOPS_PER_CENT_PER_CENTI +
        (order.postOnly ? 0n : calculateTakerFeeStroops(order.remainingCenti, order.priceCents, takerRate));
      if (order.vaultBacked) {
        order.heldVaultStroops = targetHold;
      } else if (order.heldStroops > targetHold) {
        user.heldStroops -= order.heldStroops - targetHold;
        order.heldStroops = targetHold;
      }
    } else {
      if (order.vaultBacked) {
        order.heldVaultStroops = order.postOnly
          ? 0n
          : calculateTakerFeeStroops(order.remainingCenti, order.priceCents, takerRate);
      }
      order.heldContractsCenti = order.remainingCenti;
    }
  }

  private isVaultBackedCryptoOrder(user: UserAccount, window: MarketWindow): boolean {
    return (
      config.enableOnchainFillMirror &&
      window.category === "crypto" &&
      hasOnchainTradingSigner(user) &&
      (user.accountKind === "smart-account" || user.accountKind === "bot")
    );
  }

  private isPaperCryptoAccount(user: UserAccount): boolean {
    return user.accountKind === "guest" || (user.accountKind === "bot" && !hasOnchainTradingSigner(user));
  }

  private isLivePasskeyAccount(user: UserAccount): boolean {
    return user.accountKind === "passkey" || user.accountKind === "smart-account";
  }

  cancelUnsafeLiveAccountOrders(preserveVaultBacked: boolean): number {
    let canceled = 0;
    const touchedWindows = new Set<MarketWindow>();
    for (const order of this.orders.values()) {
      const window = this.windows.get(order.marketTicker);
      const user = this.users.get(order.userId);
      const isLivePasskeyAccount = Boolean(user && this.isLivePasskeyAccount(user));
      const shouldCancel = preserveVaultBacked
        ? isLivePasskeyAccount && !order.vaultBacked
        : isLivePasskeyAccount || order.vaultBacked;
      if (
        order.status !== "resting" ||
        !window ||
        !shouldCancel
      ) {
        continue;
      }
      order.status = "canceled";
      order.updatedTsMs = Date.now();
      this.releaseOrderHolds(order);
      this.wsHub.sendUserEvent(order.userId, "user_orders", "user_order", this.toOrderRecord(order));
      touchedWindows.add(window);
      canceled += 1;
    }
    for (const window of touchedWindows) {
      this.refreshWindowBBO(window.ticker);
      this.broadcastBookSnapshot(window);
    }
    if (canceled > 0) this.notifyPersist();
    return canceled;
  }

  private subtractFloorZero(value: bigint, amount: bigint): bigint {
    return value > amount ? value - amount : 0n;
  }

  private isOrderWindowTradable(order: InternalOrder, nowMs: number): boolean {
    return this.isWindowTradable(this.windows.get(order.marketTicker), nowMs);
  }

  private cancelRestingOrdersOnWindow(ticker: string, nowMs = Date.now()): void {
    for (const order of this.orders.values()) {
      if (order.marketTicker !== ticker || order.status !== "resting") continue;
      if (this.pendingFillOrders.has(order.orderId)) continue;
      order.status = "canceled";
      order.updatedTsMs = nowMs;
      this.releaseOrderHolds(order);
      this.wsHub.sendUserEvent(order.userId, "user_orders", "user_order", this.toOrderRecord(order));
      this.discardTerminalMarketMakerOrder(order);
    }
    this.recomputeUserCashHolds();
    const window = this.windows.get(ticker);
    if (window) {
      this.refreshWindowBBO(ticker);
      this.broadcastBookSnapshot(window);
    }
  }

  private recomputeUserCashHolds(): void {
    const heldByUser = new Map<string, bigint>();
    for (const order of this.orders.values()) {
      if (order.status !== "resting" || order.heldStroops <= 0n) continue;
      heldByUser.set(order.userId, (heldByUser.get(order.userId) ?? 0n) + order.heldStroops);
    }
    for (const user of this.users.values()) {
      user.heldStroops = heldByUser.get(user.userId) ?? 0n;
    }
  }

  private getRestingSellReserved(userId: string, ticker: string, outcome: Outcome): number {
    let total = 0;
    for (const o of this.orders.values()) {
      if (
        o.userId === userId &&
        o.marketTicker === ticker &&
        o.outcome === outcome &&
        o.action === "sell" &&
        o.status === "resting"
      ) {
        total += o.heldContractsCenti;
      }
    }
    return total;
  }

  private getOrCreatePosition(userId: string, ticker: string, seriesTicker: string): InternalPosition {
    const key = `${userId}:${ticker}`;
    let pos = this.positions.get(key);
    if (!pos) {
      pos = {
        userId,
        marketTicker: ticker,
        seriesTicker,
        upCenti: 0,
        downCenti: 0,
        upCostStroops: 0n,
        downCostStroops: 0n,
        realizedPnlStroops: 0n,
        settledPayoutStroops: null,
        claimed: false,
        onchainPayoutTx: null,
        onchainBacked: false,
      };
      this.positions.set(key, pos);
    }
    return pos;
  }

  refreshWindowBBO(ticker: string): void {
    const win = this.windows.get(ticker);
    if (!win) return;
    const book = this.getOrderbook(ticker);
    const bestUpBid = book.up[0];
    const bestDownBid = book.down[0];

    win.up_bid = bestUpBid ? bestUpBid[0] : null;
    win.up_bid_size = bestUpBid ? bestUpBid[1] : null;
    win.down_bid = bestDownBid ? bestDownBid[0] : null;
    win.down_bid_size = bestDownBid ? bestDownBid[1] : null;

    // Ask for Up is 100 - best Down bid; Ask for Down is 100 - best Up bid
    win.up_ask = bestDownBid ? centsToPriceStr(100 - priceStrToCents(bestDownBid[0])) : null;
    win.up_ask_size = bestDownBid ? bestDownBid[1] : null;
    win.down_ask = bestUpBid ? centsToPriceStr(100 - priceStrToCents(bestUpBid[0])) : null;
    win.down_ask_size = bestUpBid ? bestUpBid[1] : null;

    this.wsHub.broadcastMarketEvent("ticker", "ticker", win.ticker, win.series_ticker, {
      market_ticker: win.ticker,
      up_bid: win.up_bid,
      up_bid_size: win.up_bid_size,
      up_ask: win.up_ask,
      up_ask_size: win.up_ask_size,
    });
  }

  private broadcastBookSnapshot(win: MarketWindow): void {
    const snap = this.getOrderbook(win.ticker);
    this.wsHub.broadcastMarketEvent(
      "orderbook_delta",
      "orderbook_snapshot",
      win.ticker,
      win.series_ticker,
      snap,
    );
    if (config.enableOnchainFillMirror && win.category === "crypto") {
      this.wsHub.broadcastMarketEvent(
        "orderbook_delta",
        "orderbook_snapshot",
        win.ticker,
        win.series_ticker,
        this.getOrderbook(win.ticker, "paper"),
      );
    }
  }

  private computeBoostLiveValueStroops(
    boost: InternalBoost,
    window: MarketWindow,
    applySpreadDiscount: boolean,
  ): bigint {
    const spot = Number(window.current_price ?? boost.strikePrice);
    const probUp = Number(window.up_ask ?? window.up_bid ?? "0.50");
    const winProb = boost.outcome === "up" ? probUp : 1 - probUp;
    const distance =
      boost.outcome === "up"
        ? Math.max(0, spot - boost.strikePrice)
        : Math.max(0, boost.strikePrice - spot);
    const intrinsicDollars = Math.floor(distance / boost.stepDollars) * boost.ratePerStepDollars;
    const stakeDollars = Number(boost.stakeStroops) / 10_000_000;
    const liveDollars = Math.min(
      Number(boost.maxPayoutStroops) / 10_000_000,
      stakeDollars * winProb * 0.92 + intrinsicDollars,
    );
    const finalDollars = applySpreadDiscount ? liveDollars * 0.93 : liveDollars;
    return dollarsToStroops(Math.max(0.01, Number(finalDollars.toFixed(2))));
  }

  private toOrderRecord(o: InternalOrder): OrderRecord {
    const avgCents =
      o.fillCenti > 0
        ? Math.round(Number(o.fillNotionalStroops / (BigInt(o.fillCenti) * STROOPS_PER_CENT_PER_CENTI)))
        : null;
    return {
      order_id: o.orderId,
      client_order_id: o.clientOrderId,
      user_id: o.userId,
      market_ticker: o.marketTicker,
      outcome: o.outcome,
      action: o.action,
      price: centsToPriceStr(o.priceCents),
      time_in_force: o.timeInForce,
      post_only: o.postOnly,
      status: o.status,
      count: centiToContractsStr(o.countCenti),
      fill_count: centiToContractsStr(o.fillCenti),
      remaining_count: centiToContractsStr(o.remainingCenti),
      average_fill_price: avgCents !== null ? centsToPriceStr(avgCents) : null,
      fees_paid: stroopsToDollarsStr(o.feesPaidStroops, 4),
      created_ts_ms: o.createdTsMs,
      updated_ts_ms: o.updatedTsMs,
    };
  }

  private toPositionRecord(p: InternalPosition): PositionRecord {
    return {
      market_ticker: p.marketTicker,
      series_ticker: p.seriesTicker,
      up_contracts: centiToContractsStr(p.upCenti),
      down_contracts: centiToContractsStr(p.downCenti),
      up_avg_entry:
        p.upCenti > 0
          ? centsToPriceStr(Math.round(Number(p.upCostStroops / (BigInt(p.upCenti) * STROOPS_PER_CENT_PER_CENTI))))
          : null,
      down_avg_entry:
        p.downCenti > 0
          ? centsToPriceStr(Math.round(Number(p.downCostStroops / (BigInt(p.downCenti) * STROOPS_PER_CENT_PER_CENTI))))
          : null,
      settled_payout:
        p.settledPayoutStroops !== null ? stroopsToDollarsStr(p.settledPayoutStroops) : null,
      realized_pnl: stroopsToDollarsStr(p.realizedPnlStroops),
      claimed: p.claimed,
      onchain_payout_tx: p.onchainPayoutTx,
    };
  }

  private toBoostRecord(b: InternalBoost): BoostOrderRecord {
    const window = this.windows.get(b.marketTicker);
    const liveVal =
      b.status === "open" && window
        ? this.computeBoostLiveValueStroops(b, window, false)
        : (b.payoutStroops ?? 0n);
    const sellProceeds =
      b.status === "open" && window
        ? this.computeBoostLiveValueStroops(b, window, true)
        : 0n;
    return {
      boost_id: b.boostId,
      client_order_id: b.clientOrderId,
      user_id: b.userId,
      market_ticker: b.marketTicker,
      outcome: b.outcome,
      kind: "boost",
      mode: "live",
      status: b.status,
      stake: stroopsToDollarsStr(b.stakeStroops),
      bet_cost: stroopsToDollarsStr(b.betCostStroops),
      total_cost: stroopsToDollarsStr(b.stakeStroops),
      multiplier: b.multiplier.toFixed(2),
      max_payout: stroopsToDollarsStr(b.maxPayoutStroops),
      strike_price: b.strikePrice.toFixed(2),
      price_to_beat: b.priceToBeat.toFixed(2),
      step_dollars: b.stepDollars.toString(),
      rate_per_step: b.ratePerStepDollars.toFixed(2),
      value: stroopsToDollarsStr(liveVal),
      sell_proceeds: stroopsToDollarsStr(sellProceeds),
      payout: b.payoutStroops !== null ? stroopsToDollarsStr(b.payoutStroops) : null,
      created_ts_ms: b.createdTsMs,
      close_ts_ms: b.closeTsMs,
    };
  }
}
