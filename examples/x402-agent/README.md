# d5markets Autonomous x402 Trading Agent

Demonstrates Stellar's **x402** (`HTTP 402 Payment Required`) machine-payment rails using `@x402/fetch` and `@x402/stellar` on Stellar Testnet.

## Flow
1. `GET /trade-api/v1/x402/info` — Free discovery of supported `stellar:testnet` USDC SAC asset & payTo address.
2. `GET /trade-api/v1/x402/alpha-signal` — Pays **$0.01 USDC** via Soroban authorization entry to fetch live Reflector 60s TWAP & orderbook edge signals.
3. `POST /trade-api/v1/x402/agent-order` — Pays **$0.02 USDC** execution fee. The API binds the order to the verified Stellar payer and spends that payer's demo buying power on the off-chain matching engine. New payers start with $0 demo cash unless `X402_AGENT_DEMO_SEED_DOLLARS` is set for local demos.

## Run
```bash
# Make sure apps/api is running on http://localhost:4000
pnpm --filter x402-agent start

# With a Testnet-USDC-funded agent secret key:
X402_AGENT_SECRET_KEY=S... pnpm --filter x402-agent start
```
