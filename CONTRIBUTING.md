# Contributing to d5markets

Thanks for helping improve d5markets. This repository is a pnpm monorepo: Soroban contracts, a matching-engine API, a market-maker bot, a Next.js terminal, and an x402 agent example.

By participating, you agree to follow the [Code of Conduct](./CODE_OF_CONDUCT.md).

## Prerequisites

Install these before you change application code:

- **Node.js** `>= 22`
- **pnpm** `>= 10` (`packageManager` is `pnpm@10.0.0`)
- **Docker**, for local Postgres 16 and Redis 7

Install these only if you change or test contracts:

- **Rust** stable toolchain
- **Stellar CLI** (`stellar`)

## Local setup

```bash
git clone https://github.com/0xNana/d5markets.git
cd d5markets
cp .env.example .env
docker compose up -d
pnpm install
pnpm --filter api prisma:generate
```

Optional persistence:

```bash
pnpm --filter api prisma:migrate
```

If `DATABASE_URL` is unset, the API runs in memory and logs a warning.

Start the stack in three terminals:

```bash
pnpm --filter api dev
pnpm --filter mm-bot dev
pnpm --filter web dev
```

The web app listens on [http://localhost:3000](http://localhost:3000). The API listens on port `4000`.

Contract IDs in `.env.example` already point at the live Stellar Testnet deployment. Redeploy with `pnpm deploy:testnet` only when you intend to create new contracts, then update `.env` and the public `NEXT_PUBLIC_*` values.

## Tests, typecheck, and build

Run these from the repository root before you open a pull request:

```bash
pnpm typecheck
pnpm test
pnpm build
```

Additional checks:

```bash
# Shared math tests and API unit tests
pnpm --filter @d5markets/shared test
pnpm --filter api test

# Soroban unit + WASM snapshot tests
pnpm contracts:test

# Next.js lint
pnpm --filter web lint
```

`pnpm test` currently covers `packages/shared` and `apps/api`. There is no separate web unit-test suite; `pnpm build` is the web compile check.

## Branch and pull request conventions

1. Branch from the latest `main`.
2. Use a short, descriptive branch name, for example `docs/readme-accuracy` or `fix/oracle-fallback-label`.
3. Keep pull requests focused. Documentation-only changes should not mix unrelated product work.
4. Write a clear title and describe:
   - what changed
   - why it changed
   - how you verified it (`pnpm typecheck`, `pnpm test`, `pnpm build`, and any manual UI path)
5. Match live behavior in docs. Do not document markets, prize pools, or on-chain flows that the current code does not ship.
6. Do not commit `.env`, secret keys, or funded Testnet inventory keys.

Suggested commit style: present-tense, specific, and scoped (`docs: align README with live Testnet rails`).

## Reporting issues

Open a GitHub issue on [0xNana/d5markets](https://github.com/0xNana/d5markets/issues) and include:

- the surface (`apps/web`, `apps/api`, `apps/mm-bot`, `contracts/`, or docs)
- expected vs actual behavior
- network (`local` or Stellar Testnet)
- relevant market ticker, transaction hash, or API path
- logs or screenshots with secrets removed

Security reports that include credentials or private keys should not be filed in a public issue. Contact the maintainer through the repository owner account **0xNana** and rotate any exposed secret.

## Documentation standard

Public docs, including `README.md`, must stay aligned with:

- live series in `apps/api/src/services/matching-engine.ts`
- Boost step sizes on those series
- Testnet contract IDs in `.env.example` and `/trade-api/v1/exchange/status`
- the current split between demo-cash matching and Testnet vault / window transactions

If a claim cannot be verified from the code or a live Testnet transaction, leave it out.
