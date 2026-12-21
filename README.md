# d5markets — Fast 5-Minute Prediction Markets on Stellar

**d5markets** is a 5- and 15-minute directional interval-market terminal on **Stellar Testnet**. Guest sessions match off-chain with demo cash. Passkey users can deploy a secp256r1 smart account, deposit Testnet USDC into `D5Vault`, and mirror vault-funded crypto fills with on-chain `mint_pair`. The repo also ships deployed Soroban contracts (`D5Vault`, `OracleGuard`, `MarketSettlement`), Reflector SEP-40 price reads for crypto, OracleGuard window settlement with a labeled local-TWAP fallback, and **x402 (`@x402/stellar`)** agent payments.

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
│   └── web/                    # Next.js 16 + Tailwind + lightweight-charts + verified WebAuthn passkeys
├── examples/x402-agent/        # Autonomous AI trading agent paying USDC via HTTP 402 (@x402/fetch)
└── scripts/deploy-testnet.sh   # Builds, deploys, initializes, and wires all 3 contracts on Testnet
```

---

## Deployed Stellar Testnet Contracts

| Contract | Testnet Address | Role |
| :--- | :--- | :--- |
| **`D5Vault`** | `CCSPWYSW4WNKRWNU3KEKXWEORQ4TGLC6IF65PULDA7E4JCOSZAVMN7I6` | Holds Testnet USDC SAC (`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`), locks window pools, distributes maker rebates & protocol fees |
| **`OracleGuard`** | `CBVI4CSQNFP3ARJ6V6RJ7KEIIKJTIMDVYPQHUQ34R5GSKHNI7NAL6KPJ` | Queries Reflector SEP-40 (`CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63`) for 60s TWAP/Median with staleness guards. Optional `SECONDARY_ORACLE_ID` enables a cross-oracle deviation check at deploy time; leave it unset for single-oracle Testnet. |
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
pnpm --filter api prisma:generate
# Optional: persist users, passkeys, windows, orders, and fills across API restarts
pnpm --filter api prisma:migrate
```
If `DATABASE_URL` is unset, the API logs a warning and keeps matching state in memory.

On boot the API seeds labeled **Demo** takes and fills with stable IDs so `/feed` looks active without claiming organic users. Restarts do not duplicate those rows when Postgres persistence is enabled.

Boost step sizes used by the matching engine: BTC `$100`, ETH `$10`, SOL `$1`, XLM `$0.01`, AAPL/NVDA `$1`. OPENAI Boost is disabled. Max Boost payout is `100×` stake.

`SECONDARY_ORACLE_ID` is optional. `scripts/deploy-testnet.sh` passes it to `OracleGuard.initialize` only when set. The API reports the configured value on `/trade-api/v1/exchange/status` and continues single-oracle reads when it is empty.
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

## Railway

The API service should keep using `apps/api/Dockerfile`. After attaching Railway Postgres, set `DATABASE_URL` on the API service. On boot the start command runs `prisma migrate deploy` (falling back to `prisma db push`) and then hydrates the in-memory matching engine from Postgres.

Deploy `apps/mm-bot` as a second service from the same repo:

- Dockerfile path: `Dockerfile.mm-bot` (or `apps/mm-bot/Dockerfile`)
- Healthcheck path: `/health` (the bot listens on Railway `PORT`)
- Required variables: `API_URL`, `WS_URL`, `MM_BOT_AUTH_SECRET`
- Optional demo volume: `ENABLE_DEMO_TAKER=true` (off by default; demo bot accounts stay off the leaderboard)

