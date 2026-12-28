import {
  Address,
  Contract,
  Keypair,
  Operation,
  TransactionBuilder,
  authorizeEntry,
  nativeToScVal,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { Server as RpcServer, Api } from "@stellar/stellar-sdk/rpc";
import {
  SMART_ACCOUNT_CONTEXT_RULE_NAMES,
  type PriceSource,
  type SettlementSource,
} from "@d5markets/shared";
import {
  Ed25519Signer,
  KNOWN_AUTH_DIGEST_SCHEMES,
  signAuthEntryWithSigners,
} from "smart-account-kit";
import { config } from "../config.js";
import {
  decryptSecret,
  isClassicAddress,
  isContractAddress,
} from "./session-crypto.js";
import {
  decodeOnchainMarketWindow,
  type OnchainMarketWindow,
} from "./onchain-windows.js";
import {
  decodeOracleGuardInstance,
  describeOracleGuardError,
  evaluateOracleGuardHealth,
  isPreflightQueueFull,
  type OracleGuardOnchainConfig,
} from "./oracle-guard.js";
import {
  shouldRefreshPythBeforeBoundary,
  shouldPrewarmPythSecondary,
} from "./oracle-reflector-only.js";
import {
  fetchPythSignedUpdateHex,
  isPythSecondaryFreshEnough,
  shouldThrottlePythAttempt,
  shouldUseCachedPythSecondary,
} from "./pyth-secondary-oracle.js";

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
const RETIRED_DEMO_SYMBOLS = new Set(["AAPL", "NVDA", "OPENAI"]);
const ORACLE_BOUNDARY_RETRY_ATTEMPTS = 8;
const ORACLE_BOUNDARY_RETRY_DELAY_MS = 4_000;
const ORACLE_BOUNDARY_RETRY_GRACE_SECS = 90;
const PREFLIGHT_RETRY_ATTEMPTS = 5;
const PREFLIGHT_RETRY_DELAY_MS = 350;
const SIMULATION_FALLBACK_ACCOUNT =
  "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";

const DEFAULT_BASE_PRICES: Record<string, number> = {
  BTC: 96420.5,
  ETH: 3420.75,
  SOL: 214.3,
  XLM: 0.4285,
  AAPL: 248.62,
  NVDA: 138.45,
  OPENAI: 1687.4,
};

export interface ConfirmedTx {
  hash: string;
  status: "confirmed";
}

export class StellarClient {
  readonly rpc: RpcServer;
  readonly operatorKeypair: Keypair | null;
  readonly adminKeypair: Keypair | null;
  private lastKnownPrices = new Map<string, number>(
    Object.entries(DEFAULT_BASE_PRICES),
  );
  private lastPriceSources = new Map<string, PriceSource>();
  private reflectorAnchors = new Map<
    string,
    { price: number; fetchedAtMs: number }
  >();
  private priceHistory = new Map<
    string,
    Array<{ price: number; t_ms: number }>
  >();
  private reflectorDecimals: number | null = null;
  private txQueue: Promise<unknown> = Promise.resolve();
  private simQueue: Promise<unknown> = Promise.resolve();
  private oracleGuardConfigCache: {
    expiresAtMs: number;
    value: OracleGuardOnchainConfig | null;
  } | null = null;
  private lastPythUpdateMs = 0;
  private lastPythAttemptMs = 0;
  private pythUpdateInFlight: Promise<boolean> | null = null;
  private sessionContextRuleCache = new Map<
    string,
    { expiresAtMs: number; rules: Record<string, unknown>[] }
  >();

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

    // Admin-only OracleGuard calls must use ADMIN_SECRET_KEY. Falling back to the
    // operator key submits record_fallback_price transactions that fail require_auth.
    if (config.adminSecretKey && config.adminSecretKey.startsWith("S")) {
      try {
        this.adminKeypair = Keypair.fromSecret(config.adminSecretKey);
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
      const res = await fetch(
        `https://api.coinbase.com/v2/prices/${symbol}-USD/spot`,
        {
          signal: controller.signal,
        },
      );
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
   * - paused legacy demo markets only → "synthetic" while their existing windows wind down
   */
  async fetchSpotPrice(symbol: string): Promise<ReflectorPriceResult | null> {
    const upper = symbol.toUpperCase();
    const now = Date.now();
    const isCrypto = CRYPTO_SYMBOLS.has(upper);
    const decimals =
      upper === "XLM"
        ? 4
        : ["BTC", "ETH", "OPENAI"].includes(upper)
          ? 2
          : 4;

    if (isCrypto && config.reflectorOracleId) {
      const cached = this.reflectorAnchors.get(upper);
      let reflectorPrice =
        cached && now - cached.fetchedAtMs < 20_000 ? cached.price : null;
      if (reflectorPrice === null) {
        try {
          const fresh = await this.simulateReflectorLastPrice(upper);
          if (fresh !== null && fresh > 0) {
            this.reflectorAnchors.set(upper, {
              price: fresh,
              fetchedAtMs: now,
            });
            reflectorPrice = fresh;
          }
        } catch {
          // Fall through to Coinbase spot
        }
      }
      if (reflectorPrice !== null && reflectorPrice > 0) {
        const snapped = Number(reflectorPrice.toFixed(decimals));
        this.recordPricePoint(upper, snapped, "reflector");
        return {
          symbol: upper,
          price: snapped,
          timestampMs: now,
          source: "reflector",
        };
      }
    }

    if (isCrypto) {
      const coinbaseSpot = await this.fetchCoinbaseSpot(upper);
      if (coinbaseSpot !== null) {
        const snapped = Number(coinbaseSpot.toFixed(decimals));
        this.recordPricePoint(upper, snapped, "spot-feed");
        return {
          symbol: upper,
          price: snapped,
          timestampMs: now,
          source: "spot-feed",
        };
      }
    }

    if (!RETIRED_DEMO_SYMBOLS.has(upper)) return null;

    const prev =
      this.lastKnownPrices.get(upper) ?? DEFAULT_BASE_PRICES[upper] ?? 100;
    const targetAnchor = DEFAULT_BASE_PRICES[upper] ?? prev;
    const volFactor =
      upper === "XLM"
        ? 0.0012
        : upper === "OPENAI"
          ? 0.0005
          : 0.00075;
    const reversion = (targetAnchor - prev) * 0.12;
    const shock = (Math.random() - 0.497) * prev * volFactor;
    let next = Number(
      Math.max(prev + reversion + shock, 0.0001).toFixed(decimals),
    );
    if (next === prev) {
      const step = 10 ** -decimals;
      next = Number(
        (prev + (Math.random() >= 0.5 ? step : -step)).toFixed(decimals),
      );
    }

    this.recordPricePoint(upper, next, "synthetic");
    return {
      symbol: upper,
      price: next,
      timestampMs: now,
      source: "synthetic",
    };
  }

  getPriceSource(symbol: string): PriceSource | null {
    const upper = symbol.toUpperCase();
    return this.lastPriceSources.get(upper) ?? null;
  }

  getTwap60s(symbol: string): number {
    const upper = symbol.toUpperCase();
    const pts = this.priceHistory.get(upper) ?? [];
    const cutoff = Date.now() - 60_000;
    const recent = pts.filter((p) => p.t_ms >= cutoff);
    if (recent.length === 0) {
      return this.lastKnownPrices.get(upper) ?? 100;
    }
    if (upper === "OPENAI") {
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

  private recordPricePoint(
    symbol: string,
    price: number,
    source: PriceSource,
  ): void {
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

  private async simulateReflectorLastPrice(
    symbol: string,
  ): Promise<number | null> {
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
      const decSim = await this.simulateTransaction(decTx);
      if (Api.isSimulationSuccess(decSim) && decSim.result?.retval) {
        this.reflectorDecimals =
          Number(scValToNative(decSim.result.retval)) || 14;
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

    const sim = await this.simulateTransaction(tx);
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

  private enqueueSim<T>(work: () => Promise<T>): Promise<T> {
    const next = this.simQueue.then(work, work);
    this.simQueue = next.catch(() => undefined);
    return next;
  }

  private async simulateTransaction(
    tx: ReturnType<TransactionBuilder["build"]>,
  ): Promise<Api.SimulateTransactionResponse> {
    return this.enqueueSim(async () => {
      let lastError: unknown;
      for (let attempt = 0; attempt < PREFLIGHT_RETRY_ATTEMPTS; attempt += 1) {
        try {
          const sim = await this.rpc.simulateTransaction(tx);
          if (
            !Api.isSimulationSuccess(sim) &&
            isPreflightQueueFull(sim.error) &&
            attempt + 1 < PREFLIGHT_RETRY_ATTEMPTS
          ) {
            await sleep(PREFLIGHT_RETRY_DELAY_MS * (attempt + 1));
            continue;
          }
          return sim;
        } catch (err) {
          lastError = err;
          if (
            isPreflightQueueFull(err) &&
            attempt + 1 < PREFLIGHT_RETRY_ATTEMPTS
          ) {
            await sleep(PREFLIGHT_RETRY_DELAY_MS * (attempt + 1));
            continue;
          }
          throw err;
        }
      }
      throw lastError instanceof Error
        ? lastError
        : new Error("preflight queue full; retry later");
    });
  }

  private async invokeContract(params: {
    contractId: string;
    method: string;
    args: xdr.ScVal[];
    signer: Keypair;
  }): Promise<ConfirmedTx | null> {
    if (!config.enableOnchainTx || !params.contractId) {
      console.warn(
        `[stellar] ${params.method} skipped: on-chain tx disabled or contract id missing`,
      );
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
          console.error(
            `[stellar] ${params.method} submission failed:`,
            sendRes,
          );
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
        console.error(
          `[stellar] ${params.method} failed:`,
          (err as Error).message,
        );
        return null;
      }
    });
  }

  async simulateComputeWindowPrice(
    symbol: string,
    boundaryTs: number,
    logFailures = true,
  ): Promise<boolean> {
    const priced = await this.readOracleGuardWindowPrice(
      symbol,
      boundaryTs,
      logFailures,
    );
    return priced !== null;
  }

  /**
   * Reads a crypto window boundary price from OracleGuard.
   * Prefers a cached `get_window_price`, then simulates `compute_window_price`.
   * Returns null when the guarded window price cannot be computed or validated.
   */
  async readOracleGuardWindowPrice(
    symbol: string,
    boundaryTs: number,
    logFailures = true,
  ): Promise<{ price: number; decimals: number; isFallback: boolean } | null> {
    if (
      !config.oracleGuardContractId.startsWith("C") ||
      !CRYPTO_SYMBOLS.has(symbol.toUpperCase())
    ) {
      return null;
    }
    const upper = symbol.toUpperCase();
    try {
      const cached = await this.simulateOracleGuardCall(
        "get_window_price",
        upper,
        boundaryTs,
        logFailures,
      );
      const cachedPrice = this.decodeGuardedPrice(cached);
      if (cachedPrice) return cachedPrice;

      const computed = await this.simulateOracleGuardCall(
        "compute_window_price",
        upper,
        boundaryTs,
        logFailures,
      );
      return this.decodeGuardedPrice(computed);
    } catch (err) {
      if (logFailures) {
        console.warn(
          `[stellar] OracleGuard window price unavailable for ${upper}@${boundaryTs}:`,
          describeOracleGuardError(err),
        );
      }
      return null;
    }
  }

  async readOracleGuardConfig(): Promise<OracleGuardOnchainConfig | null> {
    if (!config.oracleGuardContractId.startsWith("C")) return null;
    const now = Date.now();
    if (
      this.oracleGuardConfigCache &&
      this.oracleGuardConfigCache.expiresAtMs > now
    ) {
      return this.oracleGuardConfigCache.value;
    }
    try {
      const instance = await this.rpc.getContractInstance(
        config.oracleGuardContractId,
      );
      const decoded = decodeOracleGuardInstance(instance.storage);
      this.oracleGuardConfigCache = {
        expiresAtMs: now + 30_000,
        value: decoded,
      };
      return decoded;
    } catch (err) {
      console.warn(
        "[stellar] OracleGuard config unavailable:",
        (err as Error).message,
      );
      this.oracleGuardConfigCache = {
        expiresAtMs: now + 10_000,
        value: null,
      };
      return null;
    }
  }

  async readOracleGuardStatus(): Promise<{
    contract_id: string;
    config: OracleGuardOnchainConfig | null;
    health: ReturnType<typeof evaluateOracleGuardHealth>;
  }> {
    const guardConfig = await this.readOracleGuardConfig();
    return {
      contract_id: config.oracleGuardContractId,
      config: guardConfig,
      health: evaluateOracleGuardHealth(guardConfig),
    };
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
        source: oracle.isFallback ? "local-twap-fallback" : "oracle-guard",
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
  ): { price: number; decimals: number; isFallback: boolean } | null {
    if (!decoded || typeof decoded !== "object") return null;
    const rec = decoded as {
      price?: bigint | number | string;
      decimals?: bigint | number;
      is_fallback?: boolean;
    };
    if (rec.price === undefined || rec.price === null) return null;
    const raw = Number(rec.price);
    const decimals = Number(rec.decimals ?? 4);
    if (
      !Number.isFinite(raw) ||
      raw <= 0 ||
      !Number.isFinite(decimals) ||
      decimals < 0
    ) {
      return null;
    }
    const price = raw / 10 ** decimals;
    if (!Number.isFinite(price) || price <= 0) return null;
    return { price, decimals, isFallback: Boolean(rec.is_fallback) };
  }

  private async simulateOracleGuardCall(
    method: "get_window_price" | "compute_window_price",
    symbol: string,
    boundaryTs: number,
    logFailures = true,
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
    const sim = await this.simulateTransaction(tx);
    if (!Api.isSimulationSuccess(sim)) {
      if (logFailures) {
        const health = evaluateOracleGuardHealth(await this.readOracleGuardConfig());
        console.warn(
          `[stellar] OracleGuard ${method} simulation failed for ${symbol}@${boundaryTs}:`,
          describeOracleGuardError(sim.error),
          health.ok ? "" : `(${health.issues.join("; ")})`,
        );
      }
      return null;
    }
    if (!sim.result?.retval) {
      if (logFailures) {
        console.warn(
          `[stellar] OracleGuard ${method} simulation returned no value for ${symbol}@${boundaryTs}`,
        );
      }
      return null;
    }
    return scValToNative(sim.result.retval);
  }

  async recordFallbackPrice(params: {
    symbol: string;
    boundaryTs: number;
    price: number;
  }): Promise<ConfirmedTx | null> {
    const guardConfig = await this.readOracleGuardConfig();
    const admin = guardConfig?.admin ?? null;
    const signer =
      this.adminKeypair && (!admin || this.adminKeypair.publicKey() === admin)
        ? this.adminKeypair
        : this.operatorKeypair && admin && this.operatorKeypair.publicKey() === admin
          ? this.operatorKeypair
          : null;
    if (!signer) {
      console.error(
        "[stellar] record_fallback_price skipped: OracleGuard admin authorization is required. Set ADMIN_SECRET_KEY to the on-chain admin; OPERATOR_SECRET_KEY cannot satisfy only_admin.",
      );
      return null;
    }
    const scaled = BigInt(Math.max(1, Math.round(params.price * 10_000)));
    return this.invokeContract({
      contractId: config.oracleGuardContractId,
      method: "record_fallback_price",
      signer,
      args: [
        nativeToScVal(params.symbol, { type: "symbol" }),
        nativeToScVal(BigInt(params.boundaryTs), { type: "u64" }),
        nativeToScVal(scaled, { type: "i128" }),
      ],
    });
  }

  /** Refreshes BTC/ETH/SOL Pyth Lazer prices ahead of window boundaries. */
  async prewarmPythSecondaryOracle(): Promise<void> {
    if (
      !shouldPrewarmPythSecondary({
        reflectorOnly: config.oracleReflectorOnly,
        secondaryOracleId: config.secondaryOracleId,
        pythSecondaryOracleId: config.pythSecondaryOracleId,
        pythApiKey: config.pythApiKey,
      })
    ) {
      return;
    }
    await this.refreshPythSecondaryOracle();
  }

  async ensureOracleBoundaryPrice(params: {
    symbol: string;
    boundaryTs: number;
    fallbackPrice: number;
  }): Promise<boolean> {
    if (
      shouldRefreshPythBeforeBoundary({
        reflectorOnly: config.oracleReflectorOnly,
        secondaryOracleId: config.secondaryOracleId,
        symbol: params.symbol,
      })
    ) {
      const secondaryReady = await this.refreshPythSecondaryOracle();
      if (!secondaryReady) {
        console.error(
          `[stellar] secondary oracle update unavailable for ${params.symbol}@${params.boundaryTs}; refusing single-oracle boundary price`,
        );
        return false;
      }
    }
    // Reflector Pulse publishes on a five-minute cadence, and its boundary
    // record can land a few seconds after the wall-clock boundary. Retry only
    // current boundaries so a delayed live update can arrive before fallback.
    const isCurrentBoundary =
      Math.abs(Date.now() / 1000 - params.boundaryTs) <=
      ORACLE_BOUNDARY_RETRY_GRACE_SECS;
    const attempts = isCurrentBoundary ? ORACLE_BOUNDARY_RETRY_ATTEMPTS : 1;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (
        await this.simulateComputeWindowPrice(
          params.symbol,
          params.boundaryTs,
          attempt + 1 === attempts,
        )
      ) {
        return true;
      }
      if (attempt + 1 < attempts) {
        await new Promise((resolve) =>
          setTimeout(resolve, ORACLE_BOUNDARY_RETRY_DELAY_MS),
        );
      }
    }
    const health = evaluateOracleGuardHealth(await this.readOracleGuardConfig());
    if (!health.ok) {
      console.error(
        `[stellar] OracleGuard config cannot produce a guarded window price for ${params.symbol}@${params.boundaryTs}: ${health.issues.join("; ")}`,
      );
    }
    console.warn(
      `[stellar] Guarded window price unavailable for ${params.symbol}@${params.boundaryTs}; attempting a secondary-validated OracleGuard fallback`,
    );
    const recorded = await this.recordFallbackPrice({
      symbol: params.symbol,
      boundaryTs: params.boundaryTs,
      price: params.fallbackPrice,
    });
    return recorded !== null;
  }

  private async refreshPythSecondaryOracle(): Promise<boolean> {
    const now = Date.now();
    if (shouldUseCachedPythSecondary(now, this.lastPythUpdateMs)) return true;
    if (this.pythUpdateInFlight) return this.pythUpdateInFlight;
    if (shouldThrottlePythAttempt(now, this.lastPythAttemptMs)) {
      return isPythSecondaryFreshEnough(now, this.lastPythUpdateMs);
    }
    this.lastPythAttemptMs = now;

    const oracleId = config.pythSecondaryOracleId;
    const apiKey = config.pythApiKey;
    const signer = this.operatorKeypair;
    if (!oracleId || !apiKey || !signer) {
      console.error(
        "[stellar] Pyth refresh requires D5_PYTH_SECONDARY_ORACLE_CONTRACT_ID, PYTH_API_KEY, and OPERATOR_SECRET_KEY",
      );
      return false;
    }

    this.pythUpdateInFlight = (async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 25_000);
      try {
        const payloadHex = await fetchPythSignedUpdateHex(apiKey, {
          signal: controller.signal,
        });
        if (!payloadHex) {
          return isPythSecondaryFreshEnough(Date.now(), this.lastPythUpdateMs);
        }
        const confirmed = await this.invokeContract({
          contractId: oracleId,
          method: "update_prices",
          args: [nativeToScVal(Buffer.from(payloadHex, "hex"), { type: "bytes" })],
          signer,
        });
        if (!confirmed) {
          return isPythSecondaryFreshEnough(Date.now(), this.lastPythUpdateMs);
        }
        this.lastPythUpdateMs = Date.now();
        return true;
      } catch (err) {
        console.error(
          "[stellar] Pyth secondary refresh failed:",
          (err as Error).name === "AbortError" ? "request timed out" : (err as Error).message,
        );
        return isPythSecondaryFreshEnough(Date.now(), this.lastPythUpdateMs);
      } finally {
        clearTimeout(timeout);
      }
    })();

    try {
      return await this.pythUpdateInFlight;
    } finally {
      this.pythUpdateInFlight = null;
    }
  }

  async invokeMarketSettlement(
    method: string,
    args: xdr.ScVal[],
  ): Promise<ConfirmedTx | null> {
    if (!this.operatorKeypair || !config.marketSettlementContractId) {
      console.warn(
        `[stellar] ${method} skipped: operator key or MarketSettlement id missing`,
      );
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

  async readMarketWindow(
    windowId: string,
  ): Promise<OnchainMarketWindow | null> {
    if (!config.marketSettlementContractId.startsWith("C")) return null;
    try {
      const decoded = await this.simulateRead(
        config.marketSettlementContractId,
        "get_window",
        [nativeToScVal(windowId, { type: "symbol" })],
      );
      return decodeOnchainMarketWindow(decoded);
    } catch (err) {
      console.warn(
        `[stellar] MarketSettlement window ${windowId} unavailable:`,
        (err as Error).message,
      );
      return null;
    }
  }

  async confirmTransaction(hash: string): Promise<ConfirmedTx | null> {
    try {
      const confirmed = await this.rpc.pollTransaction(hash, { attempts: 20 });
      if (confirmed.status !== Api.GetTransactionStatus.SUCCESS) {
        console.error(
          `[stellar] tx ${hash} confirmation failed (${confirmed.status})`,
        );
        return null;
      }
      return { hash, status: "confirmed" };
    } catch (err) {
      console.error(
        `[stellar] tx ${hash} poll failed:`,
        (err as Error).message,
      );
      return null;
    }
  }

  async contractExists(contractId: string): Promise<boolean> {
    if (!isContractAddress(contractId)) return false;
    try {
      await this.rpc.getContractInstance(contractId);
      return true;
    } catch {
      return false;
    }
  }

  async readVaultBalance(userAddress: string): Promise<bigint | null> {
    if (
      !config.vaultContractId.startsWith("C") ||
      !isOnchainAddress(userAddress)
    )
      return null;
    const decoded = await this.simulateRead(
      config.vaultContractId,
      "balance_of",
      [nativeToScVal(userAddress, { type: "address" })],
    );
    if (decoded === null || decoded === undefined) return 0n;
    try {
      return BigInt(decoded as string | number | bigint);
    } catch {
      return null;
    }
  }

  async readTokenBalance(
    tokenContractId: string,
    userAddress: string,
  ): Promise<bigint | null> {
    if (!tokenContractId.startsWith("C") || !isOnchainAddress(userAddress))
      return null;
    const decoded = await this.simulateRead(tokenContractId, "balance", [
      nativeToScVal(userAddress, { type: "address" }),
    ]);
    if (decoded === null || decoded === undefined) return 0n;
    try {
      return BigInt(decoded as string | number | bigint);
    } catch {
      return null;
    }
  }

  async depositVaultAsClassic(params: {
    signer: Keypair;
    amountStroops: bigint;
  }): Promise<ConfirmedTx | null> {
    return this.invokeContract({
      contractId: config.vaultContractId,
      method: "deposit",
      signer: params.signer,
      args: [
        nativeToScVal(params.signer.publicKey(), { type: "address" }),
        nativeToScVal(params.amountStroops, { type: "i128" }),
      ],
    });
  }

  async mintPairOnchain(params: {
    windowId: string;
    upBuyer: string;
    downBuyer: string;
    centiContracts: bigint;
    upPriceCents: number;
    takerSide: "up" | "down";
    takerFeeStroops: bigint;
    makerRebateStroops: bigint;
    signers: AuthSigner[];
  }): Promise<ConfirmedTx | null> {
    return this.invokeWithAuthSigners({
      contractId: config.marketSettlementContractId,
      method: "mint_pair",
      args: [
        nativeToScVal(params.windowId, { type: "symbol" }),
        nativeToScVal(params.upBuyer, { type: "address" }),
        nativeToScVal(params.downBuyer, { type: "address" }),
        nativeToScVal(params.centiContracts, { type: "i128" }),
        nativeToScVal(params.upPriceCents, { type: "u32" }),
        scvEnum(params.takerSide === "up" ? "Up" : "Down"),
        nativeToScVal(params.takerFeeStroops, { type: "i128" }),
        nativeToScVal(params.makerRebateStroops, { type: "i128" }),
      ],
      signers: params.signers,
    });
  }

  async transferPositionOnchain(params: {
    windowId: string;
    seller: string;
    buyer: string;
    side: "up" | "down";
    centiContracts: bigint;
    priceCents: number;
    takerIsBuyer: boolean;
    takerFeeStroops: bigint;
    makerRebateStroops: bigint;
    signers: AuthSigner[];
  }): Promise<ConfirmedTx | null> {
    return this.invokeWithAuthSigners({
      contractId: config.marketSettlementContractId,
      method: "transfer_position",
      args: [
        nativeToScVal(params.windowId, { type: "symbol" }),
        nativeToScVal(params.seller, { type: "address" }),
        nativeToScVal(params.buyer, { type: "address" }),
        scvEnum(params.side === "up" ? "Up" : "Down"),
        nativeToScVal(params.centiContracts, { type: "i128" }),
        nativeToScVal(params.priceCents, { type: "u32" }),
        nativeToScVal(params.takerIsBuyer),
        nativeToScVal(params.takerFeeStroops, { type: "i128" }),
        nativeToScVal(params.makerRebateStroops, { type: "i128" }),
      ],
      signers: params.signers,
    });
  }

  async settlePayoutBatchOnchain(
    windowId: string,
    users: string[],
  ): Promise<ConfirmedTx | null> {
    if (users.length === 0) return null;
    return this.invokeMarketSettlement("settle_payout_batch", [
      nativeToScVal(windowId, { type: "symbol" }),
      xdr.ScVal.scvVec(
        users.map((addr) => nativeToScVal(addr, { type: "address" })),
      ),
    ]);
  }

  async submitRelayerFuncAuth(
    funcB64: string,
    authB64: string[],
  ): Promise<ConfirmedTx | null> {
    const feePayer = this.operatorKeypair ?? this.adminKeypair;
    if (!feePayer) {
      console.error(
        "[relayer] OPERATOR_SECRET_KEY or ADMIN_SECRET_KEY is required to sponsor fees",
      );
      return null;
    }
    return this.enqueue(async () => {
      try {
        const func = xdr.HostFunction.fromXDR(funcB64, "base64");
        const auth = authB64.map((entry) =>
          xdr.SorobanAuthorizationEntry.fromXDR(entry, "base64"),
        );
        const account = await this.rpc.getAccount(feePayer.publicKey());
        const rawTx = new TransactionBuilder(account, {
          fee: "1000000",
          networkPassphrase: config.stellarNetworkPassphrase,
        })
          .addOperation(Operation.invokeHostFunction({ func, auth }))
          .setTimeout(60)
          .build();
        const prepared = await this.rpc.prepareTransaction(rawTx);
        if (BigInt(prepared.fee) > BigInt(config.relayerMaxFeeStroops)) {
          console.error(
            "[relayer] prepared transaction exceeds RELAYER_MAX_FEE_STROOPS",
          );
          return null;
        }
        prepared.sign(feePayer);
        const sendRes = await this.rpc.sendTransaction(prepared);
        if (sendRes.status === "ERROR") {
          console.error("[relayer] func/auth submission failed:", sendRes);
          return null;
        }
        const confirmed = await this.rpc.pollTransaction(sendRes.hash, {
          attempts: 20,
        });
        if (confirmed.status !== Api.GetTransactionStatus.SUCCESS) {
          console.error(
            `[relayer] confirmation failed (${confirmed.status}): ${sendRes.hash}`,
          );
          return null;
        }
        return { hash: sendRes.hash, status: "confirmed" };
      } catch (err) {
        console.error("[relayer] func/auth failed:", (err as Error).message);
        return null;
      }
    });
  }

  async readSmartAccountContextRule(
    account: string,
    ruleId: number,
  ): Promise<Record<string, unknown> | null> {
    if (!isContractAddress(account) || !Number.isSafeInteger(ruleId) || ruleId < 0) {
      return null;
    }
    const result = await this.simulateRead(account, "get_context_rule", [
      nativeToScVal(ruleId, { type: "u32" }),
    ]);
    return result && typeof result === "object"
      ? (result as Record<string, unknown>)
      : null;
  }

  async getSmartAccountPasskeySigners(
    account: string,
  ): Promise<Array<{ credentialId: string; publicKey: Uint8Array }>> {
    if (!isContractAddress(account)) return [];
    const rule = await this.readSmartAccountContextRule(account, 0);
    if (!rule || !isDefaultContextRule(rule) || !Array.isArray(rule.signers)) {
      return [];
    }

    const passkeySigners: Array<{ credentialId: string; publicKey: Uint8Array }> = [];
    for (const signer of rule.signers) {
      const parts = signerParts(signer);
      if (
        parts?.verifier === config.smartAccountWebauthnVerifier &&
        parts.keyData.length > 65 &&
        parts.keyData[0] === 0x04
      ) {
        // smart-account-kit stores WebAuthn key_data as the 65-byte
        // uncompressed P-256 public key followed by the credential ID.
        const publicKey = parts.keyData.slice(0, 65);
        const credentialId = Buffer.from(parts.keyData.slice(65)).toString("base64url");
        if (credentialId) passkeySigners.push({ credentialId, publicKey });
      }
    }
    return passkeySigners;
  }

  async hasSmartAccountContextSigners(params: {
    account: string;
    requirements: Array<{
      contextTarget: string;
      verifier: string;
      publicKeyHex?: string;
    }>;
  }): Promise<boolean> {
    if (
      !isContractAddress(params.account) ||
      params.requirements.length === 0 ||
      params.requirements.some((requirement) => !isContractAddress(requirement.contextTarget))
    ) {
      return false;
    }
    const count = Number(
      await this.simulateRead(params.account, "get_context_rules_count", []),
    );
    if (!Number.isSafeInteger(count) || count < 1 || count > 128) return false;
    const rules = (
      await Promise.all(
        Array.from({ length: count }, async (_, id) =>
          this.readSmartAccountContextRule(params.account, id),
        ),
      )
    ).filter((rule): rule is Record<string, unknown> => rule !== null);
    return params.requirements.every((requirement) =>
      rules.some(
        (rule) =>
          ruleCallContractTarget(rule) === requirement.contextTarget &&
          Array.isArray(rule.signers) &&
          rule.signers.length === 1 &&
          isEmptyCollection(rule.policies) &&
          rule.signers.some((signer) =>
            isExternalSigner(signer, requirement.verifier, requirement.publicKeyHex),
          ),
      ),
    );
  }

  async hasUnrecoverableDefaultSessionSigner(params: {
    account: string;
    sessionKeyPublic: string | null;
    sessionKeySecretAvailable: boolean;
  }): Promise<boolean> {
    if (!isContractAddress(params.account)) return false;
    const defaultRule = await this.readSmartAccountContextRule(params.account, 0);
    if (
      !defaultRule ||
      !isDefaultContextRule(defaultRule) ||
      !isEmptyCollection(defaultRule.policies) ||
      !Array.isArray(defaultRule.signers)
    ) {
      return false;
    }
    return defaultRule.signers.some(
      (signer) =>
        isExternalSigner(signer, config.smartAccountEd25519Verifier) &&
        (!params.sessionKeySecretAvailable ||
          !params.sessionKeyPublic ||
          !isExternalSigner(
            signer,
            config.smartAccountEd25519Verifier,
            params.sessionKeyPublic,
          )),
    );
  }

  private async resolveSessionContextRuleIds(
    entry: xdr.SorobanAuthorizationEntry,
    signer: AuthSigner,
  ): Promise<number[]> {
    if (!signer.sessionPublicKey || !isContractAddress(signer.address)) {
      throw new Error("Session signer metadata is incomplete");
    }
    const contexts = authorizationCallContexts(entry);
    if (contexts.length === 0) {
      throw new Error("Session authorization has no contract call context");
    }
    const cacheKey = `${signer.address}:${signer.sessionPublicKey}`;
    let cached = this.sessionContextRuleCache.get(cacheKey);
    if (!cached || cached.expiresAtMs <= Date.now()) {
      const countValue = await this.simulateRead(
        signer.address,
        "get_context_rules_count",
        [],
      );
      const count = Number(countValue);
      if (!Number.isSafeInteger(count) || count < 1 || count > 128) {
        throw new Error("Session authorization rule count is invalid");
      }
      const rules = (
        await Promise.all(
          Array.from({ length: count }, async (_, id) =>
            this.readSmartAccountContextRule(signer.address, id),
          ),
        )
      ).filter((rule): rule is Record<string, unknown> => rule !== null);
      cached = { expiresAtMs: Date.now() + 30_000, rules };
      this.sessionContextRuleCache.set(cacheKey, cached);
    }

    const sessionRules = cached.rules.filter((rule) =>
      ruleContainsExternalSigner(
        rule,
        config.smartAccountEd25519Verifier,
        signer.sessionPublicKey!,
      ),
    );
    return contexts.map((contextTarget) => {
      const specific = sessionRules.filter(
        (rule) => ruleCallContractTarget(rule) === contextTarget,
      );
      if (specific.length === 1) return Number(specific[0]!.id);
      if (specific.length > 1) {
        throw new Error(`Multiple session rules match ${contextTarget}`);
      }
      const defaults = sessionRules.filter(isDefaultContextRule);
      if (defaults.length === 1) return Number(defaults[0]!.id);
      throw new Error(`No session rule authorizes ${contextTarget}`);
    });
  }

  async submitSessionKeyRuleRepair(params: {
    account: string;
    sessionKeyPublic: string;
    sessionSecretEnc: string;
    func: string;
    auth: string[];
  }): Promise<ConfirmedTx | null> {
    if (
      !isContractAddress(params.account) ||
      !/^[0-9a-f]{64}$/i.test(params.sessionKeyPublic) ||
      params.auth.length !== 1
    ) {
      return null;
    }

    let func: xdr.HostFunction;
    let entry: xdr.SorobanAuthorizationEntry;
    try {
      func = xdr.HostFunction.fromXDR(params.func, "base64");
      entry = xdr.SorobanAuthorizationEntry.fromXDR(params.auth[0]!, "base64");
    } catch {
      return null;
    }
    if (func.type !== "hostFunctionTypeInvokeContract" || authEntryAddress(entry) !== params.account) {
      return null;
    }

    const invocation = func.invokeContract;
    let invocationTarget: string;
    try {
      invocationTarget = Address.fromScAddress(invocation.contractAddress).toString();
    } catch {
      return null;
    }
    if (
      invocationTarget !== params.account ||
      invocation.functionName.toString() !== "add_context_rule" ||
      entry.rootInvocation.subInvocations.length !== 0
    ) {
      return null;
    }
    const root = entry.rootInvocation.function;
    if (root.type !== "sorobanAuthorizedFunctionTypeContractFn") return null;
    const rootCall = root.contractFn;
    if (
      Address.fromScAddress(rootCall.contractAddress).toString() !== params.account ||
      rootCall.functionName.toString() !== invocation.functionName.toString() ||
      !sameScValArgs(rootCall.args, invocation.args)
    ) {
      return null;
    }

    const defaultRule = await this.readSmartAccountContextRule(params.account, 0);
    if (
      !defaultRule ||
      Number(defaultRule.id) !== 0 ||
      !isDefaultContextRule(defaultRule) ||
      !isEmptyCollection(defaultRule.policies)
    ) {
      return null;
    }
    const defaultSigners = Array.isArray(defaultRule.signers) ? defaultRule.signers : [];
    const sessionSignerMatches = defaultSigners.some((signer) =>
      isExternalSigner(signer, config.smartAccountEd25519Verifier, params.sessionKeyPublic),
    );
    const passkeySigner = defaultSigners.find((signer) =>
      isExternalSigner(signer, config.smartAccountWebauthnVerifier),
    );
    if (!sessionSignerMatches || !passkeySigner) return null;

    const args = invocation.args.map((arg) => scValToNative(arg));
    if (args.length !== 5) return null;
    const contextTarget = nativeCallContractTarget(args[0]);
    const expectedName =
      contextTarget === config.vaultContractId
        ? SMART_ACCOUNT_CONTEXT_RULE_NAMES.vaultPasskey
        : contextTarget === config.usdcSacContractId
          ? SMART_ACCOUNT_CONTEXT_RULE_NAMES.usdcPasskey
          : contextTarget === config.marketSettlementContractId
            ? SMART_ACCOUNT_CONTEXT_RULE_NAMES.settlementSession
            : null;
    if (
      !expectedName ||
      args[1] !== expectedName ||
      args[2] !== null ||
      !isEmptyCollection(args[4])
    ) {
      return null;
    }
    const requestedSigners = Array.isArray(args[3]) ? args[3] : [];
    if (requestedSigners.length !== 1) return null;
    if (contextTarget === config.marketSettlementContractId) {
      if (
        !isExternalSigner(
          requestedSigners[0],
          config.smartAccountEd25519Verifier,
          params.sessionKeyPublic,
        )
      ) {
        return null;
      }
    } else if (!sameNativeSigner(requestedSigners[0], passkeySigner)) {
      return null;
    }

    const ruleCount = Number(
      await this.simulateRead(params.account, "get_context_rules_count", []),
    );
    if (!Number.isSafeInteger(ruleCount) || ruleCount < 1 || ruleCount > 128) {
      return null;
    }
    const existingRules = await Promise.all(
      Array.from({ length: ruleCount }, async (_, id) =>
        this.readSmartAccountContextRule(params.account, id),
      ),
    );
    if (
      existingRules.some(
        (rule) => rule !== null && ruleCallContractTarget(rule) === contextTarget,
      )
    ) {
      return null;
    }

    const credentials = entry.credentials;
    const expiration =
      credentials.type === "sorobanCredentialsAddress"
        ? credentials.address.signatureExpirationLedger
        : credentials.type === "sorobanCredentialsAddressV2"
          ? credentials.addressV2.signatureExpirationLedger
          : null;
    if (!expiration || expiration <= 0) return null;

    try {
      const secret = decryptSecret(params.sessionSecretEnc);
      const ed25519 = Ed25519Signer.fromSecret(
        secret,
        config.smartAccountEd25519Verifier,
      );
      if (Buffer.from(ed25519.publicKey).toString("hex") !== params.sessionKeyPublic.toLowerCase()) {
        return null;
      }
      const scheme =
        KNOWN_AUTH_DIGEST_SCHEMES[config.smartAccountWasmHash.toLowerCase()] ??
        "preimage-v1";
      const signed = await signAuthEntryWithSigners(entry, [ed25519], {
        networkPassphrase: config.stellarNetworkPassphrase,
        authDigestScheme: scheme,
        contextRuleIds: [0],
        expiration,
      });
      const confirmed = await this.submitRelayerFuncAuth(func.toXdr("base64"), [signed.toXdr("base64")]);
      this.sessionContextRuleCache.delete(`${params.account}:${params.sessionKeyPublic}`);
      return confirmed;
    } catch {
      return null;
    }
  }

  private async simulateRead(
    contractId: string,
    method: string,
    args: xdr.ScVal[],
  ): Promise<unknown> {
    const dummyAccount = this.simulationAccount();
    const rpcAccount = await this.rpc.getAccount(dummyAccount);
    const contract = new Contract(contractId);
    const tx = new TransactionBuilder(rpcAccount, {
      fee: "100",
      networkPassphrase: config.stellarNetworkPassphrase,
    })
      .addOperation(contract.call(method, ...args))
      .setTimeout(15)
      .build();
    const sim = await this.simulateTransaction(tx);
    if (!Api.isSimulationSuccess(sim) || !sim.result?.retval) {
      return null;
    }
    return scValToNative(sim.result.retval);
  }

  private async invokeWithAuthSigners(params: {
    contractId: string;
    method: string;
    args: xdr.ScVal[];
    signers: AuthSigner[];
  }): Promise<ConfirmedTx | null> {
    if (!config.enableOnchainTx || !params.contractId.startsWith("C")) {
      console.warn(
        `[stellar] ${params.method} skipped: on-chain tx disabled or contract id missing`,
      );
      return null;
    }
    const feePayer = this.operatorKeypair ?? this.adminKeypair;
    if (!feePayer) {
      console.error(
        `[stellar] ${params.method} skipped: operator/admin key missing`,
      );
      return null;
    }

    return this.enqueue(async () => {
      try {
        const account = await this.rpc.getAccount(feePayer.publicKey());
        const contract = new Contract(params.contractId);
        const rawTx = new TransactionBuilder(account, {
          fee: "1000000",
          networkPassphrase: config.stellarNetworkPassphrase,
        })
          .addOperation(contract.call(params.method, ...params.args))
          .setTimeout(45)
          .build();

        const sim = await this.simulateTransaction(rawTx);
        if (!Api.isSimulationSuccess(sim)) {
          console.error(`[stellar] ${params.method} simulation failed:`, sim);
          return null;
        }

        const latest = await this.rpc.getLatestLedger();
        const expiration = latest.sequence + 100;
        const signedAuth: xdr.SorobanAuthorizationEntry[] = [];
        for (const entry of sim.result?.auth ?? []) {
          const address = authEntryAddress(entry);
          if (!address) {
            signedAuth.push(entry);
            continue;
          }
          const signer = params.signers.find((s) => s.address === address);
          if (!signer) {
            console.error(
              `[stellar] ${params.method} missing signer for ${address}`,
            );
            return null;
          }
          signedAuth.push(
            await signAuthEntryForAddress(
              entry,
              signer,
              expiration,
              signer.sessionSecretEnc && signer.sessionPublicKey
                ? await this.resolveSessionContextRuleIds(entry, signer)
                : [0],
            ),
          );
        }

        const refreshed = await this.rpc.getAccount(feePayer.publicKey());
        const invokeBody = contract.call(params.method, ...params.args).body;
        if (invokeBody.type !== "invokeHostFunction") {
          console.error(
            `[stellar] ${params.method} did not produce an invokeHostFunction operation`,
          );
          return null;
        }
        const hostFunction = invokeBody.invokeHostFunctionOp.hostFunction;
        const authedTx = new TransactionBuilder(refreshed, {
          fee: "1000000",
          networkPassphrase: config.stellarNetworkPassphrase,
        })
          .addOperation(
            Operation.invokeHostFunction({
              func: hostFunction,
              auth: signedAuth,
            }),
          )
          .setTimeout(45)
          .build();

        const prepared = await this.rpc.prepareTransaction(authedTx);
        prepared.sign(feePayer);
        const sendRes = await this.rpc.sendTransaction(prepared);
        if (sendRes.status === "ERROR") {
          console.error(
            `[stellar] ${params.method} submission failed:`,
            sendRes,
          );
          return null;
        }
        const confirmed = await this.rpc.pollTransaction(sendRes.hash, {
          attempts: 24,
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
        console.error(
          `[stellar] ${params.method} failed:`,
          (err as Error).message,
        );
        return null;
      }
    });
  }
}

export interface AuthSigner {
  address: string;
  classicSecret?: string;
  sessionSecretEnc?: string | null;
  sessionPublicKey?: string | null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isOnchainAddress(value: string): boolean {
  return isContractAddress(value) || isClassicAddress(value);
}

function authEntryAddress(entry: xdr.SorobanAuthorizationEntry): string | null {
  try {
    const creds = entry.credentials;
    if (creds.type === "sorobanCredentialsSourceAccount") return null;
    if (creds.type === "sorobanCredentialsAddress") {
      return Address.fromScAddress(creds.address.address).toString();
    }
    if (creds.type === "sorobanCredentialsAddressV2") {
      return Address.fromScAddress(creds.addressV2.address).toString();
    }
    if (creds.type === "sorobanCredentialsAddressWithDelegates") {
      return Address.fromScAddress(
        creds.addressWithDelegates.addressCredentials.address,
      ).toString();
    }
    return null;
  } catch {
    return null;
  }
}

async function signAuthEntryForAddress(
  entry: xdr.SorobanAuthorizationEntry,
  signer: AuthSigner,
  expiration: number,
  contextRuleIds: number[],
): Promise<xdr.SorobanAuthorizationEntry> {
  if (
    signer.classicSecret?.startsWith("S") &&
    isClassicAddress(signer.address)
  ) {
    return authorizeEntry(
      entry,
      Keypair.fromSecret(signer.classicSecret),
      expiration,
      config.stellarNetworkPassphrase,
    );
  }
  if (signer.sessionSecretEnc && isContractAddress(signer.address)) {
    const secret = decryptSecret(signer.sessionSecretEnc);
    const ed25519 = Ed25519Signer.fromSecret(
      secret,
      config.smartAccountEd25519Verifier,
    );
    const scheme =
      KNOWN_AUTH_DIGEST_SCHEMES[config.smartAccountWasmHash.toLowerCase()] ??
      "preimage-v1";
    return signAuthEntryWithSigners(entry, [ed25519], {
      networkPassphrase: config.stellarNetworkPassphrase,
      authDigestScheme: scheme,
      contextRuleIds,
      expiration,
    });
  }
  throw new Error(`No usable signer for ${signer.address}`);
}

function scvEnum(variant: string): xdr.ScVal {
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(variant)]);
}

function sameScValArgs(left: xdr.ScVal[], right: xdr.ScVal[]): boolean {
  return (
    left.length === right.length &&
    left.every((value, index) => value.toXdr("base64") === right[index]!.toXdr("base64"))
  );
}

function authorizationCallContexts(entry: xdr.SorobanAuthorizationEntry): string[] {
  const contexts: string[] = [];
  const visit = (invocation: xdr.SorobanAuthorizedInvocation): void => {
    const fn = invocation.function;
    if (fn.type === "sorobanAuthorizedFunctionTypeContractFn") {
      contexts.push(Address.fromScAddress(fn.contractFn.contractAddress).toString());
    }
    for (const child of invocation.subInvocations) visit(child);
  };
  visit(entry.rootInvocation);
  return contexts;
}

function isDefaultContextRule(rule: Record<string, unknown>): boolean {
  const context = rule.context_type;
  if (Array.isArray(context)) return context[0] === "Default";
  return Boolean(context && typeof context === "object" && (context as { tag?: unknown }).tag === "Default");
}

function ruleCallContractTarget(rule: Record<string, unknown>): string | null {
  const context = rule.context_type;
  if (Array.isArray(context)) {
    return context[0] === "CallContract" && typeof context[1] === "string"
      ? context[1]
      : null;
  }
  if (context && typeof context === "object") {
    const typed = context as { tag?: unknown; values?: unknown[] };
    return typed.tag === "CallContract" && typeof typed.values?.[0] === "string"
      ? typed.values[0]
      : null;
  }
  return null;
}

function nativeCallContractTarget(value: unknown): string | null {
  if (Array.isArray(value)) {
    return value[0] === "CallContract" && typeof value[1] === "string"
      ? value[1]
      : null;
  }
  if (value && typeof value === "object") {
    const typed = value as { tag?: unknown; values?: unknown[] };
    return typed.tag === "CallContract" && typeof typed.values?.[0] === "string"
      ? typed.values[0]
      : null;
  }
  return null;
}

function ruleContainsExternalSigner(
  rule: Record<string, unknown>,
  verifier: string,
  publicKeyHex: string,
): boolean {
  return (
    Array.isArray(rule.signers) &&
    rule.signers.some((signer) => isExternalSigner(signer, verifier, publicKeyHex))
  );
}

function isExternalSigner(
  signer: unknown,
  verifier: string,
  publicKeyHex?: string,
): boolean {
  const parts = signerParts(signer);
  if (!parts || parts.verifier !== verifier) return false;
  return publicKeyHex === undefined || bytesToHex(parts.keyData) === publicKeyHex.toLowerCase();
}

function sameNativeSigner(left: unknown, right: unknown): boolean {
  const leftParts = signerParts(left);
  const rightParts = signerParts(right);
  return Boolean(
    leftParts &&
      rightParts &&
      leftParts.verifier === rightParts.verifier &&
      bytesToHex(leftParts.keyData) === bytesToHex(rightParts.keyData),
  );
}

function signerParts(
  signer: unknown,
): { verifier: string; keyData: Uint8Array } | null {
  let tag: unknown;
  let verifier: unknown;
  let keyData: unknown;
  if (Array.isArray(signer)) {
    [tag, verifier, keyData] = signer;
  } else if (signer && typeof signer === "object") {
    const typed = signer as { tag?: unknown; values?: unknown[] };
    tag = typed.tag;
    verifier = typed.values?.[0];
    keyData = typed.values?.[1];
  }
  const bytes = toUint8Array(keyData);
  if (tag !== "External" || typeof verifier !== "string" || !bytes) return null;
  return { verifier, keyData: bytes };
}

function toUint8Array(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value;
  if (Array.isArray(value) && value.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)) {
    return Uint8Array.from(value as number[]);
  }
  if (value && typeof value === "object") {
    const numericEntries = Object.entries(value)
      .filter(([key]) => /^\d+$/.test(key))
      .sort(([left], [right]) => Number(left) - Number(right));
    if (numericEntries.length > 0 && numericEntries.every(([, byte]) => Number.isInteger(byte))) {
      return Uint8Array.from(numericEntries.map(([, byte]) => Number(byte)));
    }
  }
  return null;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function isEmptyCollection(value: unknown): boolean {
  if (value instanceof Map) return value.size === 0;
  if (Array.isArray(value)) return value.length === 0;
  if (value && typeof value === "object") return Object.keys(value).length === 0;
  return value === null || value === undefined;
}
