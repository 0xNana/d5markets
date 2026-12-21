import type { Outcome } from "@d5markets/shared";
import type { MatchingEngine } from "./matching-engine.js";

export const DEMO_SOCIAL_USER_IDS = [
  "usr_demo_take_maya",
  "usr_demo_take_kenji",
  "usr_demo_take_rio",
] as const;

const DEMO_USERS = [
  {
    userId: "usr_demo_take_maya",
    username: "MayaDemo",
    stellarAddress: "GD5DEMOTAKESMAYAXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX01",
    elo: 1280,
  },
  {
    userId: "usr_demo_take_kenji",
    username: "KenjiDemo",
    stellarAddress: "GD5DEMOTAKESKENJIXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX02",
    elo: 1110,
  },
  {
    userId: "usr_demo_take_rio",
    username: "RioDemo",
    stellarAddress: "GD5DEMOTAKESRIOXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX03",
    elo: 940,
  },
] as const;

const DEMO_TAKES: Array<{
  takeId: string;
  userId: (typeof DEMO_SOCIAL_USER_IDS)[number];
  seriesTicker: string;
  outcome: Outcome;
  amount: string;
  entryPrice: string;
  body: string;
  minutesAgo: number;
}> = [
  {
    takeId: "tk_demo_btc_up",
    userId: "usr_demo_take_maya",
    seriesTicker: "btc-5m",
    outcome: "up",
    amount: "12.00",
    entryPrice: "0.54",
    body: "Simulated demo take: BTC holding the open. Labeled demo activity, not a live trader.",
    minutesAgo: 4,
  },
  {
    takeId: "tk_demo_eth_down",
    userId: "usr_demo_take_kenji",
    seriesTicker: "eth-5m",
    outcome: "down",
    amount: "8.00",
    entryPrice: "0.47",
    body: "Simulated demo take: fading the ETH pop into the close. Demo persona only.",
    minutesAgo: 7,
  },
  {
    takeId: "tk_demo_sol_up",
    userId: "usr_demo_take_rio",
    seriesTicker: "sol-5m",
    outcome: "up",
    amount: "5.00",
    entryPrice: "0.18",
    body: "Simulated demo hot take: cheap SOL upside. Not organic volume.",
    minutesAgo: 11,
  },
  {
    takeId: "tk_demo_xlm_down",
    userId: "usr_demo_take_maya",
    seriesTicker: "xlm-5m",
    outcome: "down",
    amount: "6.50",
    entryPrice: "0.51",
    body: "Simulated demo take: XLM mean-reversion into the 5-minute settle.",
    minutesAgo: 14,
  },
];

const DEMO_TRADES: Array<{
  tradeId: string;
  seriesTicker: string;
  outcome: Outcome;
  price: string;
  count: string;
  minutesAgo: number;
}> = [
  {
    tradeId: "tr_demo_btc_1",
    seriesTicker: "btc-5m",
    outcome: "up",
    price: "0.53",
    count: "20.00",
    minutesAgo: 2,
  },
  {
    tradeId: "tr_demo_eth_1",
    seriesTicker: "eth-5m",
    outcome: "down",
    price: "0.46",
    count: "15.00",
    minutesAgo: 5,
  },
  {
    tradeId: "tr_demo_sol_1",
    seriesTicker: "sol-5m",
    outcome: "up",
    price: "0.41",
    count: "30.00",
    minutesAgo: 8,
  },
  {
    tradeId: "tr_demo_xlm_1",
    seriesTicker: "xlm-5m",
    outcome: "down",
    price: "0.49",
    count: "25.00",
    minutesAgo: 12,
  },
];

export function isDemoSocialUserId(userId: string): boolean {
  return (DEMO_SOCIAL_USER_IDS as readonly string[]).includes(userId);
}

/**
 * Seeds labeled demo takes and fills once. Stable IDs make restarts idempotent
 * after Prisma hydrate so judges see an active feed without duplicate rows.
 */
export function seedDemoSocialActivity(engine: MatchingEngine): {
  takesAdded: number;
  tradesAdded: number;
} {
  for (const persona of DEMO_USERS) {
    engine.ensureUser({
      userId: persona.userId,
      username: persona.username,
      stellarAddress: persona.stellarAddress,
      initialCashStroops: 0n,
      initialCreditStroops: 0n,
      elo: persona.elo,
    });
  }

  const now = Date.now();
  let takesAdded = 0;
  let tradesAdded = 0;

  for (const spec of DEMO_TAKES) {
    if (engine.getTakeById(spec.takeId)) continue;
    const window = engine.findWindowForSeries(spec.seriesTicker);
    if (!window) continue;
    const user = engine.requireUser(spec.userId);
    engine.insertSeededTake({
      take_id: spec.takeId,
      user_id: user.userId,
      username: user.username,
      avatar_seed: user.avatarSeed,
      elo: user.elo,
      elo_tier: engine.eloTierLabel(user.elo),
      market_ticker: window.ticker,
      series_ticker: spec.seriesTicker,
      outcome: spec.outcome,
      amount: spec.amount,
      entry_price: spec.entryPrice,
      is_hot_take: Number(spec.entryPrice) < 0.2,
      body: spec.body,
      gif_url: null,
      likes_count: 0,
      copies_count: 0,
      created_ts_ms: now - spec.minutesAgo * 60_000,
      is_demo: true,
    });
    takesAdded += 1;
  }

  for (const spec of DEMO_TRADES) {
    if (engine.hasTradeId(spec.tradeId)) continue;
    const window = engine.findWindowForSeries(spec.seriesTicker);
    if (!window) continue;
    engine.insertSeededTrade({
      trade_id: spec.tradeId,
      market_ticker: window.ticker,
      outcome: spec.outcome,
      price: spec.price,
      count: spec.count,
      taker_side: spec.outcome,
      ts_ms: now - spec.minutesAgo * 60_000,
      is_demo: true,
    });
    tradesAdded += 1;
  }

  if (takesAdded > 0 || tradesAdded > 0) {
    engine.markDirty();
  }

  return { takesAdded, tradesAdded };
}
