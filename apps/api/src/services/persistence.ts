import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "@prisma/client";
import type { WebAuthnCredential } from "@simplewebauthn/server";
import type { MatchingEngine, EngineSnapshot } from "./matching-engine.js";
import {
  curveDumpFromPrisma,
  type CurveMarketService,
} from "./curve-market.js";
import {
  MAX_RECENT_FILLS,
  MAX_RECENT_TRADES,
  SYSTEM_BOT_USER_IDS,
} from "./matching-engine.js";
import type { StoredPasskey, WebAuthnService } from "./webauthn.js";
import { curvePoolsForPersist } from "./persistence-curve.js";
import { WriteTracker } from "./persistence-changes.js";

// Changes arriving within this window are written together.
const FLUSH_DELAY_MS = 1_000;
// Settled markets nobody used are deleted after this long.
const IDLE_WINDOW_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const PRUNE_INTERVAL_MS = 60 * 60 * 1000;
// Postgres defaults to 1GB of WAL, more than the whole 500MB volume.
const MAX_WAL_SIZE = "200MB";

const HISTORY_PRUNE_INTERVAL_MS = 60_000;
const SYSTEM_BOT_USER_ID_SET: ReadonlySet<string> = new Set(SYSTEM_BOT_USER_IDS);

export class PersistenceService {
  private flushTimer: NodeJS.Timeout | null = null;
  private flushing = false;
  private pending = false;
  private closed = false;
  private flushRetryDelayMs = 0;
  private readonly writes = new WriteTracker();
  private readonly expiredWindows = new Set<string>();
  private lastPruneMs = 0;
  private lastHistoryPruneAt = 0;

  constructor(private readonly prisma: PrismaClient) {}

  private curveMarket: CurveMarketService | null = null;

  setCurveMarket(curveMarket: CurveMarketService | null): void {
    this.curveMarket = curveMarket;
  }

  static async connect(databaseUrl: string): Promise<PersistenceService> {
    const adapter = new PrismaPg({ connectionString: databaseUrl });
    const prisma = new PrismaClient({ adapter });
    await prisma.$connect();
    await prisma.$queryRaw`SELECT 1`;
    try {
      await prisma.$executeRawUnsafe(`ALTER SYSTEM SET max_wal_size = '${MAX_WAL_SIZE}'`);
      await prisma.$executeRawUnsafe("SELECT pg_reload_conf()");
    } catch (err) {
      // Needs a superuser; the API still works without it.
      console.warn("[db] Could not cap max_wal_size:", err);
    }
    return new PersistenceService(prisma);
  }

  async isHealthy(): Promise<boolean> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return true;
    } catch {
      return false;
    }
  }

  async hydrate(engine: MatchingEngine, webauthn: WebAuthnService): Promise<void> {
    // Session bearer tokens are ephemeral and hash-only in memory. Revoke legacy
    // plaintext rows left by older versions before loading the remaining state.
    await this.prisma.session.deleteMany();
    // Resting bot quotes are needed after restart. Terminal bot orders are
    // synthetic churn and do not need durable history for the judge demo.
    const removedSystemBotOrders = await this.prisma.order.deleteMany({
      where: { userId: { in: [...SYSTEM_BOT_USER_IDS] }, status: { not: "resting" } },
    });
    if (removedSystemBotOrders.count > 0) {
      console.log(`[db] Pruned ${removedSystemBotOrders.count} terminal system-bot orders`);
    }
    const [
      users,
      credentials,
      apiKeys,
      windows,
      orders,
      fills,
      trades,
      positions,
      boosts,
      takes,
      likes,
      copies,
      curvePools,
      curvePositions,
    ] = await Promise.all([
      this.prisma.user.findMany(),
      this.prisma.webAuthnCredential.findMany(),
      this.prisma.apiKey.findMany(),
      this.prisma.marketWindow.findMany(),
      this.prisma.order.findMany(),
      this.prisma.fill.findMany({ orderBy: { tsMs: "desc" }, take: MAX_RECENT_FILLS }),
      this.prisma.trade.findMany({ orderBy: { tsMs: "desc" }, take: MAX_RECENT_TRADES }),
      this.prisma.position.findMany(),
      this.prisma.boostPosition.findMany(),
      this.prisma.socialTake.findMany({ orderBy: { createdAt: "desc" }, take: 200 }),
      this.prisma.takeLike.findMany(),
      this.prisma.takeCopy.findMany(),
      this.prisma.curvePool.findMany(),
      this.prisma.curvePosition.findMany(),
    ]);

    const snapshot: EngineSnapshot = {
      users: users.map((u) => ({
        userId: u.id,
        username: u.username,
        stellarAddress: u.stellarAddress,
        credentialId: u.credentialId,
        accountKind:
          u.accountKind === "smart-account" ||
          u.accountKind === "passkey" ||
          u.accountKind === "bot" ||
          u.accountKind === "guest"
            ? u.accountKind
            : u.credentialId
              ? "passkey"
              : "guest",
        sessionKeyPublic: u.sessionKeyPublic,
        sessionKeySecretEnc: u.sessionKeySecretEnc,
        lastVaultTx: u.lastVaultTx,
        vaultAvailableStroops: u.vaultAvailableStroops,
        avatarSeed: u.avatarSeed,
        cashStroops: u.cashStroops,
        heldStroops: u.heldStroops,
        tradeCreditStroops: u.tradeCreditStroops,
        elo: u.elo,
        wins: u.wins,
        losses: u.losses,
        settledCount: u.settledCount,
        volumeDollars: u.volumeDollars,
        realizedPnlStroops: u.realizedPnlStroops,
        takerVolume30dDollars: u.takerVolume30dDollars,
        makerContracts30d: u.makerContracts30d,
        rewardPoints: u.rewardPoints,
        createdTsMs: u.createdAt.getTime(),
        faucetWindowStartMs: Number(u.faucetWindowStartMs),
        faucetWindowCount: u.faucetWindowCount,
        faucetDayKey: u.faucetDayKey,
        faucetDayDollars: u.faucetDayDollars,
      })),
      apiKeys: apiKeys.map((k) => ({
        keyId: k.id,
        keyHash: k.keyHash,
        prefix: k.prefix,
        userId: k.userId,
        name: k.name,
        permissions: k.permissions.filter((p): p is "read" | "trade" => p === "read" || p === "trade"),
        mode: k.mode === "test" ? "test" : "live",
        maxOrderDollars: k.maxOrderDollars,
        createdTsMs: k.createdAt.getTime(),
      })),
      windows: windows.map((w) => ({
        ticker: w.ticker,
        series_ticker: w.seriesTicker,
        symbol: w.symbol,
        category: w.category as EngineSnapshot["windows"][number]["category"],
        cadence_secs: w.cadenceSecs as EngineSnapshot["windows"][number]["cadence_secs"],
        status: w.status as EngineSnapshot["windows"][number]["status"],
        open_ts_ms: Number(w.openTsMs),
        close_ts_ms: Number(w.closeTsMs),
        price_to_beat: w.priceToBeat,
        final_price: w.finalPrice,
        current_price: w.currentPrice,
        winner: (w.winner as "up" | "down" | null) ?? null,
        unchanged: w.unchanged,
        up_bid: null,
        up_bid_size: null,
        up_ask: null,
        up_ask_size: null,
        down_bid: null,
        down_bid_size: null,
        down_ask: null,
        down_ask_size: null,
        volume_contracts: w.volumeContracts,
        tick_size: "0.01",
        onchain_open_tx: w.onchainOpenTx,
        onchain_settle_tx: w.onchainSettleTx,
        onchain_open_status: w.onchainOpenStatus as EngineSnapshot["windows"][number]["onchain_open_status"],
        onchain_settle_status:
          w.onchainSettleStatus as EngineSnapshot["windows"][number]["onchain_settle_status"],
        strike_source:
          w.strikeSource === "oracle-guard" || w.strikeSource === "local-twap-fallback"
            ? w.strikeSource
            : null,
        settlement_source:
          w.settlementSource === "oracle-guard" || w.settlementSource === "local-twap-fallback"
            ? w.settlementSource
            : null,
      })),
      orders: orders.map((o) => ({
        orderId: o.id,
        clientOrderId: o.clientOrderId,
        userId: o.userId,
        marketTicker: o.marketTicker,
        outcome: o.outcome as "up" | "down",
        action: o.action as "buy" | "sell",
        priceCents: o.priceCents,
        timeInForce: o.timeInForce as "good_till_canceled" | "immediate_or_cancel",
        postOnly: o.postOnly,
        status: o.status as "resting" | "executed" | "canceled",
        countCenti: o.countCenti,
        fillCenti: o.fillCenti,
        remainingCenti: o.remainingCenti,
        fillNotionalStroops: o.fillNotionalStroops,
        feesPaidStroops: o.feesPaidStroops,
        heldStroops: o.heldStroops,
        heldVaultStroops: o.heldVaultStroops,
        vaultBacked: o.vaultBacked,
        heldContractsCenti: o.heldContractsCenti,
        createdTsMs: o.createdAt.getTime(),
        updatedTsMs: o.updatedAt.getTime(),
        seq: o.seq,
        isApiOrder: o.isApiOrder,
      })),
      fills: fills.map((f) => ({
        fill_id: f.id,
        order_id: f.orderId,
        market_ticker: f.marketTicker,
        outcome: f.outcome as "up" | "down",
        action: f.action as "buy" | "sell",
        is_taker: f.isTaker,
        price: f.price,
        count: f.count,
        fee: f.fee,
        rebate: f.rebate,
        post_position: f.postPosition,
        ts_ms: Number(f.tsMs),
        onchain_tx: f.onchainTx,
        onchain_status:
          f.onchainStatus === "pending" ||
          f.onchainStatus === "confirmed" ||
          f.onchainStatus === "failed" ||
          f.onchainStatus === "skipped"
            ? f.onchainStatus
            : "skipped",
        onchain_method:
          f.onchainMethod === "mint_pair" || f.onchainMethod === "transfer_position"
            ? f.onchainMethod
            : null,
      })),
      trades: trades.map((t) => ({
        trade_id: t.id,
        market_ticker: t.marketTicker,
        outcome: t.outcome as "up" | "down",
        price: t.price,
        count: t.count,
        taker_side: t.takerSide as "up" | "down",
        ts_ms: Number(t.tsMs),
        is_demo: Boolean(t.isDemo) || t.id.startsWith("tr_demo_"),
      })),
      positions: positions.map((p) => ({
        userId: p.userId,
        marketTicker: p.marketTicker,
        seriesTicker: p.seriesTicker,
        upCenti: p.upCenti,
        downCenti: p.downCenti,
        upCostStroops: p.upCostStroops,
        downCostStroops: p.downCostStroops,
        realizedPnlStroops: p.realizedPnlStroops,
        settledPayoutStroops: p.settledPayoutStroops,
        claimed: p.claimed,
        onchainPayoutTx: p.onchainPayoutTx,
        onchainBacked: p.onchainBacked,
      })),
      boosts: boosts.map((b) => ({
        boostId: b.id,
        clientOrderId: b.clientOrderId,
        userId: b.userId,
        marketTicker: b.marketTicker,
        outcome: b.outcome as "up" | "down",
        stakeStroops: b.stakeStroops,
        betCostStroops: b.betCostStroops,
        maxPayoutStroops: b.maxPayoutStroops,
        multiplier: b.multiplier,
        strikePrice: b.strikePrice,
        priceToBeat: b.priceToBeat,
        stepDollars: b.stepDollars,
        ratePerStepDollars: b.ratePerStepDollars,
        status: b.status as "open" | "settled" | "cashed_out",
        payoutStroops: b.payoutStroops,
        createdTsMs: Number(b.createdTsMs),
        closeTsMs: Number(b.closeTsMs),
      })),
      takes: takes.map((t) => {
        const user = users.find((u) => u.id === t.userId);
        return {
          take_id: t.id,
          user_id: t.userId,
          username: user?.username ?? "unknown",
          avatar_seed: user?.avatarSeed ?? "",
          elo: user?.elo ?? 100,
          elo_tier: "",
          market_ticker: t.marketTicker,
          series_ticker: t.seriesTicker,
          outcome: t.outcome as "up" | "down",
          amount: t.amount,
          entry_price: t.entryPrice,
          is_hot_take: t.isHotTake,
          body: t.body,
          gif_url: t.gifUrl,
          likes_count: t.likesCount,
          copies_count: t.copiesCount,
          created_ts_ms: t.createdAt.getTime(),
          is_demo: Boolean(t.isDemo) || t.id.startsWith("tk_demo_"),
        };
      }),
      takeLikes: likes.map((l) => `${l.takeId}:${l.userId}`),
      takeCopies: copies.map((c) => `${c.takeId}:${c.userId}`),
    };

    engine.loadSnapshot(snapshot);
    const knownWindowTickers = new Set(windows.map((window) => window.ticker));
    const hydratedPools = curvePools.filter((pool) =>
      knownWindowTickers.has(pool.marketTicker),
    );
    const skippedOrphanPools = curvePools.length - hydratedPools.length;
    if (skippedOrphanPools > 0) {
      console.warn(
        `[db] Skipped ${skippedOrphanPools} curve pool(s) with no matching MarketWindow row`,
      );
    }
    this.curveMarket?.load(
      curveDumpFromPrisma({
        pools: hydratedPools,
        positions: curvePositions.filter((position) =>
          knownWindowTickers.has(position.marketTicker),
        ),
      }),
    );
    const releasedHolds = engine.releaseUntradableOrderHolds();
    if (releasedHolds > 0) {
      console.warn(`[db] Released ${releasedHolds} stale resting order hold(s) after hydrate`);
    }

    const stored: StoredPasskey[] = credentials.map((c) => ({
      userId: c.userId,
      credential: {
        id: c.credentialId,
        publicKey: new Uint8Array(c.publicKey),
        counter: c.counter,
        transports: c.transports as WebAuthnCredential["transports"],
      },
      ...(c.walletContractId &&
      c.birthWasmHash &&
      c.creationTransactionHash &&
      c.creationLedger &&
      c.birthConstructorArgsHash
        ? {
            walletProvenance: {
              contractId: c.walletContractId,
              birthWasmHash: c.birthWasmHash,
              creationTransactionHash: c.creationTransactionHash,
              creationLedger: c.creationLedger,
              birthConstructorArgsHash: c.birthConstructorArgsHash,
            },
          }
        : {}),
    }));
    webauthn.loadCredentials(stored);

    console.log(
      `[db] Hydrated ${users.length} users, ${credentials.length} passkeys, ${windows.length} windows, ${orders.length} orders`,
    );
  }

  scheduleFlush(engine: MatchingEngine, webauthn: WebAuthnService): void {
    if (this.closed) return;
    this.pending = true;
    if (this.flushing || this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flush(engine, webauthn);
    }, Math.max(FLUSH_DELAY_MS, this.flushRetryDelayMs));
  }

  async flush(engine: MatchingEngine, webauthn: WebAuthnService): Promise<void> {
    if (this.closed) return;
    if (this.flushing) {
      this.pending = true;
      return;
    }
    this.flushing = true;
    this.pending = false;
    try {
      if (Date.now() - this.lastPruneMs >= PRUNE_INTERVAL_MS) {
        this.lastPruneMs = Date.now();
        const expired = engine.pruneIdleWindows(
          Date.now() - IDLE_WINDOW_RETENTION_MS,
          this.curveMarket?.windowsWithPositions() ?? new Set(),
        );
        this.curveMarket?.removePools(expired);
        for (const ticker of expired) this.expiredWindows.add(ticker);
      }
      const expired = [...this.expiredWindows];
      const writes = this.writes.begin();
      const snapshot = engine.dumpSnapshot();
      const credentials = webauthn.dumpCredentials();
      const shouldPruneHistory = Date.now() - this.lastHistoryPruneAt >= HISTORY_PRUNE_INTERVAL_MS;
      await this.prisma.$transaction(async (tx) => {
        if (expired.length > 0) {
          const where = { marketTicker: { in: expired } };
          await tx.order.deleteMany({ where });
          await tx.trade.deleteMany({ where });
          await tx.curvePool.deleteMany({ where });
          await tx.marketWindow.deleteMany({ where: { ticker: { in: expired } } });
        }

        for (const user of snapshot.users) {
          if (!writes.changed(`user:${user.userId}`, user)) continue;
          await tx.user.upsert({
            where: { id: user.userId },
            create: {
              id: user.userId,
              username: user.username,
              stellarAddress: user.stellarAddress,
              credentialId: user.credentialId,
              accountKind: user.accountKind,
              sessionKeyPublic: user.sessionKeyPublic,
              sessionKeySecretEnc: user.sessionKeySecretEnc,
              lastVaultTx: user.lastVaultTx,
              vaultAvailableStroops: user.vaultAvailableStroops,
              avatarSeed: user.avatarSeed,
              cashStroops: user.cashStroops,
              heldStroops: user.heldStroops,
              tradeCreditStroops: user.tradeCreditStroops,
              elo: user.elo,
              wins: user.wins,
              losses: user.losses,
              settledCount: user.settledCount,
              volumeDollars: user.volumeDollars,
              realizedPnlStroops: user.realizedPnlStroops,
              takerVolume30dDollars: user.takerVolume30dDollars,
              makerContracts30d: user.makerContracts30d,
              rewardPoints: user.rewardPoints,
              faucetWindowStartMs: BigInt(user.faucetWindowStartMs),
              faucetWindowCount: user.faucetWindowCount,
              faucetDayKey: user.faucetDayKey,
              faucetDayDollars: user.faucetDayDollars,
              createdAt: new Date(user.createdTsMs),
            },
            update: {
              username: user.username,
              stellarAddress: user.stellarAddress,
              credentialId: user.credentialId,
              accountKind: user.accountKind,
              sessionKeyPublic: user.sessionKeyPublic,
              sessionKeySecretEnc: user.sessionKeySecretEnc,
              lastVaultTx: user.lastVaultTx,
              vaultAvailableStroops: user.vaultAvailableStroops,
              avatarSeed: user.avatarSeed,
              cashStroops: user.cashStroops,
              heldStroops: user.heldStroops,
              tradeCreditStroops: user.tradeCreditStroops,
              elo: user.elo,
              wins: user.wins,
              losses: user.losses,
              settledCount: user.settledCount,
              volumeDollars: user.volumeDollars,
              realizedPnlStroops: user.realizedPnlStroops,
              takerVolume30dDollars: user.takerVolume30dDollars,
              makerContracts30d: user.makerContracts30d,
              rewardPoints: user.rewardPoints,
              faucetWindowStartMs: BigInt(user.faucetWindowStartMs),
              faucetWindowCount: user.faucetWindowCount,
              faucetDayKey: user.faucetDayKey,
              faucetDayDollars: user.faucetDayDollars,
            },
          });
        }

        for (const cred of credentials) {
          if (!writes.changed(`cred:${cred.credential.id}`, {
            ...cred,
            publicKey: Buffer.from(cred.credential.publicKey),
          })) continue;
          await tx.webAuthnCredential.upsert({
            where: { credentialId: cred.credential.id },
            create: {
              credentialId: cred.credential.id,
              userId: cred.userId,
              publicKey: Buffer.from(cred.credential.publicKey),
              counter: cred.credential.counter,
              transports: cred.credential.transports ?? [],
              walletContractId: cred.walletProvenance?.contractId ?? null,
              birthWasmHash: cred.walletProvenance?.birthWasmHash ?? null,
              creationTransactionHash: cred.walletProvenance?.creationTransactionHash ?? null,
              creationLedger: cred.walletProvenance?.creationLedger ?? null,
              birthConstructorArgsHash: cred.walletProvenance?.birthConstructorArgsHash ?? null,
            },
            update: {
              userId: cred.userId,
              publicKey: Buffer.from(cred.credential.publicKey),
              counter: cred.credential.counter,
              transports: cred.credential.transports ?? [],
              walletContractId: cred.walletProvenance?.contractId ?? null,
              birthWasmHash: cred.walletProvenance?.birthWasmHash ?? null,
              creationTransactionHash: cred.walletProvenance?.creationTransactionHash ?? null,
              creationLedger: cred.walletProvenance?.creationLedger ?? null,
              birthConstructorArgsHash: cred.walletProvenance?.birthConstructorArgsHash ?? null,
            },
          });
        }

        // Session credentials are intentionally never persisted. This also
        // cleans up any stale rows written by a previous application version.
        await tx.session.deleteMany();

        for (const key of snapshot.apiKeys) {
          if (!writes.changed(`key:${key.keyId}`, key)) continue;
          await tx.apiKey.upsert({
            where: { id: key.keyId },
            create: {
              id: key.keyId,
              keyHash: key.keyHash,
              prefix: key.prefix,
              userId: key.userId,
              name: key.name,
              permissions: key.permissions,
              mode: key.mode,
              maxOrderDollars: key.maxOrderDollars,
              createdAt: new Date(key.createdTsMs),
            },
            update: {
              name: key.name,
              permissions: key.permissions,
              mode: key.mode,
              maxOrderDollars: key.maxOrderDollars,
            },
          });
        }

        for (const win of snapshot.windows) {
          // Order book quotes are not stored, so they must not count as a change.
          const {
            up_bid, up_bid_size, up_ask, up_ask_size,
            down_bid, down_bid_size, down_ask, down_ask_size,
            ...stored
          } = win;
          if (!writes.changed(`window:${win.ticker}`, stored)) continue;
          await tx.marketWindow.upsert({
            where: { ticker: win.ticker },
            create: {
              ticker: win.ticker,
              seriesTicker: win.series_ticker,
              symbol: win.symbol,
              category: win.category,
              cadenceSecs: win.cadence_secs,
              status: win.status,
              openTsMs: BigInt(win.open_ts_ms),
              closeTsMs: BigInt(win.close_ts_ms),
              priceToBeat: win.price_to_beat,
              finalPrice: win.final_price,
              currentPrice: win.current_price,
              winner: win.winner,
              unchanged: win.unchanged,
              volumeContracts: win.volume_contracts,
              onchainOpenTx: win.onchain_open_tx,
              onchainSettleTx: win.onchain_settle_tx,
              onchainOpenStatus: win.onchain_open_status,
              onchainSettleStatus: win.onchain_settle_status,
              strikeSource: win.strike_source,
              settlementSource: win.settlement_source,
            },
            update: {
              status: win.status,
              priceToBeat: win.price_to_beat,
              finalPrice: win.final_price,
              currentPrice: win.current_price,
              winner: win.winner,
              unchanged: win.unchanged,
              volumeContracts: win.volume_contracts,
              onchainOpenTx: win.onchain_open_tx,
              onchainSettleTx: win.onchain_settle_tx,
              onchainOpenStatus: win.onchain_open_status,
              onchainSettleStatus: win.onchain_settle_status,
              strikeSource: win.strike_source,
              settlementSource: win.settlement_source,
            },
          });
        }

        const durableOrders = snapshot.orders.filter(
          (order) => !SYSTEM_BOT_USER_ID_SET.has(order.userId) || order.status === "resting",
        );
        const persistedOrders = durableOrders.filter((order) =>
          writes.changed(`order:${order.orderId}`, order),
        );
        const orderBatchSize = 250;
        for (let start = 0; start < persistedOrders.length; start += orderBatchSize) {
          const batch = persistedOrders.slice(start, start + orderBatchSize);
          const values = Prisma.join(
            batch.map((order) => Prisma.sql`(
              ${order.orderId},
              ${order.clientOrderId},
              ${order.userId},
              ${order.marketTicker},
              ${order.outcome},
              ${order.action},
              ${order.priceCents},
              ${order.timeInForce},
              ${order.postOnly},
              ${order.status},
              ${order.countCenti},
              ${order.fillCenti},
              ${order.remainingCenti},
              ${order.fillNotionalStroops},
              ${order.feesPaidStroops},
              ${order.heldStroops},
              ${order.heldVaultStroops},
              ${order.vaultBacked},
              ${order.heldContractsCenti},
              ${order.seq},
              ${order.isApiOrder},
              ${new Date(order.createdTsMs)},
              ${new Date(order.updatedTsMs)}
            )`),
          );
          await tx.$executeRaw(Prisma.sql`
            INSERT INTO "Order" AS current_order (
              "id", "clientOrderId", "userId", "marketTicker", "outcome", "action",
              "priceCents", "timeInForce", "postOnly", "status", "countCenti", "fillCenti",
              "remainingCenti", "fillNotionalStroops", "feesPaidStroops", "heldStroops",
              "heldVaultStroops", "vaultBacked", "heldContractsCenti", "seq", "isApiOrder",
              "createdAt", "updatedAt"
            ) VALUES ${values}
            ON CONFLICT ("id") DO UPDATE SET
              "status" = EXCLUDED."status",
              "fillCenti" = EXCLUDED."fillCenti",
              "remainingCenti" = EXCLUDED."remainingCenti",
              "fillNotionalStroops" = EXCLUDED."fillNotionalStroops",
              "feesPaidStroops" = EXCLUDED."feesPaidStroops",
              "heldStroops" = EXCLUDED."heldStroops",
              "heldVaultStroops" = EXCLUDED."heldVaultStroops",
              "vaultBacked" = EXCLUDED."vaultBacked",
              "heldContractsCenti" = EXCLUDED."heldContractsCenti",
              "updatedAt" = EXCLUDED."updatedAt"
            WHERE current_order."status" IS DISTINCT FROM EXCLUDED."status"
              OR current_order."fillCenti" IS DISTINCT FROM EXCLUDED."fillCenti"
              OR current_order."remainingCenti" IS DISTINCT FROM EXCLUDED."remainingCenti"
              OR current_order."fillNotionalStroops" IS DISTINCT FROM EXCLUDED."fillNotionalStroops"
              OR current_order."feesPaidStroops" IS DISTINCT FROM EXCLUDED."feesPaidStroops"
              OR current_order."heldStroops" IS DISTINCT FROM EXCLUDED."heldStroops"
              OR current_order."heldVaultStroops" IS DISTINCT FROM EXCLUDED."heldVaultStroops"
              OR current_order."vaultBacked" IS DISTINCT FROM EXCLUDED."vaultBacked"
              OR current_order."heldContractsCenti" IS DISTINCT FROM EXCLUDED."heldContractsCenti"
              OR current_order."updatedAt" IS DISTINCT FROM EXCLUDED."updatedAt"
          `);
        }

        // Finished bot orders are never upserted, so remove the row saved while
        // they were resting. Otherwise it stays "resting" and reloads on restart.
        await tx.order.deleteMany({
          where: {
            userId: { in: [...SYSTEM_BOT_USER_IDS] },
            id: {
              notIn: durableOrders
                .filter((order) => SYSTEM_BOT_USER_ID_SET.has(order.userId))
                .map((order) => order.orderId),
            },
          },
        });

        const ordersById = new Map(snapshot.orders.map((order) => [order.orderId, order]));
        const persistedOrderIds = new Set(durableOrders.map((order) => order.orderId));
        const persistedFills = snapshot.fills.flatMap((fill) => {
          const order = ordersById.get(fill.order_id);
          return order &&
            persistedOrderIds.has(order.orderId) &&
            writes.changed(`fill:${fill.fill_id}`, fill)
            ? [{ fill, userId: order.userId }]
            : [];
        });
        const fillBatchSize = 100;
        for (let start = 0; start < persistedFills.length; start += fillBatchSize) {
          const batch = persistedFills.slice(start, start + fillBatchSize);
          const values = Prisma.join(
            batch.map(({ fill, userId }) => Prisma.sql`(
              ${fill.fill_id},
              ${fill.order_id},
              ${userId},
              ${fill.market_ticker},
              ${fill.outcome},
              ${fill.action},
              ${fill.is_taker},
              ${fill.price},
              ${fill.count},
              ${fill.fee},
              ${fill.rebate},
              ${fill.post_position},
              ${BigInt(fill.ts_ms)},
              ${fill.onchain_tx},
              ${fill.onchain_status},
              ${fill.onchain_method}
            )`),
          );
          await tx.$executeRaw(Prisma.sql`
            INSERT INTO "Fill" AS current_fill (
              "id", "orderId", "userId", "marketTicker", "outcome", "action", "isTaker",
              "price", "count", "fee", "rebate", "postPosition", "tsMs", "onchainTx",
              "onchainStatus", "onchainMethod"
            ) VALUES ${values}
            ON CONFLICT ("id") DO UPDATE SET
              "onchainTx" = EXCLUDED."onchainTx",
              "onchainStatus" = EXCLUDED."onchainStatus",
              "onchainMethod" = EXCLUDED."onchainMethod"
            WHERE current_fill."onchainTx" IS DISTINCT FROM EXCLUDED."onchainTx"
              OR current_fill."onchainStatus" IS DISTINCT FROM EXCLUDED."onchainStatus"
              OR current_fill."onchainMethod" IS DISTINCT FROM EXCLUDED."onchainMethod"
          `);
        }

        const newTrades = snapshot.trades.filter((trade) =>
          writes.changed(`trade:${trade.trade_id}`, trade),
        );
        if (newTrades.length > 0) {
          // Trade rows are immutable; skip duplicates instead of rewriting the full in-memory feed.
          await tx.trade.createMany({
            data: newTrades.map((trade) => ({
              id: trade.trade_id,
              marketTicker: trade.market_ticker,
              outcome: trade.outcome,
              price: trade.price,
              count: trade.count,
              takerSide: trade.taker_side,
              tsMs: BigInt(trade.ts_ms),
              isDemo: Boolean(trade.is_demo),
            })),
            skipDuplicates: true,
          });
        }

        for (const pos of snapshot.positions) {
          if (!writes.changed(`position:${pos.userId}:${pos.marketTicker}`, pos)) continue;
          await tx.position.upsert({
            where: {
              userId_marketTicker: { userId: pos.userId, marketTicker: pos.marketTicker },
            },
            create: {
              userId: pos.userId,
              marketTicker: pos.marketTicker,
              seriesTicker: pos.seriesTicker,
              upCenti: pos.upCenti,
              downCenti: pos.downCenti,
              upCostStroops: pos.upCostStroops,
              downCostStroops: pos.downCostStroops,
              realizedPnlStroops: pos.realizedPnlStroops,
              settledPayoutStroops: pos.settledPayoutStroops,
              claimed: pos.claimed,
              onchainPayoutTx: pos.onchainPayoutTx,
              onchainBacked: pos.onchainBacked,
            },
            update: {
              upCenti: pos.upCenti,
              downCenti: pos.downCenti,
              upCostStroops: pos.upCostStroops,
              downCostStroops: pos.downCostStroops,
              realizedPnlStroops: pos.realizedPnlStroops,
              settledPayoutStroops: pos.settledPayoutStroops,
              claimed: pos.claimed,
              onchainPayoutTx: pos.onchainPayoutTx,
              onchainBacked: pos.onchainBacked,
            },
          });
        }

        for (const boost of snapshot.boosts) {
          if (!writes.changed(`boost:${boost.boostId}`, boost)) continue;
          await tx.boostPosition.upsert({
            where: { id: boost.boostId },
            create: {
              id: boost.boostId,
              clientOrderId: boost.clientOrderId,
              userId: boost.userId,
              marketTicker: boost.marketTicker,
              outcome: boost.outcome,
              stakeStroops: boost.stakeStroops,
              betCostStroops: boost.betCostStroops,
              maxPayoutStroops: boost.maxPayoutStroops,
              multiplier: boost.multiplier,
              strikePrice: boost.strikePrice,
              priceToBeat: boost.priceToBeat,
              stepDollars: boost.stepDollars,
              ratePerStepDollars: boost.ratePerStepDollars,
              status: boost.status,
              payoutStroops: boost.payoutStroops,
              createdTsMs: BigInt(boost.createdTsMs),
              closeTsMs: BigInt(boost.closeTsMs),
            },
            update: {
              status: boost.status,
              payoutStroops: boost.payoutStroops,
            },
          });
        }

        for (const take of snapshot.takes) {
          if (!writes.changed(`take:${take.take_id}`, take)) continue;
          await tx.socialTake.upsert({
            where: { id: take.take_id },
            create: {
              id: take.take_id,
              userId: take.user_id,
              marketTicker: take.market_ticker,
              seriesTicker: take.series_ticker,
              outcome: take.outcome,
              amount: take.amount,
              entryPrice: take.entry_price,
              isHotTake: take.is_hot_take,
              body: take.body,
              gifUrl: take.gif_url,
              likesCount: take.likes_count,
              copiesCount: take.copies_count,
              isDemo: Boolean(take.is_demo),
              createdAt: new Date(take.created_ts_ms),
            },
            update: {
              likesCount: take.likes_count,
              copiesCount: take.copies_count,
              isDemo: Boolean(take.is_demo),
            },
          });
        }

        for (const like of snapshot.takeLikes) {
          const [takeId, userId] = like.split(":");
          if (!takeId || !userId) continue;
          if (!writes.changed(`like:${like}`, like)) continue;
          await tx.takeLike.upsert({
            where: { takeId_userId: { takeId, userId } },
            create: { takeId, userId },
            update: {},
          });
        }

        for (const copy of snapshot.takeCopies ?? []) {
          const [takeId, userId] = copy.split(":");
          if (!takeId || !userId) continue;
          if (!writes.changed(`copy:${copy}`, copy)) continue;
          await tx.takeCopy.upsert({
            where: { takeId_userId: { takeId, userId } },
            create: { takeId, userId },
            update: {},
          });
        }

        const curveDump = this.curveMarket?.dump();
        if (curveDump) {
          const windowTickers = new Set(snapshot.windows.map((win) => win.ticker));
          const pools = curvePoolsForPersist(curveDump.pools, windowTickers);
          for (const pool of pools) {
            if (!writes.changed(`pool:${pool.marketTicker}`, pool)) continue;
            await tx.curvePool.upsert({
              where: { marketTicker: pool.marketTicker },
              create: {
                marketTicker: pool.marketTicker,
                seriesTicker: pool.seriesTicker,
                openPrice: pool.openPrice,
                liquidityB: pool.liquidityB,
                quantities: pool.quantities,
                consensusWeights: pool.consensusWeights,
              },
              update: {
                openPrice: pool.openPrice,
                liquidityB: pool.liquidityB,
                quantities: pool.quantities,
                consensusWeights: pool.consensusWeights,
              },
            });
          }
          for (const position of curveDump.positions) {
            if (!writes.changed(`curve:${position.positionId}`, position)) continue;
            await tx.curvePosition.upsert({
              where: { id: position.positionId },
              create: {
                id: position.positionId,
                clientOrderId: position.clientOrderId,
                userId: position.userId,
                marketTicker: position.marketTicker,
                seriesTicker: position.seriesTicker,
                meanPrice: position.meanPrice,
                sigmaPrice: position.sigmaPrice,
                stakeStroops: position.stakeStroops,
                maxPayoutStroops: position.maxPayoutStroops,
                multiplier: position.multiplier,
                shares: position.shares,
                weights: position.weights,
                status: position.status,
                payoutStroops: position.payoutStroops,
                realizedPnlStroops: position.realizedPnlStroops,
                settlementPrice: position.settlementPrice,
                settlementSource: position.settlementSource,
                winningBucket: position.winningBucket,
                vaultBacked: position.vaultBacked,
                createdTsMs: BigInt(position.createdTsMs),
                closeTsMs: BigInt(position.closeTsMs),
              },
              update: {
                status: position.status,
                payoutStroops: position.payoutStroops,
                realizedPnlStroops: position.realizedPnlStroops,
                settlementPrice: position.settlementPrice,
                settlementSource: position.settlementSource,
                winningBucket: position.winningBucket,
              },
            });
          }
        }

        if (shouldPruneHistory) {
          // Keep persisted history at the same bounds exposed by the matching engine.
          await tx.$executeRaw(Prisma.sql`
            DELETE FROM "Fill"
            WHERE "id" IN (
              SELECT "id" FROM "Fill"
              ORDER BY "tsMs" DESC, "id" DESC
              OFFSET ${MAX_RECENT_FILLS}
            )
          `);
          await tx.$executeRaw(Prisma.sql`
            DELETE FROM "Trade"
            WHERE "id" IN (
              SELECT "id" FROM "Trade"
              ORDER BY "tsMs" DESC, "id" DESC
              OFFSET ${MAX_RECENT_TRADES}
            )
          `);
        }
      }, { maxWait: 10_000, timeout: 30_000 });
      writes.commit();
      for (const ticker of expired) this.expiredWindows.delete(ticker);
      if (shouldPruneHistory) this.lastHistoryPruneAt = Date.now();
      this.flushRetryDelayMs = 0;
    } catch (err) {
      this.writes.reset();
      console.error("[db] Persist flush failed:", err);
      this.pending = true;
      this.flushRetryDelayMs = this.flushRetryDelayMs === 0
        ? 1_000
        : Math.min(this.flushRetryDelayMs * 2, 30_000);
    } finally {
      this.flushing = false;
      if (this.pending && !this.closed) {
        this.scheduleFlush(engine, webauthn);
      }
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.flushTimer) clearTimeout(this.flushTimer);
    await this.prisma.$disconnect();
  }
}
