import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { Keypair, Contract, TransactionBuilder, nativeToScVal, scValToNative } from "@stellar/stellar-sdk";
import { Server as RpcServer, Api } from "@stellar/stellar-sdk/rpc";
import {
  decodePaymentResponseHeader,
  wrapFetchWithPayment,
  x402Client,
} from "@x402/fetch";
import { STELLAR_TESTNET_CAIP2, createEd25519Signer } from "@x402/stellar";
import { ExactStellarScheme } from "@x402/stellar/exact/client";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootEnv = path.resolve(__dirname, "../../.env");
if (fs.existsSync(rootEnv)) dotenv.config({ path: rootEnv });

const API_URL = process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
const RPC_URL = process.env.STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org";
const HORIZON_URL = process.env.STELLAR_HORIZON_URL ?? "https://horizon-testnet.stellar.org";
const PASSPHRASE = process.env.STELLAR_NETWORK_PASSPHRASE ?? "Test SDF Network ; September 2015";
const USDC_SAC =
  process.env.USDC_SAC_CONTRACT_ID ??
  "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

interface AlphaSignal {
  market_ticker: string;
  symbol: string;
  cadence_secs: number;
  seconds_left: number;
  price_to_beat: string | null;
  twap_60s?: string;
  reflector_twap_60s: string | null;
  price_source?: string;
  oracle_source?: string;
  market_up_ask: string | null;
  market_down_ask: string | null;
  model_up_prob: string;
  recommended_side: "up" | "down";
  edge_bps: number;
}

async function getUsdcBalanceStroops(address: string): Promise<bigint> {
  try {
    const rpc = new RpcServer(RPC_URL);
    const account = await rpc.getAccount(address);
    const token = new Contract(USDC_SAC);
    const tx = new TransactionBuilder(account, {
      fee: "100",
      networkPassphrase: PASSPHRASE,
    })
      .addOperation(token.call("balance", nativeToScVal(address, { type: "address" })))
      .setTimeout(15)
      .build();
    const sim = await rpc.simulateTransaction(tx);
    if (Api.isSimulationSuccess(sim) && sim.result?.retval) {
      return BigInt(scValToNative(sim.result.retval) as bigint | number | string);
    }
  } catch {
    // Account unfunded or no trustline
  }
  return 0n;
}

async function main(): Promise<void> {
  // 1. Load or generate a Stellar Testnet agent keypair
  const secret = process.env.X402_AGENT_SECRET_KEY;
  const agentKeypair =
    secret && secret.startsWith("S") ? Keypair.fromSecret(secret) : Keypair.random();

  console.log("==================================================");
  console.log("d5markets Autonomous x402 Trading Agent (Stellar)");
  console.log("==================================================");
  console.log("Agent Public Key:", agentKeypair.publicKey());
  console.log("API Endpoint:    ", API_URL);

  if (!secret) {
    console.log("No X402_AGENT_SECRET_KEY provided — funding ephemeral Testnet account via Friendbot...");
    await fetch(`https://friendbot.stellar.org?addr=${encodeURIComponent(agentKeypair.publicKey())}`).catch(
      () => undefined,
    );
  }

  // 2. Discover x402 payment requirements (free endpoint)
  const infoRes = await fetch(`${API_URL}/trade-api/v1/x402/info`);
  if (!infoRes.ok) {
    throw new Error(`Failed to fetch x402 info: ${infoRes.status}`);
  }
  const info = await infoRes.json();
  console.log("\n[1/4] Discovered x402 capabilities:", JSON.stringify(info, null, 2));

  // 3. Probe the paywalled alpha-signal endpoint to inspect the HTTP 402 PaymentRequired challenge
  const probeRes = await fetch(`${API_URL}/trade-api/v1/x402/alpha-signal`);
  console.log(`\n[2/4] Probe GET /x402/alpha-signal -> HTTP ${probeRes.status}`);
  const payReqHeader = probeRes.headers.get("payment-required");
  if (payReqHeader) {
    const decodedChallenge = JSON.parse(Buffer.from(payReqHeader, "base64").toString("utf8"));
    console.log("      402 Payment Requirements:", JSON.stringify(decodedChallenge.accepts, null, 2));
  }

  // Check Testnet USDC balance before attempting live on-chain Soroban settlement
  const usdcBalance = await getUsdcBalanceStroops(agentKeypair.publicKey());
  console.log(`      Agent Testnet USDC balance: ${(Number(usdcBalance) / 1e7).toFixed(4)} USDC`);

  if (usdcBalance < 300_000n) {
    console.log("\n[!] Agent wallet needs at least 0.03 Testnet USDC ($0.01 signal + $0.02 order)");
    console.log("    to settle live Soroban x402 transactions.");
    console.log("    To run end-to-end on Testnet:");
    console.log("      1. Fund XLM via Friendbot & add a USDC trustline (issuer GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5)");
    console.log("      2. Get Testnet USDC from https://faucet.circle.com/ (select Stellar Testnet)");
    console.log("      3. Export X402_AGENT_SECRET_KEY=S... and re-run `pnpm --filter x402-agent start`");
    return;
  }

  // 4. Configure @x402/fetch + @x402/stellar client to automatically pay 402 challenges
  const signer = createEd25519Signer(agentKeypair.secret(), STELLAR_TESTNET_CAIP2);
  const client = new x402Client().register(
    STELLAR_TESTNET_CAIP2,
    new ExactStellarScheme(signer, { url: RPC_URL, horizonUrl: HORIZON_URL }),
  );
  const fetchWithPay = wrapFetchWithPayment(fetch, client);

  // 5. Pay $0.01 USDC for live Reflector + Orderbook Alpha Signal
  console.log("\n[3/4] Paying $0.01 USDC via x402 for GET /x402/alpha-signal...");
  const signalRes = await fetchWithPay(`${API_URL}/trade-api/v1/x402/alpha-signal`);
  if (!signalRes.ok) {
    throw new Error(`alpha-signal failed: ${signalRes.status} ${await signalRes.text()}`);
  }
  const signalReceipt = signalRes.headers.get("payment-response");
  if (signalReceipt) {
    const settled = decodePaymentResponseHeader(signalReceipt);
    console.log(
      `      x402 Settled Tx: https://stellar.expert/explorer/testnet/tx/${settled.transaction}`,
    );
  }
  const signalBody = (await signalRes.json()) as { signals: AlphaSignal[] };
  const sorted = [...signalBody.signals].sort((a, b) => b.edge_bps - a.edge_bps);
  const top = sorted[0];
  if (!top) {
    console.log("      No open windows returned.");
    return;
  }
  console.log(
    `      Top Signal: ${top.market_ticker} -> ${top.recommended_side.toUpperCase()} (edge: ${top.edge_bps} bps, TWAP: ${top.twap_60s ?? top.reflector_twap_60s ?? "—"}, source: ${top.price_source ?? top.oracle_source ?? "unknown"})`,
  );

  // 6. Pay $0.02 USDC execution fee + place $2.00 trade via x402
  console.log(`\n[4/4] Paying $0.02 USDC via x402 to execute ${top.recommended_side.toUpperCase()} on ${top.market_ticker}...`);
  const orderRes = await fetchWithPay(`${API_URL}/trade-api/v1/x402/agent-order`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-agent-address": agentKeypair.publicKey(),
    },
    body: JSON.stringify({
      market_ticker: top.market_ticker,
      outcome: top.recommended_side,
      amount_dollars: 2,
    }),
  });
  if (!orderRes.ok) {
    const errText = await orderRes.text();
    throw new Error(
      `agent-order failed: ${orderRes.status} ${errText}. The verified payer needs demo buying power; set X402_AGENT_DEMO_SEED_DOLLARS on the API for local demos.`,
    );
  }
  const orderReceipt = orderRes.headers.get("payment-response");
  if (orderReceipt) {
    const settled = decodePaymentResponseHeader(orderReceipt);
    console.log(
      `      x402 Settled Tx: https://stellar.expert/explorer/testnet/tx/${settled.transaction}`,
    );
  }
  const orderBody = await orderRes.json();
  console.log("      Trade Executed:", JSON.stringify(orderBody, null, 2));
}

main().catch((err) => {
  console.error("[x402-agent] Error:", err);
  process.exit(1);
});
