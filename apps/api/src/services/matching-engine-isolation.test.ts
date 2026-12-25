import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { MarketWindow } from "@d5markets/shared";
import { STROOPS_PER_DOLLAR } from "@d5markets/shared";
import { config } from "../config.js";
import { ApiError, DEFAULT_SERIES, MatchingEngine } from "./matching-engine.js";
import { WsHub } from "./ws-hub.js";

const test = config.enableOnchainFillMirror ? it : it.skip;

function makeOpenCryptoWindow(): MarketWindow {
  const series = DEFAULT_SERIES.find(
    (item) => item.series_ticker === "btc-5m",
  )!;
  const now = Date.now();
  return {
    ticker: "btc-5m-isolation-test",
    series_ticker: series.series_ticker,
    symbol: series.symbol,
    category: series.category,
    cadence_secs: series.cadence_secs,
    status: "open",
    open_ts_ms: now - 1_000,
    close_ts_ms: now + 60_000,
    price_to_beat: "96420.50",
    final_price: null,
    current_price: "96420.50",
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
    onchain_open_tx: "open-tx",
    onchain_settle_tx: null,
    onchain_open_status: "confirmed",
    onchain_settle_status: "pending",
    strike_source: "oracle-guard",
    settlement_source: null,
  };
}

function buyOrder(
  overrides: Partial<Parameters<MatchingEngine["placeOrder"]>[1]> = {},
) {
  return {
    market_ticker: "btc-5m-isolation-test",
    outcome: "up" as const,
    action: "buy" as const,
    price: "0.50",
    count: "1.00",
    time_in_force: "good_till_canceled" as const,
    post_only: true,
    client_order_id: "order",
    ...overrides,
  };
}

function addLiveAccount(engine: MatchingEngine, userId: string): void {
  engine.ensureUser({
    userId,
    username: userId,
    stellarAddress: `G${userId.toUpperCase()}`,
    accountKind: "passkey",
  });
  engine.bindSmartAccount(userId, `C${"A".repeat(55)}`);
  engine.setSessionKey(
    userId,
    `G${"B".repeat(55)}`,
    "encrypted-test-session-key",
  );
  engine.updateVaultState(userId, {
    vaultAvailableStroops: 10n * STROOPS_PER_DOLLAR,
  });
}

describe("MatchingEngine live and paper crypto books", () => {
  test("allows paper users to trade against paper liquidity", async () => {
    const engine = new MatchingEngine(new WsHub());
    engine.upsertWindow(makeOpenCryptoWindow());
    engine.ensureUser({
      userId: "paper-maker",
      username: "paper-maker",
      stellarAddress: "G_PAPER_MAKER",
      accountKind: "bot",
    });
    engine.ensureUser({
      userId: "paper-taker",
      username: "paper-taker",
      stellarAddress: "G_PAPER_TAKER",
    });

    await engine.placeOrder(
      "paper-maker",
      buyOrder({
        outcome: "down",
        count: "10.00",
        client_order_id: "paper-maker-down",
      }),
    );
    const trade = await engine.quickMarketTrade("paper-taker", {
      market_ticker: "btc-5m-isolation-test",
      outcome: "up",
      amount_dollars: 1,
    });

    assert.ok(Number(trade.contracts) > 0);
    assert.ok(
      engine
        .getFillsForUser("paper-taker")
        .every((fill) => fill.onchain_status === "skipped"),
    );
  });

  test("keeps crossing paper and live orders in separate books", async () => {
    const engine = new MatchingEngine(new WsHub());
    engine.upsertWindow(makeOpenCryptoWindow());
    engine.setFillHook(async () => ({
      txHash: "test-tx",
      method: "mint_pair",
    }));
    engine.ensureUser({
      userId: "paper-user",
      username: "paper-user",
      stellarAddress: "G_PAPER",
    });
    addLiveAccount(engine, "live-user");

    await engine.placeOrder(
      "paper-user",
      buyOrder({ outcome: "down", client_order_id: "paper-down" }),
    );
    const liveOrder = await engine.placeOrder(
      "live-user",
      buyOrder({ client_order_id: "live-up" }),
    );

    assert.equal(liveOrder.status, "resting");
    assert.deepEqual(engine.getOrderbook("btc-5m-isolation-test").up, [
      ["0.50", "1.00"],
    ]);
    assert.deepEqual(engine.getOrderbook("btc-5m-isolation-test").down, []);
    assert.deepEqual(
      engine.getOrderbook("btc-5m-isolation-test", "paper").up,
      [],
    );
    assert.deepEqual(
      engine.getOrderbook("btc-5m-isolation-test", "paper").down,
      [["0.50", "1.00"]],
    );
  });

  test("rejects live crypto orders when onchain settlement is unavailable", async () => {
    const engine = new MatchingEngine(new WsHub());
    engine.upsertWindow(makeOpenCryptoWindow());
    addLiveAccount(engine, "live-user");

    await assert.rejects(
      engine.placeOrder(
        "live-user",
        buyOrder({ client_order_id: "live-without-settlement" }),
      ),
      (error: unknown) =>
        error instanceof ApiError &&
        error.code === "ONCHAIN_SETTLEMENT_UNAVAILABLE",
    );
  });
});
