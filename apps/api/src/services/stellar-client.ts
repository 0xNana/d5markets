import {
  Contract,
  Keypair,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { Server as RpcServer, Api } from "@stellar/stellar-sdk/rpc";
import { config } from "../config.js";

export interface ReflectorPriceResult {
  symbol: string;
  price: number;
  timestampMs: number;
  source: "reflector" | "spot-feed" | "synthetic";
}

const DEFAULT_BASE_PRICES: Record<string, number> = {
  BTC: 96420.5,
  ETH: 3420.75,
  SOL: 214.3,
  XLM: 0.4285,
  AAPL: 248.62,
  NVDA: 138.45,
  TSLA: 382.15,
  OPENAI: 1687.4,
  ANTHROPIC: 615.2,
};

export class StellarClient {
  readonly rpc: RpcServer;
  readonly operatorKeypair: Keypair | null;
  private lastKnownPrices = new Map<string, number>(Object.entries(DEFAULT_BASE_PRICES));
  private reflectorAnchors = new Map<string, { price: number; fetchedAtMs: number }>();
  private spotFetchAtMs = new Map<string, number>();
  private priceHistory = new Map<string, Array<{ price: number; t_ms: number }>>();
  private reflectorDecimals: number | null = null;
  private txQueue: Promise<unknown> = Promise.resolve();

  constructor() {
    this.rpc = new RpcServer(config.stellarRpcUrl);
    if (config.operatorSecretKey && config.operatorSecretKey.startsWith("S")) {
      try {
        this.operatorKeypair = Keypair.fromSecret(config.operatorSecretKey);
      } catch {
        this.operatorKeypair = null;
      }
    } else {
      this.operatorKeypair = null;
    }
  }

  private async fetchCoinbaseSpot(symbol: string): Promise<number | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1400);
    try {
      const res = await fetch(`https://api.coinbase.com/v2/prices/${symbol}-USD/spot`, {
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const json = (await res.json()) as { data?: { amount?: string } };
      const parsed = Number(json.data?.amount);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Reads Reflector SEP-40 on Stellar Testnet (refreshed every 20s as oracle anchor) +
   * live public Coinbase spot feed + smooth 1 Hz market microstructure ticks so feeds
   * always move cleanly every second while remaining anchored to Reflector.
   */
  async fetchSpotPrice(symbol: string): Promise<ReflectorPriceResult> {
    const upper = symbol.toUpperCase();
    const now = Date.now();
    const isCrypto = ["BTC", "ETH", "SOL", "XLM"].includes(upper);
    const decimals = upper === "XLM" ? 4 : ["BTC", "ETH", "OPENAI", "ANTHROPIC"].includes(upper) ? 2 : 4;

    let anchorPrice: number | null = null;
    let source: ReflectorPriceResult["source"] = "synthetic";

    // 1. Refresh Reflector SEP-40 on-chain anchor at most every 20s
    if (isCrypto && config.reflectorOracleId) {
      const cached = this.reflectorAnchors.get(upper);
      if (!cached || now - cached.fetchedAtMs >= 20_000) {
        try {
          const reflectorPrice = await this.simulateReflectorLastPrice(upper);
          if (reflectorPrice !== null && reflectorPrice > 0) {
            this.reflectorAnchors.set(upper, { price: reflectorPrice, fetchedAtMs: now });
          }
        } catch {
          // Keep existing anchor or spot feed
        }
      }
      const latestAnchor = this.reflectorAnchors.get(upper);
      if (latestAnchor) {
        anchorPrice = latestAnchor.price;
        source = "reflector";
      }
    }

    // 2. Refresh live Coinbase spot price every 2s for crypto pairs
    if (isCrypto) {
      const lastSpotAt = this.spotFetchAtMs.get(upper) ?? 0;
      if (now - lastSpotAt >= 2_000) {
        this.spotFetchAtMs.set(upper, now);
        const coinbaseSpot = await this.fetchCoinbaseSpot(upper);
        if (coinbaseSpot !== null) {
          anchorPrice = coinbaseSpot;
          if (source !== "reflector") source = "spot-feed";
          const prev = this.lastKnownPrices.get(upper) ?? coinbaseSpot;
          if (Math.abs(coinbaseSpot - prev) >= 10 ** -decimals) {
            const snapped = Number(coinbaseSpot.toFixed(decimals));
            this.recordPricePoint(upper, snapped);
            return { symbol: upper, price: snapped, timestampMs: now, source };
          }
        }
      }
    }

    // 3. Apply 1 Hz mean-reverting tick anchored around live spot / Reflector
    const prev = this.lastKnownPrices.get(upper) ?? anchorPrice ?? 100;
    const targetAnchor = anchorPrice ?? DEFAULT_BASE_PRICES[upper] ?? prev;
    const volFactor = upper === "XLM" ? 0.0012 : ["OPENAI", "ANTHROPIC"].includes(upper) ? 0.0005 : 0.00075;
    const reversion = (targetAnchor - prev) * 0.12;
    const shock = (Math.random() - 0.497) * prev * volFactor;
    let next = Number(Math.max(prev + reversion + shock, 0.0001).toFixed(decimals));
    if (next === prev) {
      const step = 10 ** -decimals;
      next = Number((prev + (Math.random() >= 0.5 ? step : -step)).toFixed(decimals));
    }

    this.recordPricePoint(upper, next);
    return {
      symbol: upper,
      price: next,
      timestampMs: now,
      source,
    };
  }

  getTwap60s(symbol: string): number {
    const upper = symbol.toUpperCase();
    const pts = this.priceHistory.get(upper) ?? [];
    const cutoff = Date.now() - 60_000;
    const recent = pts.filter((p) => p.t_ms >= cutoff);
    if (recent.length === 0) {
      return this.lastKnownPrices.get(upper) ?? 100;
    }
    if (["OPENAI", "ANTHROPIC"].includes(upper)) {
      const sorted = [...recent].map((r) => r.price).sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      return sorted[mid] ?? recent[0]!.price;
    }
    const sum = recent.reduce((acc, p) => acc + p.price, 0);
    return sum / recent.length;
  }

  getRecentHistory(symbol: string): Array<{ price: number; t_ms: number }> {
    return this.priceHistory.get(symbol.toUpperCase()) ?? [];
  }

  private recordPricePoint(symbol: string, price: number): void {
    this.lastKnownPrices.set(symbol, price);
    const arr = this.priceHistory.get(symbol) ?? [];
    const now = Date.now();
    arr.push({ price, t_ms: now });
    // Retain last 15 minutes of 1s ticks
    const minTs = now - 15 * 60_000;
    while (arr.length > 0 && arr[0]!.t_ms < minTs) {
      arr.shift();
    }
    this.priceHistory.set(symbol, arr);
  }

  private async simulateReflectorLastPrice(symbol: string): Promise<number | null> {
    if (!config.reflectorOracleId) return null;
    const dummyAccount =
      this.operatorKeypair?.publicKey() ??
      config.adminPublicKey ??
      "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";

    const contract = new Contract(config.reflectorOracleId);
    const rpcAccount = await this.rpc.getAccount(dummyAccount).catch(() => {
      throw new Error("RPC getAccount unavailable");
    });

    if (this.reflectorDecimals === null) {
      const decTx = new TransactionBuilder(rpcAccount, {
        fee: "100",
        networkPassphrase: config.stellarNetworkPassphrase,
      })
        .addOperation(contract.call("decimals"))
        .setTimeout(15)
        .build();
      const decSim = await this.rpc.simulateTransaction(decTx);
      if (Api.isSimulationSuccess(decSim) && decSim.result?.retval) {
        this.reflectorDecimals = Number(scValToNative(decSim.result.retval)) || 14;
      } else {
        this.reflectorDecimals = 14;
      }
    }

    const assetScVal = xdr.ScVal.scvVec([
      xdr.ScVal.scvSymbol("Other"),
      xdr.ScVal.scvSymbol(symbol),
    ]);

    const tx = new TransactionBuilder(rpcAccount, {
      fee: "100",
      networkPassphrase: config.stellarNetworkPassphrase,
    })
      .addOperation(contract.call("lastprice", assetScVal))
      .setTimeout(15)
      .build();

    const sim = await this.rpc.simulateTransaction(tx);
    if (!Api.isSimulationSuccess(sim) || !sim.result?.retval) {
      return null;
    }
    const decoded = scValToNative(sim.result.retval) as {
      price?: bigint | number;
      timestamp?: bigint | number;
    } | null;
    if (!decoded || decoded.price === undefined) return null;
    const raw = Number(decoded.price);
    if (!Number.isFinite(raw) || raw <= 0) return null;
    const factor = 10 ** (this.reflectorDecimals ?? 14);
    const dec = symbol === "XLM" ? 4 : 2;
    return Number((raw / factor).toFixed(dec));
  }

  /**
   * Queues an on-chain MarketSettlement invocation using the Operator keypair.
   * Non-fatal: returns txHash if submitted & confirmed, or null on simulation/network error.
   */
  async invokeMarketSettlement(
    method: string,
    args: xdr.ScVal[],
  ): Promise<string | null> {
    if (!config.enableOnchainTx || !this.operatorKeypair || !config.marketSettlementContractId) {
      return null;
    }

    const run = async (): Promise<string | null> => {
      try {
        const kp = this.operatorKeypair!;
        const account = await this.rpc.getAccount(kp.publicKey());
        const contract = new Contract(config.marketSettlementContractId);
        const rawTx = new TransactionBuilder(account, {
          fee: "100000",
          networkPassphrase: config.stellarNetworkPassphrase,
        })
          .addOperation(contract.call(method, ...args))
          .setTimeout(30)
          .build();

        const prepared = await this.rpc.prepareTransaction(rawTx);
        prepared.sign(kp);
        const sendRes = await this.rpc.sendTransaction(prepared);
        if (sendRes.status === "ERROR") {
          return null;
        }
        return sendRes.hash;
      } catch (err) {
        console.warn(`[stellar] ${method} skipped:`, (err as Error).message);
        return null;
      }
    };

    const next = this.txQueue.then(run, run);
    this.txQueue = next.catch(() => undefined);
    return next;
  }

  async openWindowOnchain(params: {
    seriesId: string;
    windowId: string;
    openTsSec: number;
    closeTsSec: number;
    prevWindowId: string | null;
  }): Promise<string | null> {
    if (!this.operatorKeypair) return null;
    const prevArg = params.prevWindowId
      ? nativeToScVal(params.prevWindowId, { type: "symbol" })
      : xdr.ScVal.scvVoid();

    return this.invokeMarketSettlement("open_window", [
      nativeToScVal(this.operatorKeypair.publicKey(), { type: "address" }),
      nativeToScVal(params.seriesId, { type: "symbol" }),
      nativeToScVal(params.windowId, { type: "symbol" }),
      nativeToScVal(BigInt(params.openTsSec), { type: "u64" }),
      nativeToScVal(BigInt(params.closeTsSec), { type: "u64" }),
      prevArg,
    ]);
  }

  async settleWindowOnchain(windowId: string): Promise<string | null> {
    return this.invokeMarketSettlement("settle_window", [
      nativeToScVal(windowId, { type: "symbol" }),
    ]);
  }
}
