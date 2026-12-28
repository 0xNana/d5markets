import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { MarketWindow } from "@d5markets/shared";
import { STROOPS_PER_DOLLAR } from "@d5markets/shared";
import { DEFAULT_SERIES, MatchingEngine } from "./matching-engine.js";
import { WsHub } from "./ws-hub.js";

function makeWindow(params: {
  ticker: string;
  status?: MarketWindow["status"];
  closeTsMs?: number;
}): MarketWindow {
  const series = DEFAULT_SERIES.find((item) => item.series_ticker === "btc-5m")!;
  const now = Date.now();
  return {
    ticker: params.ticker,
    series_ticker: series.series_ticker,
    symbol: series.symbol,
    category: series.category,
    cadence_secs: series.cadence_secs,
    status: params.status ?? "open",
    open_ts_ms: now - 60_000,
    close_ts_ms: params.closeTsMs ?? now + 60_000,
    price_to_beat: "96420.50",
    final_price: params.status === "settled" ? "96480.00" : null,
    current_price: "96420.50",
    winner: params.status === "settled" ? "up" : null,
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
    onchain_settle_tx: params.status === "settled" ? "settle-tx" : null,
    onchain_open_status: "confirmed",
    onchain_settle_status: params.status === "settled" ? "confirmed" : "pending",
    strike_source: "oracle-guard",
    settlement_source: params.status === "settled" ? "oracle-guard" : null,
  };
}

function seedMaker(engine: MatchingEngine): void {
  engine.ensureUser({
    userId: "usr_mm_quoter",
    username: "D5_MarketMaker",
    stellarAddress: "GCGT3MPR4BEKTHJWP5MHRJWCJ2TDIIQD4JQXHN74NC4MYIFQDTXWM6OU",
    accountKind: "bot",
    initialCashStroops: 1_000_000n * STROOPS_PER_DOLLAR,
  });
  engine.updateVaultState("usr_mm_quoter", {
    vaultAvailableStroops: 20n * STROOPS_PER_DOLLAR,
  });
}

async function restPaperQuote(
  engine: MatchingEngine,
  ticker: string,
  clientOrderId: string,
): Promise<void> {
  await engine.placeOrder("usr_mm_quoter", {
    market_ticker: ticker,
    outcome: "up",
    action: "buy",
    price: "0.48",
    count: "10.00",
    time_in_force: "good_till_canceled",
    post_only: true,
    client_order_id: clientOrderId,
  });
}

describe("MatchingEngine stale collateral release", () => {
  it("releases paper holds when a window settles so the maker can quote the next window", async () => {
    const engine = new MatchingEngine(new WsHub());
    seedMaker(engine);
    engine.upsertWindow(makeWindow({ ticker: "btc-5m-old" }));
    await restPaperQuote(engine, "btc-5m-old", "old-quote");

    const maker = engine.requireUser("usr_mm_quoter");
    assert.ok(maker.heldStroops > 0n);

    engine.settleWindow("btc-5m-old", "96480.00", "oracle-guard", "up");
    assert.equal(maker.heldStroops, 0n);
    assert.equal(engine.getOrdersForUser("usr_mm_quoter", { status: "resting" }).length, 0);

    engine.upsertWindow(makeWindow({ ticker: "btc-5m-new" }));
    const next = await engine.placeOrder("usr_mm_quoter", {
      market_ticker: "btc-5m-new",
      outcome: "up",
      action: "buy",
      price: "0.48",
      count: "10.00",
      time_in_force: "good_till_canceled",
      post_only: true,
      client_order_id: "new-quote",
    });
    assert.equal(next.status, "resting");
  });

  it("releases vault collateral reserved by resting quotes on closed windows", () => {
    const engine = new MatchingEngine(new WsHub());
    seedMaker(engine);
    const closed = makeWindow({
      ticker: "btc-5m-closed",
      status: "open",
      closeTsMs: Date.now() - 1,
    });
    engine.upsertWindow(closed);

    const snapshot = engine.dumpSnapshot();
    snapshot.orders.push({
      orderId: "o-stale-vault",
      clientOrderId: "stale-vault",
      userId: "usr_mm_quoter",
      marketTicker: "btc-5m-closed",
      outcome: "up",
      action: "buy",
      priceCents: 48,
      timeInForce: "good_till_canceled",
      postOnly: true,
      status: "resting",
      countCenti: 1000,
      fillCenti: 0,
      remainingCenti: 1000,
      fillNotionalStroops: 0n,
      feesPaidStroops: 0n,
      heldStroops: 0n,
      heldVaultStroops: 20n * STROOPS_PER_DOLLAR,
      vaultBacked: true,
      heldContractsCenti: 0,
      createdTsMs: Date.now() - 10_000,
      updatedTsMs: Date.now() - 10_000,
      seq: 99,
      isApiOrder: true,
    });
    engine.loadSnapshot(snapshot);

    const maker = engine.requireUser("usr_mm_quoter");
    assert.equal(engine.getAvailableVaultBuyingPowerStroops(maker), 20n * STROOPS_PER_DOLLAR);
    assert.equal(engine.getOrdersForUser("usr_mm_quoter", { status: "resting" }).length, 0);
  });

  it("does not keep vault collateral locked after hydrating resting orders on a settled window", () => {
    const engine = new MatchingEngine(new WsHub());
    seedMaker(engine);
    engine.upsertWindow(makeWindow({ ticker: "btc-5m-settled", status: "settled" }));
    const snapshot = engine.dumpSnapshot();
    snapshot.orders.push({
      orderId: "o-settled-vault",
      clientOrderId: "settled-vault",
      userId: "usr_mm_quoter",
      marketTicker: "btc-5m-settled",
      outcome: "down",
      action: "buy",
      priceCents: 51,
      timeInForce: "good_till_canceled",
      postOnly: true,
      status: "resting",
      countCenti: 800,
      fillCenti: 0,
      remainingCenti: 800,
      fillNotionalStroops: 0n,
      feesPaidStroops: 0n,
      heldStroops: 0n,
      heldVaultStroops: 20n * STROOPS_PER_DOLLAR,
      vaultBacked: true,
      heldContractsCenti: 0,
      createdTsMs: Date.now() - 20_000,
      updatedTsMs: Date.now() - 20_000,
      seq: 42,
      isApiOrder: true,
    });
    engine.loadSnapshot(snapshot);

    const maker = engine.requireUser("usr_mm_quoter");
    assert.equal(maker.vaultAvailableStroops, 20n * STROOPS_PER_DOLLAR);
    assert.equal(engine.getAvailableVaultBuyingPowerStroops(maker), 20n * STROOPS_PER_DOLLAR);
  });

  it("lets the maker cancel and replace quotes on a live window without self-locking vault buying power", async () => {
    const engine = new MatchingEngine(new WsHub());
    seedMaker(engine);
    engine.upsertWindow(makeWindow({ ticker: "btc-5m-live" }));
    await restPaperQuote(engine, "btc-5m-live", "quote-v1");

    const maker = engine.requireUser("usr_mm_quoter");
    const heldAfterFirst = maker.heldStroops;
    assert.ok(heldAfterFirst > 0n);

    const canceled = engine.cancelAllOrders("usr_mm_quoter", { market_ticker: "btc-5m-live" });
    assert.equal(canceled.length, 1);
    assert.equal(maker.heldStroops, 0n);

    const replaced = await engine.placeOrder("usr_mm_quoter", {
      market_ticker: "btc-5m-live",
      outcome: "down",
      action: "buy",
      price: "0.47",
      count: "10.00",
      time_in_force: "good_till_canceled",
      post_only: true,
      client_order_id: "quote-v2",
    });
    assert.equal(replaced.status, "resting");
    assert.ok(maker.heldStroops > 0n);
  });

  it("releases holds as soon as a window enters settling, before OracleGuard settlement finishes", async () => {
    const engine = new MatchingEngine(new WsHub());
    seedMaker(engine);
    engine.upsertWindow(makeWindow({ ticker: "btc-5m-settling" }));
    await restPaperQuote(engine, "btc-5m-settling", "settling-quote");

    engine.recordWindowOnchain("btc-5m-settling", { status: "settling" });
    const maker = engine.requireUser("usr_mm_quoter");
    assert.equal(maker.heldStroops, 0n);
    assert.equal(engine.getOrdersForUser("usr_mm_quoter", { status: "resting" }).length, 0);
  });
});
