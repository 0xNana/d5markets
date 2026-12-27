import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { MarketWindow } from "@d5markets/shared";
import type { UserAccount } from "./matching-engine.js";
import { OnchainSettlementService } from "./onchain-settlement.js";
import type { MatchingEngine } from "./matching-engine.js";
import type { StellarClient } from "./stellar-client.js";

function makeWindow(
  settleStatus: MarketWindow["onchain_settle_status"],
): MarketWindow {
  return {
    ticker: "btc-5m-payout-test",
    series_ticker: "btc-5m",
    symbol: "BTC",
    category: "crypto",
    cadence_secs: 300,
    status: "settled",
    open_ts_ms: 1_800_000_000_000,
    close_ts_ms: 1_800_000_300_000,
    price_to_beat: "100.00",
    final_price: "101.00",
    current_price: "101.00",
    winner: "up",
    unchanged: false,
    up_bid: null,
    up_bid_size: null,
    up_ask: null,
    up_ask_size: null,
    down_bid: null,
    down_bid_size: null,
    down_ask: null,
    down_ask_size: null,
    volume_contracts: "1.00",
    tick_size: "0.01",
    onchain_open_tx: "open-tx",
    onchain_settle_tx: settleStatus === "confirmed" ? "settle-tx" : null,
    onchain_open_status: "confirmed",
    onchain_settle_status: settleStatus,
    strike_source: "oracle-guard",
    settlement_source: "oracle-guard",
  };
}

function makeUser(
  userId: string,
  stellarAddress: string,
  accountKind: UserAccount["accountKind"],
): UserAccount {
  return { userId, stellarAddress, accountKind } as UserAccount;
}

describe("OnchainSettlementService payout batch", () => {
  it("waits for confirmed settlement, batches onchain users, and records confirmed vault balances", async () => {
    const smartAccount = makeUser(
      "passkey-user",
      `C${"A".repeat(55)}`,
      "smart-account",
    );
    const maker = makeUser("maker", `G${"B".repeat(55)}`, "bot");
    const guest = makeUser("guest", `C${"C".repeat(55)}`, "guest");
    const malformed = makeUser(
      "invalid",
      "not-an-onchain-address",
      "smart-account",
    );
    const users = [smartAccount, maker, guest, malformed];
    const payoutCalls: Array<{ windowId: string; addresses: string[] }> = [];
    const payoutRecords: Array<{
      userId: string;
      ticker: string;
      txHash: string;
    }> = [];
    const vaultUpdates: Array<{
      userId: string;
      patch: { vaultAvailableStroops?: bigint; lastVaultTx?: string | null };
    }> = [];
    const engine = {
      getUsersWithUnpaidOnchainPositions: (ticker: string) => {
        assert.equal(ticker, "btc-5m-payout-test");
        return users;
      },
      recordPositionPayoutTx: (
        userId: string,
        ticker: string,
        txHash: string,
      ) => {
        payoutRecords.push({ userId, ticker, txHash });
      },
      updateVaultState: (
        userId: string,
        patch: { vaultAvailableStroops?: bigint; lastVaultTx?: string | null },
      ) => {
        vaultUpdates.push({ userId, patch });
      },
    } as unknown as MatchingEngine;
    const stellar = {
      settlePayoutBatchOnchain: async (
        windowId: string,
        addresses: string[],
      ) => {
        payoutCalls.push({ windowId, addresses });
        return { hash: "payout-tx", status: "confirmed" as const };
      },
      readVaultBalance: async () => 12_500_000n,
    } as unknown as StellarClient;

    await new OnchainSettlementService(engine, stellar).settlePayouts(
      makeWindow("confirmed"),
    );

    assert.deepEqual(payoutCalls, [
      {
        windowId: "btc5m_1800000000",
        addresses: [smartAccount.stellarAddress, maker.stellarAddress],
      },
    ]);
    assert.deepEqual(payoutRecords, [
      {
        userId: "passkey-user",
        ticker: "btc-5m-payout-test",
        txHash: "payout-tx",
      },
      { userId: "maker", ticker: "btc-5m-payout-test", txHash: "payout-tx" },
    ]);
    assert.deepEqual(vaultUpdates, [
      {
        userId: "passkey-user",
        patch: { vaultAvailableStroops: 12_500_000n, lastVaultTx: "payout-tx" },
      },
      {
        userId: "maker",
        patch: { vaultAvailableStroops: 12_500_000n, lastVaultTx: "payout-tx" },
      },
    ]);
  });

  it("does not submit payouts before the window settlement is confirmed", async () => {
    let payoutCalls = 0;
    const engine = {
      getUsersWithUnpaidOnchainPositions: () => [
        makeUser("passkey-user", `C${"A".repeat(55)}`, "smart-account"),
      ],
      recordPositionPayoutTx: () =>
        assert.fail("must not record an unconfirmed payout"),
      updateVaultState: () =>
        assert.fail("must not update from an unconfirmed payout"),
    } as unknown as MatchingEngine;
    const stellar = {
      settlePayoutBatchOnchain: async () => {
        payoutCalls += 1;
        return { hash: "payout-tx", status: "confirmed" as const };
      },
      readVaultBalance: async () => 0n,
    } as unknown as StellarClient;

    await new OnchainSettlementService(engine, stellar).settlePayouts(
      makeWindow("pending"),
    );

    assert.equal(payoutCalls, 0);
  });

  it("leaves payout records and account balances unchanged when the batch fails", async () => {
    let payoutRecords = 0;
    let vaultUpdates = 0;
    const engine = {
      getUsersWithUnpaidOnchainPositions: () => [
        makeUser("passkey-user", `C${"A".repeat(55)}`, "smart-account"),
      ],
      recordPositionPayoutTx: () => {
        payoutRecords += 1;
      },
      updateVaultState: () => {
        vaultUpdates += 1;
      },
    } as unknown as MatchingEngine;
    const stellar = {
      settlePayoutBatchOnchain: async () => null,
      readVaultBalance: async () => 12_500_000n,
    } as unknown as StellarClient;

    await new OnchainSettlementService(engine, stellar).settlePayouts(
      makeWindow("confirmed"),
    );

    assert.equal(payoutRecords, 0);
    assert.equal(vaultUpdates, 0);
  });
});
