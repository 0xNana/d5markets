import type { MarketWindow } from "@d5markets/shared";
import { STROOPS_PER_CENT_PER_CENTI, stroopsToDollarsStr } from "@d5markets/shared";
import { Keypair } from "@stellar/stellar-sdk";
import { config } from "../config.js";
import { ApiError } from "./matching-engine.js";
import type {
  MatchingEngine,
  OnchainFillEvent,
  OnchainFillReceipt,
  UserAccount,
} from "./matching-engine.js";
import { isClassicAddress, isContractAddress, isOnchainTraderAddress } from "./session-crypto.js";
import type { AuthSigner, StellarClient } from "./stellar-client.js";
import { isCryptoSymbol, toContractWindowId } from "./onchain-windows.js";

export { toContractWindowId };

export class OnchainSettlementService {
  constructor(
    private readonly engine: MatchingEngine,
    private readonly stellar: StellarClient,
  ) {}

  bindMarketMakerAddresses(): void {
    const mm = this.mmKeypair();
    if (!mm) {
      console.warn("[onchain] MM_BOT_SECRET_KEY is unavailable; crypto market-maker quotes are disabled");
      return;
    }
    for (const userId of ["usr_mm_quoter"] as const) {
      const user = this.engine.users.get(userId);
      if (!user) continue;
      if (user.stellarAddress === mm.publicKey()) continue;
      try {
        this.engine.rebindUserAddress(userId, mm.publicKey());
        user.accountKind = "bot";
        console.log(`[onchain] Bound ${userId} to MM classic account ${mm.publicKey()}`);
      } catch (err) {
        console.error(`[onchain] Failed to bind ${userId}:`, (err as Error).message);
      }
    }
  }

  async mirrorFill(event: OnchainFillEvent): Promise<OnchainFillReceipt | null> {
    if (!isCryptoSymbol(event.window.symbol)) {
      return null;
    }
    if (event.window.onchain_open_status !== "confirmed") {
      console.warn(
        `[onchain] fill ${event.takerFillId} skipped: window ${event.window.ticker} is not confirmed on-chain`,
      );
      return null;
    }

    const takerUser = this.engine.requireUser(event.taker.userId);
    const makerUser = this.engine.requireUser(event.maker.userId);
    const takerSigner = this.resolveSigner(takerUser);
    const makerSigner = this.resolveSigner(makerUser);
    if (!takerSigner || !makerSigner) {
      console.warn(
        `[onchain] fill ${event.takerFillId} skipped: both counterparties need a smart account session key or MM classic key`,
      );
      return null;
    }

    const windowId = toContractWindowId(event.window.series_ticker, event.window.open_ts_ms);
    const complementaryBuy =
      event.taker.action === "buy" &&
      event.maker.action === "buy" &&
      event.taker.outcome !== event.maker.outcome;
    const secondaryTransfer =
      event.taker.outcome === event.maker.outcome && event.taker.action !== event.maker.action;

    if (complementaryBuy) {
      const upBuyer = event.taker.outcome === "up" ? takerUser : makerUser;
      const downBuyer = event.taker.outcome === "down" ? takerUser : makerUser;
      const upPriceCents =
        event.taker.outcome === "up" ? event.takerPriceCents : 100 - event.takerPriceCents;
      const downPriceCents = 100 - upPriceCents;
      const upRequired =
        BigInt(event.fillCenti) * BigInt(upPriceCents) * STROOPS_PER_CENT_PER_CENTI +
        (event.taker.outcome === "up" ? event.takerFeeStroops : 0n);
      const downRequired =
        BigInt(event.fillCenti) * BigInt(downPriceCents) * STROOPS_PER_CENT_PER_CENTI +
        (event.taker.outcome === "down" ? event.takerFeeStroops : 0n);
      await this.requireVaultCollateral(upBuyer, upRequired, event.taker.userId);
      await this.requireVaultCollateral(downBuyer, downRequired, event.taker.userId);
    } else if (secondaryTransfer) {
      const buyer = event.taker.action === "buy" ? takerUser : makerUser;
      const payment =
        BigInt(event.fillCenti) * BigInt(event.takerPriceCents) * STROOPS_PER_CENT_PER_CENTI;
      const buyerRequired = payment + (buyer.userId === event.taker.userId ? event.takerFeeStroops : 0n);
      await this.requireVaultCollateral(buyer, buyerRequired, event.taker.userId);
      if (buyer.userId !== event.taker.userId && event.takerFeeStroops > 0n) {
        await this.requireVaultCollateral(takerUser, event.takerFeeStroops, event.taker.userId);
      }
    }

    try {
      if (complementaryBuy) {
        const upBuyer = event.taker.outcome === "up" ? takerUser : makerUser;
        const downBuyer = event.taker.outcome === "down" ? takerUser : makerUser;
        const upPriceCents =
          event.taker.outcome === "up" ? event.takerPriceCents : 100 - event.takerPriceCents;
        const confirmed = await this.stellar.mintPairOnchain({
          windowId,
          upBuyer: upBuyer.stellarAddress,
          downBuyer: downBuyer.stellarAddress,
          centiContracts: BigInt(event.fillCenti),
          upPriceCents,
          takerSide: event.taker.outcome,
          takerFeeStroops: event.takerFeeStroops,
          makerRebateStroops: event.makerRebateStroops,
          signers: [takerSigner, makerSigner],
        });
        return confirmed
          ? { txHash: confirmed.hash, method: "mint_pair" }
          : null;
      }

      if (secondaryTransfer) {
        const seller = event.taker.action === "sell" ? takerUser : makerUser;
        const buyer = event.taker.action === "buy" ? takerUser : makerUser;
        const confirmed = await this.stellar.transferPositionOnchain({
          windowId,
          seller: seller.stellarAddress,
          buyer: buyer.stellarAddress,
          side: event.taker.outcome,
          centiContracts: BigInt(event.fillCenti),
          priceCents: event.takerPriceCents,
          takerIsBuyer: event.taker.action === "buy",
          takerFeeStroops: event.takerFeeStroops,
          makerRebateStroops: event.makerRebateStroops,
          signers: [takerSigner, makerSigner],
        });
        return confirmed
          ? { txHash: confirmed.hash, method: "transfer_position" }
          : null;
      }

      console.warn(
        `[onchain] fill ${event.takerFillId} skipped: complementary sells have no on-chain burn entrypoint`,
      );
      return null;
    } catch (err) {
      console.error(`[onchain] fill ${event.takerFillId} mirror failed:`, (err as Error).message);
      return null;
    }
  }

  private async requireVaultCollateral(
    user: UserAccount,
    requiredStroops: bigint,
    takerUserId: string,
  ): Promise<void> {
    const availableStroops = await this.stellar.readVaultBalance(user.stellarAddress);
    if (availableStroops === null) {
      throw new ApiError(
        503,
        "D5VAULT_BALANCE_UNAVAILABLE",
        "Could not verify D5Vault USDC collateral. Try the trade again shortly.",
      );
    }
    if (availableStroops >= requiredStroops) return;

    if (user.userId === takerUserId) {
      const shortfall = requiredStroops - availableStroops;
      throw new ApiError(
        400,
        "INSUFFICIENT_VAULT_COLLATERAL",
        `Your D5Vault USDC is short by $${stroopsToDollarsStr(shortfall)} for this fill. Deposit the shortfall and retry.`,
      );
    }
    throw new ApiError(
      503,
      "MAKER_VAULT_COLLATERAL_UNAVAILABLE",
      "The resting quote owner lacks enough USDC in D5Vault to settle. This order was not recorded; choose another quote or fund that account's D5Vault.",
    );
  }

  async settlePayouts(window: MarketWindow): Promise<void> {
    if (!isCryptoSymbol(window.symbol)) return;
    if (window.onchain_settle_status !== "confirmed") {
      console.warn(`[onchain] payout batch skipped: ${window.ticker} settle tx is not confirmed`);
      return;
    }
    const users = this.engine
      .getUsersWithUnpaidOnchainPositions(window.ticker)
      .filter((u) => isOnchainTraderAddress(u.stellarAddress) && u.accountKind !== "guest");
    if (users.length === 0) return;
    const windowId = toContractWindowId(window.series_ticker, window.open_ts_ms);
    const confirmed = await this.stellar.settlePayoutBatchOnchain(
      windowId,
      users.map((u) => u.stellarAddress),
    );
    if (!confirmed) {
      console.error(`[onchain] settle_payout_batch failed for ${windowId}`);
      return;
    }
    for (const user of users) {
      this.engine.recordPositionPayoutTx(user.userId, window.ticker, confirmed.hash);
      const vault = await this.stellar.readVaultBalance(user.stellarAddress);
      if (vault !== null) {
        this.engine.updateVaultState(user.userId, {
          vaultAvailableStroops: vault,
          lastVaultTx: confirmed.hash,
        });
      }
    }
    console.log(`[onchain] settle_payout_batch confirmed: ${confirmed.hash}`);
  }

  resolveSigner(user: UserAccount): AuthSigner | null {
    if (user.accountKind === "guest") return null;
    if (!isOnchainTraderAddress(user.stellarAddress)) return null;
    if (isClassicAddress(user.stellarAddress)) {
      const mm = this.mmKeypair();
      if (mm && mm.publicKey() === user.stellarAddress) {
        return { address: user.stellarAddress, classicSecret: mm.secret() };
      }
      return null;
    }
    if (isContractAddress(user.stellarAddress) && user.sessionKeySecretEnc) {
      return {
        address: user.stellarAddress,
        sessionSecretEnc: user.sessionKeySecretEnc,
        sessionPublicKey: user.sessionKeyPublic,
      };
    }
    return null;
  }

  private mmKeypair(): Keypair | null {
    if (!config.mmBotSecretKey.startsWith("S")) return null;
    try {
      return Keypair.fromSecret(config.mmBotSecretKey);
    } catch {
      return null;
    }
  }
}
