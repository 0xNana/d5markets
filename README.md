# d5markets — 5- and 15-minute prediction markets on Stellar

**d5markets** is a short-duration prediction market terminal on **Stellar Testnet**. Traders take **Up** or **Down** on 5- and 15-minute windows. Humans sign in with a **secp256r1 passkey smart account**. Autonomous agents pay per request over **x402** (`@x402/stellar`).

Built for **Stellar Hacks: Full Orbit**.

| Live surface | URL |
| :--- | :--- |
| Web app | [https://d5markets.xyz](https://d5markets.xyz) |
| API process liveness | [https://api-production-a6e01595.up.railway.app/health](https://api-production-a6e01595.up.railway.app/health) |
| Exchange status | [https://api-production-a6e01595.up.railway.app/trade-api/v1/exchange/status](https://api-production-a6e01595.up.railway.app/trade-api/v1/exchange/status) |
| Trading terminal | [https://app.d5markets.xyz/trade](https://app.d5markets.xyz/trade) |
| Product docs | [https://docs.d5markets.xyz](https://docs.d5markets.xyz) |
| Vercel fallback | [https://d5markets.vercel.app](https://d5markets.vercel.app) |

Order matching still runs in the API, but crypto fills require contract settlement in production Testnet. A supported fill on a confirmed crypto window is recorded and broadcast only after `MarketSettlement` confirms `mint_pair` or `transfer_position`; a failed or unsupported chain operation creates no local fill. Set `ENABLE_ONCHAIN_FILL_MIRROR=false` for a deliberate rollback. Stock and AI markets remain demo-only because they have no deployed oracle-backed settlement path.

---

## Why Stellar

Short windows need cheap, frequent settlement proofs and wallets that do not interrupt a 5-minute clock. Stellar gives d5markets:

- **Soroban contracts** for vault escrow, oracle-guarded window prices, and window lifecycle.
- **Reflector SEP-40** crypto prices on Testnet.
- **Passkey smart accounts** (`smart-account-kit`) so a trader can authorize with Face ID / Touch ID instead of a seed phrase.
- **x402 HTTP 402** so an AI agent can pay Testnet USDC and call a trading API without a custom checkout flow.

---

## Architecture

```mermaid
flowchart LR
  subgraph vercel [Vercel]
    Web["apps/web<br/>Next.js 16 terminal"]
  end

  subgraph railway [Railway]
    API["apps/api<br/>Express + WS matching engine"]
    PG[("Postgres / Prisma")]
    Redis[("Redis")]
    MM["apps/mm-bot<br/>3-level CLOB quotes"]
    Taker["optional demo taker<br/>ENABLE_DEMO_TAKER"]
  end

  subgraph stellar [Stellar Testnet]
    Vault["D5Vault"]
    Guard["OracleGuard"]
    Settle["MarketSettlement"]
    USDC["Circle USDC SAC"]
    Reflector["Reflector CEX oracle"]
    Smart["Passkey smart accounts"]
  end

  Web -->|REST + WebSocket| API
  API --> PG
  API --> Redis
  MM -->|quotes + WS| API
  Taker -->|demo fills| API
  API -->|open_window / settle_window / mint_pair| Settle
  API -->|compute_window_price| Guard
  Guard --> Reflector
  Web -->|passkey deposit| Vault
  Vault --> USDC
  Smart --> Vault
  Settle --> Vault
```

```
d5markets/
├── contracts/                  # Soroban Rust (soroban-sdk 28, OpenZeppelin stellar-*)
│   ├── vault/                  # D5Vault: USDC SAC escrow, pool locking, rebates, fees
│   ├── oracle-guard/           # OracleGuard: Reflector SEP-40 TWAP/median + staleness guard
│   └── market-settlement/      # MarketSettlement: windows, mint_pair, Boost, batch payouts
├── packages/shared/            # Types, fee/Boost/Elo math, Zod schemas
├── apps/
│   ├── api/                    # Matching engine, window scheduler, x402, smart-account relayer
│   ├── mm-bot/                 # Market maker quoting 3-level ladders; optional demo taker
│   └── web/                    # Next.js 16 trading terminal, passkeys, docs
├── examples/x402-agent/        # Reference agent that pays HTTP 402 with Testnet USDC
└── scripts/deploy-testnet.sh   # Build, deploy, initialize, and wire the three contracts
```

---

## Deployed Stellar Testnet contracts

| Contract | Testnet ID | Role |
| :--- | :--- | :--- |
| **D5Vault** | [`CCSPWYSW4WNKRWNU3KEKXWEORQ4TGLC6IF65PULDA7E4JCOSZAVMN7I6`](https://stellar.expert/explorer/testnet/contract/CCSPWYSW4WNKRWNU3KEKXWEORQ4TGLC6IF65PULDA7E4JCOSZAVMN7I6) | Holds Circle Testnet USDC, tracks available balances, locks window pools, routes fees and maker rebates |
| **OracleGuard** | [`CA4B7J6DV3XE6O3XI26HHTHY25QJMLXGMBX52BQJQB5GP76I5CINVHX7`](https://stellar.expert/explorer/testnet/contract/CA4B7J6DV3XE6O3XI26HHTHY25QJMLXGMBX52BQJQB5GP76I5CINVHX7) | Reads Reflector SEP-40, computes 60s TWAP/median, enforces staleness. If configured, a secondary feed must be available and fresh before a window price is accepted |
| **MarketSettlement** | [`CDTH3LISCHWXL2IXWTP5XTZNRNREVVE4DMICTDRLFUOPL433WHTRBYE6`](https://stellar.expert/explorer/testnet/contract/CDTH3LISCHWXL2IXWTP5XTZNRNREVVE4DMICTDRLFUOPL433WHTRBYE6) | Crypto series `BTC5M`, `BTC15M`, `ETH5M`, `SOL5M`, `XLM5M`; `open_window` / `settle_window`; `mint_pair`; Boost; batch payouts |
| **D5 Pyth Secondary Oracle** | [`CDMEJYWWAPUZVAMZHF3LU6VL4XF7IB23TQU2MYQITG4CIFLFBFKYJD4A`](https://stellar.expert/explorer/testnet/contract/CDMEJYWWAPUZVAMZHF3LU6VL4XF7IB23TQU2MYQITG4CIFLFBFKYJD4A) | Verifies signed Pyth Lazer BTC, ETH, and SOL payloads onchain and exposes 8-decimal SEP-40 prices |
| **Legacy RedStone multi-feed adapter** | [`CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3`](https://stellar.expert/explorer/testnet/contract/CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3) | Deployed, but not used by the active oracle router |
| **D5 Secondary Oracle Router** | [`CAA623V4VIQIJH3OV2LQ6JTDEOQ4RKS5CWDL5HD4V3XR7CTW446EZO47`](https://stellar.expert/explorer/testnet/contract/CAA623V4VIQIJH3OV2LQ6JTDEOQ4RKS5CWDL5HD4V3XR7CTW446EZO47) | Routes BTC, ETH, and SOL to the Pyth adapter; routes XLM to Reflector |
| **Circle Testnet USDC SAC** | [`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) | Settlement asset for vault deposits and x402 payments |
| **Reflector CEX Oracle** | [`CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63`](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63) | SEP-40 crypto oracle used by OracleGuard |

OracleGuard reads Reflector SEP-40 history for each window boundary. Reflector Testnet `prices()` accepts at most 20 records, and Pulse samples land on a five-minute cadence, so the live guard must keep `lookback_records <= 20`, `window_secs = 300`, and `min_samples = 1`. If a secondary oracle is configured, Pyth's signed updates cover BTC, ETH, and SOL and are cross-checked against Reflector with a 300-second staleness limit and a 200-basis-point deviation limit. XLM is available on-chain from Reflector through both the primary and router paths, so it remains single-source and is not an independent cross-check. The API uses `PYTH_API_KEY`; no RedStone gateway credential is required. After a deploy, the admin can refresh those bounds with `scripts/update-oracle-guard-params.sh`.

### Verified OracleGuard windows (2026-12-25)

The API reported these 5-minute windows as settled by OracleGuard. All four open and settlement hashes were confirmed directly through Stellar Testnet RPC.

| Window | Outcome | Strike → final | Open transaction | Settlement transaction |
| :--- | :--- | :--- | :--- | :--- |
| `btc-5m-261225-1815-1820` | Up | `49339.4738 → 49360.5108` | [confirmed](https://stellar.expert/explorer/testnet/tx/86505fb767ab29b22b94473b4ba37557d0867cc358358eb902e8e5acc19057c5) | [confirmed](https://stellar.expert/explorer/testnet/tx/d365be0ff85f887f3182fc230f0896fdee30d8a3b87017c94e5c464064245eeb) |
| `xlm-5m-261225-1815-1820` | Up | `0.1174 → 0.1175` | [confirmed](https://stellar.expert/explorer/testnet/tx/81e2d6754e76b1af642c0292f39e5aab222ccd555bb322bd2710d85ab661f9a1) | [confirmed](https://stellar.expert/explorer/testnet/tx/98ce0a38a53d0c310b2f1bbe2f6aed647f66c4417157aad6cc259e6112d7f61a) |

Smart-account factory defaults used by the web app and API:

| Component | ID |
| :--- | :--- |
| Smart account WASM hash | `c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1` |
| WebAuthn verifier | [`CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F`](https://stellar.expert/explorer/testnet/contract/CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F) |
| Ed25519 verifier | [`CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4`](https://stellar.expert/explorer/testnet/contract/CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4) |

---

## Live markets

Active series come from `DEFAULT_SERIES` in `apps/api/src/services/matching-engine.ts` and production `GET /trade-api/v1/series`.

| Series | Asset | Cadence | Price feed | Boost | Boost step |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `btc-5m` | BTC | 5 min | Reflector last price, else Coinbase spot | Yes | `$100` |
| `btc-15m` | BTC | 15 min | Reflector last price, else Coinbase spot | Yes | `$100` |
| `eth-5m` | ETH | 5 min | Reflector last price, else Coinbase spot | Yes | `$10` |
| `sol-5m` | SOL | 5 min | Reflector last price, else Coinbase spot | Yes | `$1` |
| `xlm-5m` | XLM | 5 min | Reflector last price, else Coinbase spot | Yes | `$0.01` |

Equity and pre-IPO demo series are retired. Their existing open windows are blocked from trading and settle at their scheduled close; no new windows are opened. Settled history remains available.

Each binary contract trades from `1¢` to `99¢`. A winning contract pays `$1.00` on the matching-engine cash ledger. An unchanged close (`final >= target`) resolves **Up**.

Boost stakes `$1–$100`, caps max payout at `100×` stake, and blocks new entries and cash-outs in the final 60 seconds.

---

## On-chain vs off-chain

Judges should treat these as separate rails.

### Live on Stellar Testnet

- Crypto `MarketSettlement.open_window` and `settle_window` when the operator key is configured and confirmation succeeds. Confirmed hashes appear in the terminal rules panel and on [Stellar Expert](https://stellar.expert/explorer/testnet).
- For a crypto window with a confirmed on-chain open, the API adopts the contract's strike and waits for its confirmed settlement before resolving the market view. The contract's final price and outcome drive the displayed result and demo-ledger payout. During a chain delay the window stays in `settling`, with new trades blocked.
- Crypto strike and close prices prefer `OracleGuard.compute_window_price` / `get_window_price`. If Reflector history is too sparse, the contract records a fallback price and the API labels the window `local-twap-fallback`.
- Passkey registration verifies WebAuthn on the server, then the browser deploys or reconnects a `C...` secp256r1 smart account through `smart-account-kit` when the factory, vault, and relayer are configured.
- After bind, the API can prepare an **Ed25519 session key**. The smart account adds that signer so eligible contract calls can be authorized without another passkey prompt.
- Passkey users can fund the smart account with Testnet USDC and sign `D5Vault.deposit`. The UI links the confirmed transaction on Stellar Expert.
- Passkey signup and login install the scoped D5Vault, USDC, and settlement rules automatically. If that one-time setup is canceled, the next deposit or trade asks for a single passkey confirmation and then continues. This setup does not move USDC.
- `mint_pair` and `transfer_position` settle supported crypto fills. When `ENABLE_ONCHAIN_FILL_MIRROR=true`, the API waits for Testnet confirmation before it records a local fill; a failed or unsupported settlement is rejected. The orderbook and matching decision still run in the API.
- After a confirmed crypto `settle_window`, the API attempts `settle_payout_batch` for known on-chain trader addresses.
- x402 `GET /trade-api/v1/x402/alpha-signal` (`$0.01`) and `POST /trade-api/v1/x402/agent-order` (`$0.02`) charge real Testnet USDC.

### Off-chain today

- The CLOB and matching decisions run in `apps/api`. In chain-confirmed crypto markets, guest sessions use an isolated paper book with demo-ledger buying power, Boost, faucet credits, and demo payouts. Paper orders cannot match Vault-backed live orders, and paper fills do not change public live BBO or on-chain volume. Passkey accounts use D5Vault USDC only for supported Stellar-confirmed crypto fills and payouts; those fills require Stellar confirmation before the API records them.
- Guest sessions (`Instant Demo Session`) stay demo-only. Guest addresses are synthetic `GD5DEMO...` labels, not funded Stellar accounts.
- The demo faucet is guest-only and credits matching-engine cash. It does not mint USDC or deposit into `D5Vault`.
- `ENABLE_ONCHAIN_FILL_MIRROR` is off by default in local development and on by default for production deployments using Stellar Testnet. Set it explicitly to `false` to turn it off. When enabled, supported crypto fills wait for Testnet contract confirmation before the API updates local order and position state; unsupported fills fail closed.
- Retired equity and pre-IPO demo windows are hidden from the active catalog and blocked from trading while any already-open windows finish their scheduled closeout. Settled history remains available.
- x402 agent orders bind to the **verified Stellar payer**, then execute on the off-chain book. New payer accounts start with `$0` demo cash unless that address is funded or `X402_AGENT_DEMO_SEED_DOLLARS` is set for local demos.
- `/feed` seeds labeled **Demo** takes and fills (`MayaDemo`, `KenjiDemo`, `RioDemo`). Those rows are simulated, not organic users. Copy-trade still places a real `$5` matching-engine order for the signed-in trader.
- The 7-day leaderboard ranks demo-cash ROI from settled windows.

---

## x402 agent API

Discovery is free:

```http
GET /trade-api/v1/x402/info
```

Paid endpoints:

| Method | Path | Price | Result |
| :--- | :--- | :--- | :--- |
| `GET` | `/trade-api/v1/x402/alpha-signal` | `$0.01` Testnet USDC | 60s TWAP, honest `price_source`, order-book edge, recommended side |
| `POST` | `/trade-api/v1/x402/agent-order` | `$0.02` Testnet USDC | Quick-buy bound to the verified Stellar payer |

An optional `x-agent-address` header is accepted only when it matches that payer. Production uses an in-process Stellar facilitator. Reference client: `examples/x402-agent`.

```bash
pnpm --filter x402-agent start
X402_AGENT_SECRET_KEY=S... pnpm --filter x402-agent start
```

---

## Local development

### Prerequisites

- Node.js `>= 22` and `pnpm` `>= 10`
- Docker, for Postgres 16 and Redis 7 (`docker compose up -d`)
- Rust and [`stellar-cli`](https://developers.stellar.org/docs/tools/cli) only if you change or redeploy contracts

### Setup

```bash
cp .env.example .env
docker compose up -d
pnpm install
pnpm --filter api prisma:generate
# Optional: persist users, passkeys, windows, orders, and fills
pnpm --filter api prisma:migrate
```

If `DATABASE_URL` is unset, the API keeps matching state in memory and logs a warning.

`.env.example` already contains the live Testnet contract IDs. Run `pnpm deploy:testnet` only when you intend to deploy a fresh set.

On boot the API seeds labeled demo takes and fills with stable IDs. Restarts do not duplicate those rows when Postgres is enabled.

### Run

```bash
pnpm dev
```

From the repository root, this builds the shared package first, then starts the API, market maker, and Next.js terminal together through Turborepo. Open [http://localhost:3000](http://localhost:3000). Use `pnpm build` separately when you need production builds for all workspaces.

### Test and typecheck

```bash
pnpm typecheck
pnpm test
pnpm build
pnpm contracts:test
```

`pnpm test` runs `@d5markets/shared` and `api` unit tests. Contract tests need a Rust toolchain.

---

## Environment variables

Copy from `.env.example`. Never commit real secrets.

### Stellar and contracts

| Variable | Purpose |
| :--- | :--- |
| `STELLAR_NETWORK` | `testnet` in this submission |
| `STELLAR_RPC_URL` / `STELLAR_HORIZON_URL` | Testnet RPC and Horizon |
| `USDC_SAC_CONTRACT_ID` | Circle Testnet USDC SAC |
| `REFLECTOR_CEX_ORACLE_ID` | Reflector SEP-40 crypto oracle |
| `SECONDARY_ORACLE_ID` | SEP-40 router; BTC/ETH/SOL are cross-checked, while XLM remains Reflector-only |
| `D5_PYTH_SECONDARY_ORACLE_CONTRACT_ID` | Signed Pyth BTC/ETH/SOL adapter refreshed by the API |
| `PYTH_API_KEY` | API key for signed Pyth Lazer updates; used with `OPERATOR_SECRET_KEY` to refresh the BTC/ETH/SOL secondary oracle |
| `D5_SECONDARY_ORACLE_ROUTER_CONTRACT_ID` | SEP-40 router for Pyth BTC/ETH/SOL and Reflector XLM |
| `D5_VAULT_CONTRACT_ID` | Deployed `D5Vault` |
| `D5_ORACLE_GUARD_CONTRACT_ID` | Deployed `OracleGuard` |
| `D5_MARKET_SETTLEMENT_CONTRACT_ID` | Deployed `MarketSettlement` |
| `ORACLE_WINDOW_SECS` | OracleGuard SEP-40 history window; defaults to 300 seconds to cover Reflector's five-minute sample cadence |
| `OPERATOR_SECRET_KEY` | Operator signer for window txs and the in-process x402 facilitator |
| `MM_BOT_SECRET_KEY` | Classic market-maker account used to authorize `mint_pair` |
| `SMART_ACCOUNT_WASM_HASH` | Passkey smart-account WASM hash |
| `SMART_ACCOUNT_WEBAUTHN_VERIFIER` | secp256r1 WebAuthn verifier contract |
| `SMART_ACCOUNT_ED25519_VERIFIER` | Ed25519 session-key verifier contract |
| `ENABLE_SMART_ACCOUNT_RELAYER` | Fee-sponsor relayer at `/trade-api/v1/relayer` |
| `ENABLE_ONCHAIN_TX` | Set `false` to skip operator window transactions |
| `ENABLE_ONCHAIN_FILL_MIRROR` | Require Testnet contract confirmation before supported crypto fills are recorded. Defaults on in production Testnet; set `false` to disable |

### API, persistence, auth

| Variable | Purpose |
| :--- | :--- |
| `PORT` | API port, default `4000` |
| `CORS_ORIGIN` | Allowed web origins; comma-separated list supported |
| `TRUST_PROXY_HOPS` | Number of trusted edge proxies used for client-IP rate limits. Set the exact trusted hop count, or `0` for direct exposure. |
| `RELAYER_MAX_FEE_STROOPS` | Highest Soroban transaction fee the API will sponsor, default `10000000` stroops (1 XLM) |
| `DATABASE_URL` | Postgres URL; omit for in-memory mode |
| `REDIS_URL` | Redis URL |
| `JWT_SECRET` | Encrypts stored session-key secrets |
| `WEBAUTHN_RP_ID` / `WEBAUTHN_ORIGIN` / `WEBAUTHN_RP_NAME` | Passkey relying-party config. `WEBAUTHN_ORIGIN` accepts a comma-separated origin list. Production custom domain uses `WEBAUTHN_RP_ID=d5markets.xyz`. |
| `MM_BOT_AUTH_SECRET` | Shared secret for `/auth/bot` |
| `X402_PAY_TO_ADDRESS` | x402 payment destination |
| `X402_FACILITATOR_URL` | External facilitator URL when `X402_USE_EXTERNAL_FACILITATOR=true` |
| `X402_AGENT_DEMO_SEED_DOLLARS` | Local-only demo cash seed for new x402 payers |

Passkey and guest authentication routes are rate-limited. Browser bearer sessions are held as hashes in API memory, expire after 12 hours, and are cleared on server restart. Legacy plaintext session rows are deleted during startup hydration. API keys are separately stored as hashes.

Production startup rejects weak auth secrets, missing Postgres, non-HTTPS origins, wildcard CORS, and WebAuthn origins that do not match the relying-party domain. Auth throttles are shared through Redis when it is online and fall back to a bounded per-process limiter when Redis is offline. The fee relayer accepts only signed D5 smart-account calls and the configured smart-account deployment, with IP, per-account, global hourly (120 calls), deployment (60/hour), and per-transaction fee limits. Chain-confirmed fill settlement can run in production only when `STELLAR_NETWORK=testnet`.

### Market maker and web

| Variable | Purpose |
| :--- | :--- |
| `API_URL` / `WS_URL` | mm-bot targets |
| `MM_BOT_SECRET_KEY` (API service) | Testnet classic signer for the on-chain market-maker account; fund this address in D5Vault before quoting |
| `ENABLE_DEMO_TAKER` | Optional demo taker; off by default |
| `NEXT_PUBLIC_SITE_URL` | Canonical site URL for metadata. Defaults to `https://d5markets.xyz`. |
| `NEXT_PUBLIC_API_URL` / `NEXT_PUBLIC_WS_URL` | Browser API and WS endpoints |
| `NEXT_PUBLIC_*_CONTRACT_ID` | Public Testnet contract IDs |
| `NEXT_PUBLIC_SMART_ACCOUNT_*` | Public smart-account factory config |

---

## Deploy

**Web (`apps/web`)** deploys to Vercel with `apps/web/vercel.json`. Production hosts: [https://d5markets.xyz](https://d5markets.xyz) (landing), [https://app.d5markets.xyz](https://app.d5markets.xyz) (trading app), and [https://docs.d5markets.xyz](https://docs.d5markets.xyz) (docs). [https://d5markets.vercel.app](https://d5markets.vercel.app) remains a single-host fallback.

**API (`apps/api`)** deploys to Railway from `apps/api/Dockerfile`. After attaching Railway Postgres, set `DATABASE_URL`. The start command runs `prisma migrate deploy` and hydrates the matching engine. A failed migration stops startup instead of applying an unreviewed `prisma db push`. The source config targets `/ready` for Postgres readiness; `/health` reports process liveness only.

**Market maker (`apps/mm-bot`)** is a second Railway service:

- Dockerfile: `Dockerfile.mm-bot` or `apps/mm-bot/Dockerfile`
- Healthcheck: `/health` on Railway `PORT`
- Required: `API_URL`, `WS_URL`, `MM_BOT_AUTH_SECRET`
- Set `ENABLE_DEMO_TAKER=false` when chain-confirmed settlement is enabled; demo accounts cannot sign onchain fills.
- `MM_LEVEL_SIZE` defaults to `1`, creating three quote levels per side. Production is set to `0.5` for the first `$20` faucet batch, with levels of `0.5`, `1`, and `1.5` contracts per side (about `$14` for all five windows). Restore size `1` after adding more collateral; the full five-window ladder needs about `$27` at that size.
- The [Circle Testnet Faucet](https://faucet.circle.com/) currently sends `$20` USDC per address and network every two hours. The first request covers the reduced quote size; a second request lets the maker restore the default `1` contract level size.
- The `D5_MarketMaker` classic account needs a USDC trustline before Circle Testnet USDC can reach its wallet, then USDC deposited into D5Vault before its quotes can rest. The helper is Testnet-only, verifies the configured bot key matches the public maker address, and caps the trustline at `$100`. Run it before requesting faucet funds. Its public Stellar address appears at `/trade-api/v1/social/users/D5_MarketMaker`; `vault_available` must be above zero. Run the second command to inspect balances. After the first `$20` faucet request, run the third with `20.00` to fund the current reduced quote size. After a second faucet request, run it with `7.00` to bring vault collateral to about `$27`, then restore `MM_LEVEL_SIZE=1`:

  ```sh
  railway run --service api --environment production -- pnpm --filter api exec tsx src/scripts/setup-market-maker-usdc-trustline.ts
  railway run --service api --environment production -- pnpm --filter api exec tsx src/scripts/deposit-market-maker-vault.ts
  railway run --service api --environment production -- pnpm --filter api exec tsx src/scripts/deposit-market-maker-vault.ts 20.00
  railway run --service api --environment production -- pnpm --filter api exec tsx src/scripts/deposit-market-maker-vault.ts 7.00
  ```
- To verify a live `mint_pair` fill, also fund a separate passkey smart account as the taker; self-trades are blocked. Copy its `C...` address from the app’s D5Vault modal, request Circle Testnet USDC to that address, then deposit about `$10` through the passkey modal before trading against the maker’s live quote. Circle’s `$20` limit is per address, so this second address does not need to wait for the maker wallet’s two-hour cooldown. Verify the fill is marked confirmed and open its Stellar Expert transaction.
- `/health` keeps `ok` as process liveness and reports `quoteReady` separately, so a connected but unfunded market maker is not mistaken for active liquidity.

---

## Mainnet and Stellar ecosystem grant roadmap

This submission is a **Testnet** product. The grant path is to take the rails that already exist on Testnet and make them the live collateral and settlement path.

1. **Mainnet Vault rollout.** Redeploy the Vault-backed passkey trading path against Circle USDC on Pubnet. Keep guest demo cash isolated as a sandbox.
2. **Mainnet contracts.** Redeploy `D5Vault`, `OracleGuard`, and `MarketSettlement` against Circle USDC and Reflector on Pubnet. Repeat the current Testnet wiring: window lifecycle, vault deposits, `mint_pair`, and payout batches.
3. **Mainnet oracle coverage.** Repeat the Testnet Pyth/Reflector cross-check on Pubnet after verifying feed IDs, access, freshness, and deviation limits. Testnet currently cross-checks BTC, ETH, and SOL; XLM remains Reflector-only because the current Pyth access does not include XLM.
4. **Agent settlement.** Keep x402 USDC payments, and settle agent orders against the same vault ledger used by human smart accounts.
5. **Listed-asset honesty.** Keep equity and pre-IPO markets unavailable until a licensed or oracle-backed price source is wired.
6. **Ecosystem grant use.** Fund a Mainnet launch, independent contract review, oracle redundancy, and a public agent SDK around the current `/trade-api/v1/x402` routes.

---

## Contributing and license

- Contributor guide: [CONTRIBUTING.md](./CONTRIBUTING.md)
- Code of conduct: [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md)
- License: [Apache License 2.0](./LICENSE)
