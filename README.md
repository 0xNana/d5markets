# d5markets — Fast 5-Minute Prediction Markets on Stellar

**d5markets** adapts the high-speed, 5-/15-/60-minute directional interval-market trading experience onto **Stellar Soroban**, pairing Passkey Smart Accounts (`secp256r1` + delegated sessions), **Reflector SEP-40** multi-oracle TWAP/median price guards, **$1.00** fully collateralized binary settlement, **Boost** (up to 100×) spread options, **Bundles**, and **x402 (`@x402/stellar`)** autonomous AI agent payment rails.

Built for **Stellar Hacks: Full Orbit**.

---

## Architecture

```
d5markets/
├── contracts/                  # Soroban Rust smart contracts (soroban-sdk 28 / OpenZeppelin stellar-*)
│   ├── vault/                  # D5Vault: USDC SAC escrow, pool locking, maker rebates & fees
│   ├── oracle-guard/           # OracleGuard: Reflector SEP-40 60s TWAP/median + deviation guard
│   └── market-settlement/      # MarketSettlement: windows, Up tie rule, mint_pair, Boost, batch payouts
├── packages/shared/            # @d5markets/shared: TypeScript types, fee/Boost/ELO math, Zod schemas
├── apps/
│   ├── api/                    # Express + WebSocket matching engine, window scheduler, @x402/stellar routes
│   ├── mm-bot/                 # Automated Market Maker quoting 3-level 1c–99c ladders via WS + batch REST
│   └── web/                    # Next.js 16 + Tailwind + lightweight-charts + Passkey Smart Accounts
├── examples/x402-agent/        # Autonomous AI trading agent paying USDC via HTTP 402 (@x402/fetch)
└── scripts/deploy-testnet.sh   # Builds, deploys, initializes, and wires all 3 contracts on Testnet
```

---

## Deployed Stellar Testnet Contracts

| Contract | Testnet Address | Role |
| :--- | :--- | :--- |
| **`D5Vault`** | `CCSPWYSW4WNKRWNU3KEKXWEORQ4TGLC6IF65PULDA7E4JCOSZAVMN7I6` | Holds Testnet USDC SAC (`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`), locks window pools, distributes maker rebates & protocol fees |
| **`OracleGuard`** | `CBVI4CSQNFP3ARJ6V6RJ7KEIIKJTIMDVYPQHUQ34R5GSKHNI7NAL6KPJ` | Queries Reflector SEP-40 (`CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63`) for 60s TWAP/Median with staleness & cross-oracle deviation guards |
| **`MarketSettlement`** | `CAVK3Q3IZOIONZCL3VHXP75XBKNW6O6NIKEUP3ICIKFBHKOPZCO3HVGW` | Series (`BTC5M`, `BTC15M`, `ETH5M`, `SOL5M`, `XLM5M`), binary pairs, Boost orders, `Up` tie rule (`final >= target`), batch payouts |

---

## Quickstart (Local Full-Stack)

### 1. Prerequisites
* Node.js `>= 22`, `pnpm` `>= 10`, Docker (`redis` + `postgres`), Rust + `stellar-cli` (for contract changes)

### 2. Environment & Infrastructure
```bash
cp .env.example .env
docker compose up -d
pnpm install
```
*(Deployed Testnet contract IDs are already populated in `.env`, `apps/api/.env`, and `apps/web/.env.local`; run `pnpm deploy:testnet` to deploy fresh instances.)*

### 3. Build & Run Everything
```bash
# Build shared types, API, MM bot, x402 agent, and Next.js frontend
pnpm build

# Terminal 1 — Matching Engine, Window Scheduler, WS & x402 API (port 4000)
pnpm --filter api dev

# Terminal 2 — Automated Market Maker Bot
pnpm --filter mm-bot dev

# Terminal 3 — Next.js Trading Terminal (port 3000)
pnpm --filter web dev
```

### 4. Run the Autonomous x402 AI Agent
```bash
# Probes /trade-api/v1/x402/info & HTTP 402 challenge; pays USDC when funded via X402_AGENT_SECRET_KEY
pnpm --filter x402-agent start
```

---

## Testing
```bash
# Soroban smart contract unit + WASM integration tests
pnpm contracts:test

# Typecheck & build all JS/TS packages
pnpm build
```
