import {
  Contract,
  Keypair,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { Server as RpcServer, Api } from "@stellar/stellar-sdk/rpc";
import type { PriceSource, SettlementSource } from "@d5markets/shared";
import { config } from "../config.js";

export interface ReflectorPriceResult {
  symbol: string;
  price: number;
  timestampMs: number;
  source: PriceSource;
}

export interface WindowPriceResult {
  price: number;
  source: SettlementSource;
  isFallback: boolean;
}

const CRYPTO_SYMBOLS = new Set(["BTC", "ETH", "SOL", "XLM"]);
const SIMULATION_FALLBACK_ACCOUNT =
  "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";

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

export interface ConfirmedTx {
  hash: string;
  status: "confirmed";
}

export class StellarClient {
  readonly rpc: RpcServer;
  readonly operatorKeypair: Keypair | null;
  readonly adminKeypair: Keypair | null;
  private lastKnownPrices = new Map<string, number>(Object.entries(DEFAULT_BASE_PRICES));
  private lastPriceSources = new Map<string, PriceSource>();
  private reflectorAnchors = new Map<string, { price: number; fetchedAtMs: number }>();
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

    const adminSecret = config.adminSecretKey || config.operatorSecretKey;
    if (adminSecret && adminSecret.startsWith("S")) {
      try {
        this.adminKeypair = Keypair.fromSecret(adminSecret);
      } catch {
        this.adminKeypair = null;
      }
    } else {
      this.adminKeypair = null;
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
   * Live mark price with an honest source label:
   * - crypto + Reflector SEP-40 lastprice (no synthetic jitter) → "reflector"
   * - crypto + Coinbase spot when Reflector is unavailable → "spot-feed"
   * - stocks / pre-IPO (and crypto with no live feed) → "synthetic"
   */
  async fetchSpotPrice(symbol: string): Promise<ReflectorPriceResult> {
    const upper = symbol.toUpperCase();
    const now = Date.now();
    const isCrypto = CRYPTO_SYMBOLS.has(upper);
    const decimals = upper === "XLM" ? 4 : ["BTC", "ETH", "OPENAI", "ANTHROPIC"].includes(upper) ? 2 : 4;

    if (isCrypto && config.reflectorOracleId) {
      const cached = this.reflectorAnchors.get(upper);
      let reflectorPrice =
        cached && now - cached.fetchedAtMs < 20_000 ? cached.price : null;
      if (reflectorPrice === null) {
        try {
          const fresh = await this.simulateReflectorLastPrice(upper);
          if (fresh !== null && fresh > 0) {
            this.reflectorAnchors.set(upper, { price: fresh, fetchedAtMs: now });
            reflectorPrice = fresh;
          }
        } catch {
          // Fall through to Coinbase spot
        }
      }
      if (reflectorPrice !== null && reflectorPrice > 0) {
        const snapped = Number(reflectorPrice.toFixed(decimals));
        this.recordPricePoint(upper, snapped, "reflector");
        return { symbol: upper, price: snapped, timestampMs: now, source: "reflector" };
      }
    }

    if (isCrypto) {
      const coinbaseSpot = await this.fetchCoinbaseSpot(upper);
      if (coinbaseSpot !== null) {
        const snapped = Number(coinbaseSpot.toFixed(decimals));
        this.recordPricePoint(upper, snapped, "spot-feed");
        return { symbol: upper, price: snapped, timestampMs: now, source: "spot-feed" };
      }
    }

    const prev = this.lastKnownPrices.get(upper) ?? DEFAULT_BASE_PRICES[upper] ?? 100;
    const targetAnchor = DEFAULT_BASE_PRICES[upper] ?? prev;
    const volFactor = upper === "XLM" ? 0.0012 : ["OPENAI", "ANTHROPIC"].includes(upper) ? 0.0005 : 0.00075;
    const reversion = (targetAnchor - prev) * 0.12;
    const shock = (Math.random() - 0.497) * prev * volFactor;
    let next = Number(Math.max(prev + reversion + shock, 0.0001).toFixed(decimals));
    if (next === prev) {
      const step = 10 ** -decimals;
      next = Number((prev + (Math.random() >= 0.5 ? step : -step)).toFixed(decimals));
    }

    this.recordPricePoint(upper, next, "synthetic");
    return {
      symbol: upper,
      price: next,
      timestampMs: now,
      source: "synthetic",
    };
  }

  getPriceSource(symbol: string): PriceSource {
    const upper = symbol.toUpperCase();
    return this.lastPriceSources.get(upper) ?? "synthetic";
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

  private recordPricePoint(symbol: string, price: number, source: PriceSource): void {
    this.lastKnownPrices.set(symbol, price);
    this.lastPriceSources.set(symbol, source);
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
    const dummyAccount = this.simulationAccount();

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

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const next = this.txQueue.then(work, work);
    this.txQueue = next.catch(() => undefined);
    return next;
  }

  private async invokeContract(params: {
    contractId: string;
    method: string;
    args: xdr.ScVal[];
    signer: Keypair;
  }): Promise<ConfirmedTx | null> {
    if (!config.enableOnchainTx || !params.contractId) {
      console.warn(`[stellar] ${params.method} skipped: on-chain tx disabled or contract id missing`);
      return null;
    }

    return this.enqueue(async () => {
      try {
        const account = await this.rpc.getAccount(params.signer.publicKey());
        const contract = new Contract(params.contractId);
        const rawTx = new TransactionBuilder(account, {
          fee: "100000",
          networkPassphrase: config.stellarNetworkPassphrase,
        })
          .addOperation(contract.call(params.method, ...params.args))
          .setTimeout(30)
          .build();

        let prepared;
        try {
          prepared = await this.rpc.prepareTransaction(rawTx);
        } catch (err) {
          console.error(
            `[stellar] ${params.method} simulation failed:`,
            (err as Error).message,
          );
          return null;
        }

        prepared.sign(params.signer);
        const sendRes = await this.rpc.sendTransaction(prepared);
        if (sendRes.status === "ERROR") {
          console.error(`[stellar] ${params.method} submission failed:`, sendRes);
          return null;
        }

        const confirmed = await this.rpc.pollTransaction(sendRes.hash, {
          attempts: 20,
        });
        if (confirmed.status !== Api.GetTransactionStatus.SUCCESS) {
          console.error(
            `[stellar] ${params.method} confirmation failed (${confirmed.status}): ${sendRes.hash}`,
          );
          return null;
        }

        console.log(`[stellar] ${params.method} confirmed: ${sendRes.hash}`);
        return { hash: sendRes.hash, status: "confirmed" };
      } catch (err) {
        console.error(`[stellar] ${params.method} failed:`, (err as Error).message);
        return null;
      }
    });
  }

  async simulateComputeWindowPrice(symbol: string, boundaryTs: number): Promise<boolean> {
    const priced = await this.readOracleGuardWindowPrice(symbol, boundaryTs);
    return priced !== null;
  }

  /**
   * Reads a crypto window boundary price from OracleGuard.
   * Prefers a cached `get_window_price`, then simulates `compute_window_price`.
   * Returns null when Reflector history is missing or too sparse.
   */
  async readOracleGuardWindowPrice(
    symbol: string,
    boundaryTs: number,
  ): Promise<{ price: number; isFallback: boolean } | null> {
    if (!config.oracleGuardContractId.startsWith("C") || !CRYPTO_SYMBOLS.has(symbol.toUpperCase())) {
      return null;
    }
    const upper = symbol.toUpperCase();
    try {
      const cached = await this.simulateOracleGuardCall("get_window_price", upper, boundaryTs);
      const cachedPrice = this.decodeGuardedPrice(cached);
      if (cachedPrice) return cachedPrice;

      const computed = await this.simulateOracleGuardCall("compute_window_price", upper, boundaryTs);
      return this.decodeGuardedPrice(computed);
    } catch (err) {
      console.warn(
        `[stellar] OracleGuard window price unavailable for ${upper}@${boundaryTs}:`,
        (err as Error).message,
      );
      return null;
    }
  }

  async resolveWindowPrice(
    symbol: string,
    boundaryTs: number,
    decimals: number,
  ): Promise<WindowPriceResult> {
    const oracle = await this.readOracleGuardWindowPrice(symbol, boundaryTs);
    if (oracle) {
      return {
        price: Number(oracle.price.toFixed(decimals)),
        source: "oracle-guard",
        isFallback: oracle.isFallback,
      };
    }
    const twap = this.getTwap60s(symbol);
    return {
      price: Number(twap.toFixed(decimals)),
      source: "local-twap-fallback",
      isFallback: true,
    };
  }

  private simulationAccount(): string {
    const candidates = [
      this.operatorKeypair?.publicKey(),
      config.adminPublicKey,
      config.operatorPublicKey,
      SIMULATION_FALLBACK_ACCOUNT,
    ];
    for (const candidate of candidates) {
      if (candidate && candidate.startsWith("G") && candidate.length === 56) {
        return candidate;
      }
    }
    return SIMULATION_FALLBACK_ACCOUNT;
  }

  private decodeGuardedPrice(
    decoded: unknown,
  ): { price: number; isFallback: boolean } | null {
    if (!decoded || typeof decoded !== "object") return null;
    const rec = decoded as {
      price?: bigint | number | string;
      decimals?: bigint | number;
      is_fallback?: boolean;
    };
    if (rec.price === undefined || rec.price === null) return null;
    const raw = Number(rec.price);
    const decimals = Number(rec.decimals ?? 4);
    if (!Number.isFinite(raw) || raw <= 0 || !Number.isFinite(decimals) || decimals < 0) {
      return null;
    }
    const price = raw / 10 ** decimals;
    if (!Number.isFinite(price) || price <= 0) return null;
    return { price, isFallback: Boolean(rec.is_fallback) };
  }

  private async simulateOracleGuardCall(
    method: "get_window_price" | "compute_window_price",
    symbol: string,
    boundaryTs: number,
  ): Promise<unknown> {
    const dummyAccount = this.simulationAccount();
    const rpcAccount = await this.rpc.getAccount(dummyAccount);
    const contract = new Contract(config.oracleGuardContractId);
    const tx = new TransactionBuilder(rpcAccount, {
      fee: "100",
      networkPassphrase: config.stellarNetworkPassphrase,
    })
      .addOperation(
        contract.call(
          method,
          nativeToScVal(symbol, { type: "symbol" }),
          nativeToScVal(BigInt(boundaryTs), { type: "u64" }),
        ),
      )
      .setTimeout(15)
      .build();
    const sim = await this.rpc.simulateTransaction(tx);
    if (!Api.isSimulationSuccess(sim) || !sim.result?.retval) {
      return null;
    }
    return scValToNative(sim.result.retval);
  }

  async recordFallbackPrice(params: {
    symbol: string;
    boundaryTs: number;
    price: number;
  }): Promise<ConfirmedTx | null> {
    if (!this.adminKeypair) {
      console.error(
        "[stellar] record_fallback_price skipped: ADMIN_SECRET_KEY or OPERATOR_SECRET_KEY is required",
      );
      return null;
    }
    const scaled = BigInt(Math.max(1, Math.round(params.price * 10_000)));
    return this.invokeContract({
      contractId: config.oracleGuardContractId,
      method: "record_fallback_price",
      signer: this.adminKeypair,
      args: [
        nativeToScVal(params.symbol, { type: "symbol" }),
        nativeToScVal(BigInt(params.boundaryTs), { type: "u64" }),
        nativeToScVal(scaled, { type: "i128" }),
      ],
    });
  }

  async ensureOracleBoundaryPrice(params: {
    symbol: string;
    boundaryTs: number;
    fallbackPrice: number;
  }): Promise<boolean> {
    const available = await this.simulateComputeWindowPrice(params.symbol, params.boundaryTs);
    if (available) return true;
    console.warn(
      `[stellar] Reflector samples insufficient for ${params.symbol}@${params.boundaryTs}; recording OracleGuard fallback`,
    );
    const recorded = await this.recordFallbackPrice({
      symbol: params.symbol,
      boundaryTs: params.boundaryTs,
      price: params.fallbackPrice,
    });
    return recorded !== null;
  }

  async invokeMarketSettlement(
    method: string,
    args: xdr.ScVal[],
  ): Promise<ConfirmedTx | null> {
    if (!this.operatorKeypair || !config.marketSettlementContractId) {
      console.warn(`[stellar] ${method} skipped: operator key or MarketSettlement id missing`);
      return null;
    }
    return this.invokeContract({
      contractId: config.marketSettlementContractId,
      method,
      args,
      signer: this.operatorKeypair,
    });
  }

  async openWindowOnchain(params: {
    seriesId: string;
    windowId: string;
    openTsSec: number;
    closeTsSec: number;
    prevWindowId: string | null;
  }): Promise<ConfirmedTx | null> {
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

  async settleWindowOnchain(windowId: string): Promise<ConfirmedTx | null> {
    return this.invokeMarketSettlement("settle_window", [
      nativeToScVal(windowId, { type: "symbol" }),
    ]);
  }
}
