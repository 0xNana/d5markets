import type { MarketWindow } from "@d5markets/shared";
import { Keypair } from "@stellar/stellar-sdk";
import { config } from "../config.js";
import type { InternalOrder, MatchingEngine, UserAccount } from "./matching-engine.js";
import { isClassicAddress, isContractAddress, isOnchainTraderAddress } from "./session-crypto.js";
import type { AuthSigner, StellarClient } from "./stellar-client.js";

const CRYPTO_SYMBOLS = new Set(["BTC", "ETH", "SOL", "XLM"]);

export function toContractWindowId(seriesTicker: string, openTsMs: number): string {
  return `${seriesTicker.replace(/-/g, "")}_${Math.floor(openTsMs / 1000)}`.slice(0, 32);
}

export class OnchainSettlementService {
  constructor(
    private readonly engine: MatchingEngine,
    private readonly stellar: StellarClient,
  ) {}

  bindMarketMakerAddresses(): void {
    const mm = this.mmKeypair();
    if (!mm) return;
    for (const userId of ["usr_mm_quoter", "usr_mm_bot"] as const) {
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

  async ensureMarketMakerVaultInventory(): Promise<void> {
    const mm = this.mmKeypair();
    if (!mm || !config.vaultContractId.startsWith("C")) return;
    const vaultBal = (await this.stellar.readVaultBalance(mm.publicKey())) ?? 0n;
    if (vaultBal >= 50n * 10_000_000n) return;
    const walletBal = (await this.stellar.readTokenBalance(config.usdcSacContractId, mm.publicKey())) ?? 0n;
    if (walletBal < 50n * 10_000_000n) {
      const funded = await this.stellar.transferUsdcFromInventory({
        to: mm.publicKey(),
        amountStroops: 100n * 10_000_000n,
      });
      if (!funded) {
        console.warn("[onchain] MM Testnet USDC inventory transfer skipped or failed");
        return;
      }
    }
    const deposited = await this.stellar.depositVaultAsClassic({
      signer: mm,
      amountStroops: 50n * 10_000_000n,
    });
    if (deposited) {
      console.log(`[onchain] MM D5Vault deposit confirmed: ${deposited.hash}`);
    } else {
      console.warn("[onchain] MM D5Vault deposit failed; mint_pair will skip until the MM is funded");
    }
  }

  async mirrorFill(event: {
    window: MarketWindow;
    taker: InternalOrder;
    maker: InternalOrder;
    fillCenti: number;
    takerPriceCents: number;
    takerFeeStroops: bigint;
    makerRebateStroops: bigint;
    takerFillId: string;
    makerFillId: string;
  }): Promise<void> {
    const fillIds = [event.takerFillId, event.makerFillId];
    if (!CRYPTO_SYMBOLS.has(event.window.symbol)) {
      this.engine.recordFillOnchain(fillIds, { onchain_status: "skipped" });
      return;
    }
    if (event.window.onchain_open_status !== "confirmed") {
      console.warn(
        `[onchain] fill ${event.takerFillId} skipped: window ${event.window.ticker} is not confirmed on-chain`,
      );
      this.engine.recordFillOnchain(fillIds, { onchain_status: "skipped" });
      return;
    }

    const takerUser = this.engine.requireUser(event.taker.userId);
    const makerUser = this.engine.requireUser(event.maker.userId);
    const takerSigner = this.resolveSigner(takerUser);
    const makerSigner = this.resolveSigner(makerUser);
    if (!takerSigner || !makerSigner) {
      console.warn(
        `[onchain] fill ${event.takerFillId} skipped: both counterparties need a smart account session key or MM classic key`,
      );
      this.engine.recordFillOnchain(fillIds, { onchain_status: "skipped" });
      return;
    }

    const windowId = toContractWindowId(event.window.series_ticker, event.window.open_ts_ms);
    const complementaryBuy =
      event.taker.action === "buy" &&
      event.maker.action === "buy" &&
      event.taker.outcome !== event.maker.outcome;
    const secondaryTransfer =
      event.taker.outcome === event.maker.outcome && event.taker.action !== event.maker.action;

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
        if (!confirmed) {
          this.engine.recordFillOnchain(fillIds, {
            onchain_status: "failed",
            onchain_method: "mint_pair",
          });
          return;
        }
        this.engine.recordFillOnchain(fillIds, {
          onchain_tx: confirmed.hash,
          onchain_status: "confirmed",
          onchain_method: "mint_pair",
        });
        return;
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
        if (!confirmed) {
          this.engine.recordFillOnchain(fillIds, {
            onchain_status: "failed",
            onchain_method: "transfer_position",
          });
          return;
        }
        this.engine.recordFillOnchain(fillIds, {
          onchain_tx: confirmed.hash,
          onchain_status: "confirmed",
          onchain_method: "transfer_position",
        });
        return;
      }

      console.warn(
        `[onchain] fill ${event.takerFillId} skipped: complementary sells have no on-chain burn entrypoint`,
      );
      this.engine.recordFillOnchain(fillIds, { onchain_status: "skipped" });
    } catch (err) {
      console.error(`[onchain] fill ${event.takerFillId} mirror failed:`, (err as Error).message);
      this.engine.recordFillOnchain(fillIds, { onchain_status: "failed" });
    }
  }

  async settlePayouts(window: MarketWindow): Promise<void> {
    if (!CRYPTO_SYMBOLS.has(window.symbol)) return;
    if (window.onchain_settle_status !== "confirmed") {
      console.warn(`[onchain] payout batch skipped: ${window.ticker} settle tx is not confirmed`);
      return;
    }
    const users = this.engine
      .getUsersWithPositions(window.ticker)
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
      return { address: user.stellarAddress, sessionSecretEnc: user.sessionKeySecretEnc };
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
