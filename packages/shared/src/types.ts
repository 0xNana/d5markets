export type MarketCategory = "crypto" | "stocks" | "pre-ipo";
export type CadenceSeconds = 300 | 900 | 3600;
export type Outcome = "up" | "down";
export type OrderAction = "buy" | "sell";
export type TimeInForce = "good_till_canceled" | "immediate_or_cancel";
export type OrderStatus = "resting" | "executed" | "canceled";
export type WindowStatus = "pending" | "open" | "closed" | "settling" | "settled";
export type PriceSource = "reflector" | "spot-feed" | "synthetic";
export type SettlementSource = "oracle-guard" | "local-twap-fallback";
export type AccountKind = "guest" | "passkey" | "smart-account" | "bot";
export type OnchainMirrorStatus = "pending" | "confirmed" | "failed" | "skipped";

export interface SeriesConfig {
  series_ticker: string;
  symbol: string;
  name: string;
  category: MarketCategory;
  cadence_secs: CadenceSeconds;
  price_decimals: number;
  boost_enabled: boolean;
  boost_step_dollars: number;
  status: "active" | "paused";
}

export interface MarketWindow {
  ticker: string;
  series_ticker: string;
  symbol: string;
  category: MarketCategory;
  cadence_secs: CadenceSeconds;
  status: WindowStatus;
  open_ts_ms: number;
  close_ts_ms: number;
  price_to_beat: string | null;
  final_price: string | null;
  current_price: string | null;
  winner: Outcome | null;
  unchanged: boolean;
  up_bid: string | null;
  up_bid_size: string | null;
  up_ask: string | null;
  up_ask_size: string | null;
  down_bid: string | null;
  down_bid_size: string | null;
  down_ask: string | null;
  down_ask_size: string | null;
  volume_contracts: string;
  tick_size: "0.01";
  onchain_open_tx: string | null;
  onchain_settle_tx: string | null;
  onchain_open_status: "pending" | "confirmed" | "failed" | "skipped";
  onchain_settle_status: "pending" | "confirmed" | "failed" | "skipped";
  strike_source: SettlementSource | null;
  settlement_source: SettlementSource | null;
}

export type OrderbookLevel = [price: string, size: string];

export type OrderbookMode = "live" | "paper";

export interface OrderbookSnapshot {
  market_ticker: string;
  up: OrderbookLevel[];
  down: OrderbookLevel[];
  checksum: number;
  /** Present when live and demo liquidity use separate books. */
  execution_mode?: OrderbookMode;
}

export interface OrderRecord {
  order_id: string;
  client_order_id: string;
  user_id: string;
  market_ticker: string;
  outcome: Outcome;
  action: OrderAction;
  price: string;
  time_in_force: TimeInForce;
  post_only: boolean;
  status: OrderStatus;
  count: string;
  fill_count: string;
  remaining_count: string;
  average_fill_price: string | null;
  fees_paid: string;
  created_ts_ms: number;
  updated_ts_ms: number;
}

export interface FillRecord {
  fill_id: string;
  order_id: string;
  market_ticker: string;
  outcome: Outcome;
  action: OrderAction;
  is_taker: boolean;
  price: string;
  count: string;
  fee: string;
  rebate: string;
  post_position: string;
  ts_ms: number;
  onchain_tx: string | null;
  onchain_status: OnchainMirrorStatus;
  onchain_method: "mint_pair" | "transfer_position" | null;
}

export interface PublicTradeRecord {
  trade_id: string;
  market_ticker: string;
  outcome: Outcome;
  price: string;
  count: string;
  taker_side: Outcome;
  ts_ms: number;
  /** True when this print was seeded as labeled demo activity, not a live matching fill. */
  is_demo: boolean;
}

export interface PositionRecord {
  market_ticker: string;
  series_ticker: string;
  up_contracts: string;
  down_contracts: string;
  up_avg_entry: string | null;
  down_avg_entry: string | null;
  settled_payout: string | null;
  realized_pnl: string;
  claimed: boolean;
  onchain_payout_tx: string | null;
}

export interface CurveBucketRecord {
  index: number;
  low: number | null;
  high: number | null;
  mid: number;
  tail: "left" | "right" | null;
}

export interface CurveMarketSnapshot {
  market_ticker: string;
  series_ticker: string;
  symbol: string;
  status: WindowStatus;
  open_price: string;
  current_price: string | null;
  close_ts_ms: number;
  buckets: CurveBucketRecord[];
  consensus_weights: number[];
  liquidity_b: number;
  strike_source: SettlementSource | null;
  settlement_source: SettlementSource | null;
  oracle_guard: {
    settlement: "OracleGuard";
    primary: "Reflector";
    secondary: "Pyth deviation guard";
    explorer_url: string;
  };
}

export interface CurveQuoteRecord {
  market_ticker: string;
  series_ticker: string;
  stake: string;
  mean: string;
  sigma: string;
  confidence_band_pct: string;
  breakeven_low: string;
  breakeven_high: string;
  max_payout: string;
  multiplier: string;
  cost: string;
  user_weights: number[];
  consensus_weights: number[];
  payouts: number[];
  buckets: CurveBucketRecord[];
}

export interface CurvePositionRecord {
  position_id: string;
  client_order_id: string;
  user_id: string;
  market_ticker: string;
  series_ticker: string;
  status: "open" | "settled";
  stake: string;
  mean: string;
  sigma: string;
  confidence_band_pct: string;
  max_payout: string;
  multiplier: string;
  payout: string | null;
  realized_pnl: string | null;
  settlement_price: string | null;
  settlement_source: SettlementSource | null;
  winning_bucket: number | null;
  vault_backed: boolean;
  created_ts_ms: number;
  close_ts_ms: number;
}

export interface BoostOrderRecord {
  boost_id: string;
  client_order_id: string;
  user_id: string;
  market_ticker: string;
  outcome: Outcome;
  kind: "boost";
  mode: "live" | "shadow";
  status: "open" | "settled" | "cashed_out";
  stake: string;
  bet_cost: string;
  total_cost: string;
  multiplier: string;
  max_payout: string;
  strike_price: string;
  price_to_beat: string;
  step_dollars: string;
  rate_per_step: string;
  value: string;
  sell_proceeds: string;
  payout: string | null;
  created_ts_ms: number;
  close_ts_ms: number;
}

export interface SocialTakeRecord {
  take_id: string;
  user_id: string;
  username: string;
  avatar_seed: string;
  elo: number;
  elo_tier: string;
  market_ticker: string;
  series_ticker: string;
  outcome: Outcome;
  amount: string;
  entry_price: string;
  is_hot_take: boolean;
  body: string;
  gif_url: string | null;
  likes_count: number;
  copies_count: number;
  created_ts_ms: number;
  /** True when this take was seeded as labeled demo activity, not posted by a live trader. */
  is_demo: boolean;
}

export interface TournamentSnapshot {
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
}

export interface LeaderboardRow {
  rank: number;
  user_id: string;
  username: string;
  avatar_seed: string;
  elo: number;
  elo_tier: string;
  wins: number;
  losses: number;
  pnl: string;
  volume: string;
  roi_pct?: string;
}

export interface PriceTick {
  symbol: string;
  price: string;
  twap_60s: string;
  source: PriceSource;
  t_ms: number;
}

export type WsClientCommand =
  | {
      id: number;
      cmd: "subscribe";
      params: {
        channels: Array<
          | "orderbook_delta"
          | "ticker"
          | "trade"
          | "window_lifecycle"
          | "prices"
          | "user_orders"
          | "fill"
          | "market_positions"
          | "feed"
        >;
        market_tickers?: string[];
        series_tickers?: string[];
        symbols?: string[];
      };
    }
  | {
      id: number;
      cmd: "unsubscribe";
      params: { sids: number[] };
    }
  | {
      id: number;
      cmd: "cancel_on_disconnect";
      params: { enabled: boolean };
    }
  | {
      id: number;
      cmd: "list_subscriptions";
    };

export interface WsServerEnvelope<T = unknown> {
  id?: number;
  type: string;
  sid?: number;
  seq?: number;
  ts_ms: number;
  msg: T;
}
