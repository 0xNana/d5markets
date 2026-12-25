import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { MarketWindow } from "@d5markets/shared";
import { BOOST_STEP_DOLLARS, STROOPS_PER_DOLLAR } from "@d5markets/shared";
import { config } from "./config.js";
import { seedDemoSocialActivity } from "./services/demo-social.js";
import { DEFAULT_SERIES, MatchingEngine } from "./services/matching-engine.js";
import { WsHub } from "./services/ws-hub.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const onchainTest = config.enableOnchainFillMirror ? it : it.skip;

function addOnchainAccount(
  engine: MatchingEngine,
  userId: string,
  contractSuffix: string,
) {
  const user = engine.ensureUser({
    userId,
    username: userId,
    stellarAddress: `G${userId.toUpperCase()}`,
    accountKind: "passkey",
  });
  engine.bindSmartAccount(userId, `C${contractSuffix.repeat(55)}`);
  engine.setSessionKey(
    userId,
    `G${contractSuffix.repeat(55)}`,
    "encrypted-test-session-key",
  );
  engine.updateVaultState(userId, {
    vaultAvailableStroops: 1_000n * STROOPS_PER_DOLLAR,
  });
  return user;
}

function makeWindow(params: {
  ticker: string;
  seriesTicker: string;
  symbol: string;
  closeTsMs: number;
  status?: MarketWindow["status"];
}): MarketWindow {
  const series = DEFAULT_SERIES.find((s) => s.series_ticker === params.seriesTicker)!;
  return {
    ticker: params.ticker,
    series_ticker: params.seriesTicker,
    symbol: params.symbol,
    category: series.category,
    cadence_secs: series.cadence_secs,
    status: params.status ?? "open",
    open_ts_ms: params.closeTsMs - series.cadence_secs * 1000,
    close_ts_ms: params.closeTsMs,
    price_to_beat: "100.00",
    final_price: null,
    current_price: "100.00",
    winner: null,
    unchanged: false,
    up_bid: null,
    up_bid_size: null,
    up_ask: null,
    up_ask_size: null,
    down_bid: null,
    down_bid_size: null,
    down_ask: null,
    down_ask_size: null,
    volume_contracts: "0.00",
    tick_size: "0.01",
    onchain_open_tx: null,
    onchain_settle_tx: null,
    onchain_open_status: "skipped",
    onchain_settle_status: "skipped",
    strike_source: "local-twap-fallback",
    settlement_source: null,
  };
}

async function seedLiquidity(engine: MatchingEngine, ticker: string): Promise<void> {
  const ladder: Array<{ outcome: "up" | "down"; price: string }> = [
    { outcome: "up", price: "0.48" },
    { outcome: "down", price: "0.48" },
  ];
  for (const [i, leg] of ladder.entries()) {
    await engine.placeOrder("usr_mm_bot", {
      market_ticker: ticker,
      outcome: leg.outcome,
      action: "buy",
      price: leg.price,
      count: "200.00",
      time_in_force: "good_till_canceled",
      post_only: true,
      client_order_id: `test-liq-${ticker}-${i}`,
    });
  }
}

async function openSeriesWindows(
  engine: MatchingEngine,
  closeTsMs = Date.now() + 240_000,
): Promise<void> {
  for (const series of DEFAULT_SERIES) {
    const ticker = `${series.series_ticker}-test`;
    engine.upsertWindow(
      makeWindow({
        ticker,
        seriesTicker: series.series_ticker,
        symbol: series.symbol,
        closeTsMs,
      }),
    );
    await seedLiquidity(engine, ticker);
  }
}

describe("P2.1 labeled demo takes and fills", () => {
  it("keeps ordinary fills off-chain when no settlement hook is enabled", async () => {
    const engine = new MatchingEngine(new WsHub());
    engine.upsertWindow(
      makeWindow({
        ticker: "btc-5m-fill-mode",
        seriesTicker: "btc-5m",
        symbol: "BTC",
        closeTsMs: Date.now() + 60_000,
      }),
    );
    await seedLiquidity(engine, "btc-5m-fill-mode");
    const trader = engine.ensureUser({
      userId: "usr_fill_mode",
      username: "FillMode",
      stellarAddress: "GFILLMODETESTACCOUNT0000000000000000000000000001",
      initialCashStroops: 1_000n * 10_000_000n,
    });

    await engine.quickMarketTrade(trader.userId, {
      market_ticker: "btc-5m-fill-mode",
      outcome: "up",
      amount_dollars: 5,
    });

    assert.ok(engine.getFillsForUser(trader.userId).every((fill) => fill.onchain_status === "skipped"));
  });

  onchainTest("does not publish or debit an on-chain fill when settlement fails", async () => {
    const engine = new MatchingEngine(new WsHub());
    const window = makeWindow({
      ticker: "btc-5m-fail-closed",
      seriesTicker: "btc-5m",
      symbol: "BTC",
      closeTsMs: Date.now() + 60_000,
    });
    engine.upsertWindow({ ...window, onchain_open_status: "confirmed" });
    addOnchainAccount(engine, "usr_fail_closed_maker", "A");
    engine.setFillHook(async () => null);
    const trader = addOnchainAccount(engine, "usr_fail_closed_taker", "B");
    await engine.placeOrder("usr_fail_closed_maker", {
      market_ticker: "btc-5m-fail-closed",
      outcome: "down",
      action: "buy",
      price: "0.48",
      count: "200.00",
      time_in_force: "good_till_canceled",
      post_only: true,
      client_order_id: "maker-fail-closed",
    });
    const vaultBefore = trader.vaultAvailableStroops;

    await assert.rejects(
      engine.quickMarketTrade(trader.userId, {
        market_ticker: "btc-5m-fail-closed",
        outcome: "up",
        amount_dollars: 5,
      }),
      { code: "ONCHAIN_SETTLEMENT_FAILED" },
    );

    assert.equal(trader.vaultAvailableStroops, vaultBefore);
    assert.equal(engine.getFillsForUser(trader.userId).length, 0);
    assert.equal(engine.getOrderbook("btc-5m-fail-closed").down[0]?.[1], "200.00");
  });

  onchainTest("publishes a crypto fill only after the contract receipt arrives", async () => {
    const engine = new MatchingEngine(new WsHub());
    const window = makeWindow({
      ticker: "btc-5m-chain-confirmed",
      seriesTicker: "btc-5m",
      symbol: "BTC",
      closeTsMs: Date.now() + 60_000,
    });
    engine.upsertWindow({ ...window, onchain_open_status: "confirmed" });
    addOnchainAccount(engine, "usr_chain_maker", "C");
    let beginSettlement!: () => void;
    let confirmSettlement!: () => void;
    const started = new Promise<void>((resolve) => {
      beginSettlement = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      confirmSettlement = resolve;
    });
    engine.setFillHook(async () => {
      beginSettlement();
      await gate;
      return { txHash: "stellar-testnet-fill-hash", method: "mint_pair" };
    });
    const maker = await engine.placeOrder("usr_chain_maker", {
      market_ticker: "btc-5m-chain-confirmed",
      outcome: "down",
      action: "buy",
      price: "0.48",
      count: "100.00",
      time_in_force: "good_till_canceled",
      post_only: true,
      client_order_id: "maker-chain-confirmed",
    });
    const trader = addOnchainAccount(engine, "usr_chain_taker", "D");

    const trade = engine.quickMarketTrade(trader.userId, {
      market_ticker: "btc-5m-chain-confirmed",
      outcome: "up",
      amount_dollars: 5,
    });
    await started;

    assert.equal(engine.getFillsForUser(trader.userId).length, 0);
    assert.throws(
      () => engine.cancelOrder("usr_chain_maker", maker.order_id),
      { code: "SETTLEMENT_PENDING" },
    );

    confirmSettlement();
    await trade;
    const [fill] = engine.getFillsForUser(trader.userId);
    assert.equal(fill?.onchain_status, "confirmed");
    assert.equal(fill?.onchain_tx, "stellar-testnet-fill-hash");
    assert.equal(fill?.onchain_method, "mint_pair");
  });

  it("seeds labeled demo activity once and stays idempotent", async () => {
    const engine = new MatchingEngine(new WsHub());
    await openSeriesWindows(engine);

    const first = seedDemoSocialActivity(engine);
    const second = seedDemoSocialActivity(engine);
    const feed = engine.getRecentFeed(50);

    assert.ok(first.takesAdded > 0);
    assert.ok(first.tradesAdded > 0);
    assert.equal(second.takesAdded, 0);
    assert.equal(second.tradesAdded, 0);
    assert.equal(feed.takes.filter((t) => t.is_demo).length, first.takesAdded);
    assert.equal(feed.trades.filter((t) => t.is_demo).length, first.tradesAdded);
    assert.ok(feed.takes.every((t) => !t.is_demo || t.take_id.startsWith("tk_demo_")));
    assert.ok(feed.trades.every((t) => !t.is_demo || t.trade_id.startsWith("tr_demo_")));

    const snapshot = engine.dumpSnapshot();
    const restored = new MatchingEngine(new WsHub());
    restored.loadSnapshot(snapshot);
    const third = seedDemoSocialActivity(restored);
    assert.equal(third.takesAdded, 0);
    assert.equal(third.tradesAdded, 0);
    assert.equal(
      restored.getRecentFeed(50).takes.filter((t) => t.is_demo).length,
      first.takesAdded,
    );
  });
});

describe("P2.5 copies_count and copy-trade rewards", () => {
  it("increments copies_count once, awards author points, and survives snapshot restore", async () => {
    const engine = new MatchingEngine(new WsHub());
    await openSeriesWindows(engine);
    seedDemoSocialActivity(engine);

    const author = engine.ensureUser({
      userId: "usr_author",
      username: "AuthorOne",
      stellarAddress: "GAUTHORCOPYTRADETESTACCOUNT000000000000000000000001",
      initialCashStroops: 1_000n * 10_000_000n,
    });
    const copier = engine.ensureUser({
      userId: "usr_copier",
      username: "CopierOne",
      stellarAddress: "GCOPIERCOPYTRADETESTACCOUNT000000000000000000000002",
      initialCashStroops: 1_000n * 10_000_000n,
    });

    const take = engine.postTake(author.userId, {
      market_ticker: "btc-5m-test",
      outcome: "up",
      amount: "10.00",
      entry_price: "0.52",
      body: "Live take for copy test",
    });
    const pointsBefore = engine.requireUser(author.userId).rewardPoints;

    const first = await engine.copyTake(copier.userId, take.take_id, 5);
    assert.equal(first.credited_copy, true);
    assert.equal(first.take.copies_count, 1);
    assert.equal(first.reward_points_awarded, 5);
    assert.equal(engine.requireUser(author.userId).rewardPoints, pointsBefore + 5);

    const second = await engine.copyTake(copier.userId, take.take_id, 5);
    assert.equal(second.credited_copy, false);
    assert.equal(second.take.copies_count, 1);
    assert.equal(engine.requireUser(author.userId).rewardPoints, pointsBefore + 5);

    const restored = new MatchingEngine(new WsHub());
    restored.loadSnapshot(engine.dumpSnapshot());
    assert.equal(restored.getTakeById(take.take_id)?.copies_count, 1);
    const third = await restored.copyTake(copier.userId, take.take_id, 5);
    assert.equal(third.credited_copy, false);
    assert.equal(third.take.copies_count, 1);
  });
});

describe("P2.4 Boost docs and constants", () => {
  it("aligns DEFAULT_SERIES step sizes with shared Boost constants and docs", () => {
    for (const series of DEFAULT_SERIES) {
      const expected = BOOST_STEP_DOLLARS[series.series_ticker as keyof typeof BOOST_STEP_DOLLARS];
      assert.equal(series.boost_step_dollars, expected);
    }

    const windowsDoc = fs.readFileSync(
      path.join(repoRoot, "apps/web/src/content/docs/how-windows-work.mdx"),
      "utf8",
    );
    const boostDoc = fs.readFileSync(
      path.join(repoRoot, "apps/web/src/content/docs/order-types-boost-bundles.mdx"),
      "utf8",
    );
    const quickstart = fs.readFileSync(
      path.join(repoRoot, "apps/web/src/content/docs/quickstart.mdx"),
      "utf8",
    );
    const apiDoc = fs.readFileSync(
      path.join(repoRoot, "apps/web/src/content/docs/api-and-websocket.mdx"),
      "utf8",
    );

    assert.match(windowsDoc, /\$100\.00/);
    assert.match(windowsDoc, /\$10\.00/);
    assert.match(windowsDoc, /\$0\.01/);
    assert.match(boostDoc, /btc-5m/);
    assert.match(boostDoc, /\$0\.01/);
    assert.doesNotMatch(quickstart, /per dollar step/);
    assert.match(apiDoc, /portfolio\/boosts\/:boostId\/sell/);
    assert.doesNotMatch(apiDoc, /boosts\/:boostId\/cashout/);
  });
});

describe("P2.6 sliding tournament", () => {
  it("ranks settled demo-cash ROI inside a real 7-day window and drops fake prizes", async () => {
    const engine = new MatchingEngine(new WsHub());
    const now = Date.now();
    engine.upsertWindow(
      makeWindow({
        ticker: "btc-5m-recent",
        seriesTicker: "btc-5m",
        symbol: "BTC",
        closeTsMs: now + 60_000,
      }),
    );
    await seedLiquidity(engine, "btc-5m-recent");

    const trader = engine.ensureUser({
      userId: "usr_tourn",
      username: "TournTrader",
      stellarAddress: "GTOURNTRADERTESTACCOUNT0000000000000000000000000003",
      initialCashStroops: 1_000n * 10_000_000n,
    });
    await engine.quickMarketTrade(trader.userId, {
      market_ticker: "btc-5m-recent",
      outcome: "up",
      amount_dollars: 60,
    });
    const settledWindow = engine.windows.get("btc-5m-recent")!;
    settledWindow.close_ts_ms = now - 1_000;
    engine.settleWindow("btc-5m-recent", "101.00");

    const live = engine.getSlidingTournament(now);
    assert.equal(live.kind, "sliding");
    assert.equal(live.prize_pool_usdc, null);
    assert.deepEqual(live.prizes, []);
    assert.equal(live.demo_cash, true);
    assert.ok(live.standings.some((row) => row.user_id === trader.userId));
    assert.equal(engine.getLeaderboard("tournament")[0]?.user_id, trader.userId);

    const stale = engine.getSlidingTournament(now + 8 * 24 * 3600_000);
    assert.equal(stale.standings.length, 0);
  });
});

describe("P2.7 SECONDARY_ORACLE_ID", () => {
  it("treats an unset secondary oracle as single-oracle mode", () => {
    if (!process.env.SECONDARY_ORACLE_ID?.trim()) {
      assert.equal(config.secondaryOracleId, null);
    } else {
      assert.equal(config.secondaryOracleId, process.env.SECONDARY_ORACLE_ID.trim());
    }
  });
});
