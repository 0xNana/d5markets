import express, { type Router } from "express";
import { paymentMiddleware, x402ResourceServer } from "@x402/express";
import { HTTPFacilitatorClient, type FacilitatorClient, type RoutesConfig } from "@x402/core/server";
import type {
  Network,
  PaymentPayload,
  PaymentRequirements,
  SettleResponse,
  SupportedResponse,
  VerifyResponse,
} from "@x402/core/types";
import { STELLAR_PUBNET_CAIP2, STELLAR_TESTNET_CAIP2, createEd25519Signer } from "@x402/stellar";
import { ExactStellarScheme as ExactStellarServerScheme } from "@x402/stellar/exact/server";
import { ExactStellarScheme as ExactStellarFacilitatorScheme } from "@x402/stellar/exact/facilitator";
import { MarketQuickBuySchema } from "@d5markets/shared";
import { config } from "../config.js";
import type { MatchingEngine } from "../services/matching-engine.js";
import type { StellarClient } from "../services/stellar-client.js";
import { extractVerifiedPayerAddress } from "../services/x402-payer.js";

/**
 * In-process Stellar x402 Facilitator backed by @x402/stellar/exact/facilitator
 * and the d5markets Operator signer so Testnet x402 payments verify & settle natively
 * on Soroban without needing an external facilitator service.
 */
class LocalStellarFacilitatorClient implements FacilitatorClient {
  private readonly network: Network;
  private readonly facilitator: ExactStellarFacilitatorScheme;

  constructor(secretKey: string, network: Network) {
    this.network = network;
    const signer = createEd25519Signer(secretKey, network);
    this.facilitator = new ExactStellarFacilitatorScheme([signer], {
      rpcConfig: {
        url: config.stellarRpcUrl,
        horizonUrl: config.stellarHorizonUrl,
      },
      areFeesSponsored: true,
    });
  }

  async verify(
    paymentPayload: PaymentPayload,
    paymentRequirements: PaymentRequirements,
  ): Promise<VerifyResponse> {
    return this.facilitator.verify(paymentPayload, paymentRequirements);
  }

  async settle(
    paymentPayload: PaymentPayload,
    paymentRequirements: PaymentRequirements,
  ): Promise<SettleResponse> {
    return this.facilitator.settle(paymentPayload, paymentRequirements);
  }

  async getSupported(): Promise<SupportedResponse> {
    const extra = this.facilitator.getExtra(this.network);
    const signers = this.facilitator.getSigners(this.network);
    return {
      kinds: [
        {
          x402Version: 2,
          scheme: "exact",
          network: this.network,
          ...(extra ? { extra } : {}),
        },
      ],
      extensions: [],
      signers: {
        [this.network]: signers,
      },
    };
  }
}

export function createX402Router(engine: MatchingEngine, stellar: StellarClient): Router {
  const router = express.Router();
  const network: Network =
    config.stellarNetwork === "pubnet" ? STELLAR_PUBNET_CAIP2 : STELLAR_TESTNET_CAIP2;

  const payTo =
    config.x402PayToAddress ||
    config.feeCollectorPublicKey ||
    "GDF2KGOPIPIW7WEHA3ZJKELPEGP7ZWUBHLWSAXJPCWM5GFEMCRQSDPX4";

  const useExternalFacilitator =
    process.env.X402_USE_EXTERNAL_FACILITATOR === "true" &&
    Boolean(config.x402FacilitatorUrl) &&
    config.x402FacilitatorUrl !== "local";

  // Free discovery endpoint for AI agents
  router.get("/info", (_req, res) => {
    res.json({
      protocol: "x402",
      version: 2,
      network,
      asset: config.usdcSacContractId,
      payTo,
      facilitatorMode: useExternalFacilitator
        ? config.x402FacilitatorUrl
        : "in-process-stellar-facilitator",
      endpoints: [
        {
          method: "GET",
          path: "/trade-api/v1/x402/alpha-signal",
          price: "$0.01",
          description: "Live 60s TWAP with honest price_source, orderbook imbalance & edge signal for active d5 windows",
        },
        {
          method: "POST",
          path: "/trade-api/v1/x402/agent-order",
          price: "$0.02",
          description: "Pay-per-execution autonomous AI agent order entry on d5markets",
        },
      ],
    });
  });

  // Configure facilitator client: default to in-process Stellar facilitator when OPERATOR_SECRET_KEY is configured
  let facilitatorClient: FacilitatorClient;
  if (!useExternalFacilitator && config.operatorSecretKey.startsWith("S")) {
    facilitatorClient = new LocalStellarFacilitatorClient(config.operatorSecretKey, network);
  } else {
    facilitatorClient = new HTTPFacilitatorClient({
      url:
        config.x402FacilitatorUrl === "local" || !config.x402FacilitatorUrl
          ? "https://x402.org/facilitator"
          : config.x402FacilitatorUrl,
    });
  }

  const resourceServer = new x402ResourceServer(facilitatorClient).register(
    network,
    new ExactStellarServerScheme(),
  );

  const routes: RoutesConfig = {
    "GET /alpha-signal": {
      accepts: {
        scheme: "exact",
        price: "$0.01",
        network,
        payTo,
      },
      description: "Live TWAP with honest price_source + orderbook edge signal across active d5 windows",
      mimeType: "application/json",
    },
    "POST /agent-order": {
      accepts: {
        scheme: "exact",
        price: "$0.02",
        network,
        payTo,
      },
      description: "Autonomous AI agent quick-buy execution on d5markets",
      mimeType: "application/json",
    },
  };

  router.use(paymentMiddleware(routes, resourceServer, undefined, undefined, true));

  router.get("/alpha-signal", async (_req, res) => {
    const openMarkets = engine
      .getMarkets({ status: "open" })
      .filter((market) => engine.series.get(market.series_ticker)?.status === "active");
    const symbols = Array.from(new Set(openMarkets.map((m) => m.symbol)));
    await Promise.all(symbols.map((sym) => stellar.fetchSpotPrice(sym)));

    const signals = openMarkets.flatMap((m) => {
      const priceSource = stellar.getPriceSource(m.symbol);
      if (!priceSource) return [];
      const target = Number(m.price_to_beat ?? 0);
      const twap = stellar.getTwap60s(m.symbol);
      const deltaPct = target > 0 ? ((twap - target) / target) * 100 : 0;
      const impliedUpProb = Number(m.up_ask ?? m.up_bid ?? "0.50");
      // Simple fair probability heuristic from distance to target and seconds remaining
      const secsLeft = Math.max(1, Math.floor((m.close_ts_ms - Date.now()) / 1000));
      const modelUpProb = Math.min(
        0.95,
        Math.max(0.05, 0.5 + deltaPct * 1.8 * (300 / Math.max(secsLeft, 30))),
      );
      const edgeUp = modelUpProb - impliedUpProb;
      const recommendedSide = edgeUp >= 0 ? "up" : "down";
      const twapStr = twap.toFixed(4);

      return {
        market_ticker: m.ticker,
        symbol: m.symbol,
        cadence_secs: m.cadence_secs,
        seconds_left: secsLeft,
        price_to_beat: m.price_to_beat,
        twap_60s: twapStr,
        price_source: priceSource,
        oracle_source: priceSource,
        reflector_twap_60s: priceSource === "reflector" ? twapStr : null,
        strike_source: m.strike_source,
        settlement_source: m.settlement_source,
        delta_pct: deltaPct.toFixed(4),
        market_up_ask: m.up_ask,
        market_down_ask: m.down_ask,
        model_up_prob: modelUpProb.toFixed(3),
        recommended_side: recommendedSide,
        edge_bps: Math.round(Math.abs(edgeUp) * 10_000),
      };
    });

    res.json({
      generated_ts_ms: Date.now(),
      oracle: config.reflectorOracleId,
      oracle_guard: config.oracleGuardContractId || null,
      signals,
    });
  });

  router.post("/agent-order", async (req, res) => {
    const parsed = MarketQuickBuySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ code: "INVALID_ORDER", message: parsed.error.message });
      return;
    }

    let payer: string;
    try {
      payer = extractVerifiedPayerAddress(req);
    } catch (err) {
      res.status(401).json({
        code: "UNVERIFIED_PAYER",
        message: (err as Error).message,
      });
      return;
    }

    const claimedAgent = req.header("x-agent-address");
    if (claimedAgent && claimedAgent !== payer) {
      res.status(403).json({
        code: "PAYER_MISMATCH",
        message: "x-agent-address must match the verified x402 payer",
        payer,
      });
      return;
    }

    const agentUser = engine.ensureUser({
      username: `Agent_${payer.slice(0, 6)}`,
      stellarAddress: payer,
      initialCashStroops: 0n,
      initialCreditStroops: 0n,
    });

    if (
      config.x402AgentDemoSeedDollars > 0 &&
      engine.getAvailableBuyingPowerStroops(agentUser) <
        BigInt(Math.round(parsed.data.amount_dollars * 10_000_000))
    ) {
      const seed = Math.min(config.x402AgentDemoSeedDollars, 1_000);
      agentUser.cashStroops += BigInt(Math.round(seed * 10_000_000));
      engine.markDirty();
    }

    if (engine.getAvailableBuyingPowerStroops(agentUser) <= 0n) {
      res.status(400).json({
        code: "INSUFFICIENT_DEMO_BALANCE",
        message:
          "Verified payer has no demo buying power for off-chain execution. Fund this Stellar address on a signed-in demo account, or set X402_AGENT_DEMO_SEED_DOLLARS for local agent demos.",
        payer,
      });
      return;
    }

    try {
      const result = await engine.quickMarketTrade(agentUser.userId, parsed.data);
      res.status(201).json({
        executed_via: "x402",
        payer,
        agent_user_id: agentUser.userId,
        settlement: "off-chain-demo-matching",
        ...result,
      });
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode ?? 400;
      const code = (err as { code?: string }).code ?? "ORDER_REJECTED";
      res.status(status).json({ code, message: (err as Error).message, payer });
    }
  });

  return router;
}
