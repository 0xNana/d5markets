FROM node:22-slim AS builder

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable
RUN apt-get update -y && apt-get install -y openssl && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copy workspace manifests first for deterministic dependency caching
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json packages/shared/package.json
COPY apps/api/package.json apps/api/package.json
COPY apps/mm-bot/package.json apps/mm-bot/package.json
COPY apps/web/package.json apps/web/package.json
COPY examples/x402-agent/package.json examples/x402-agent/package.json

RUN pnpm install --frozen-lockfile --filter @d5markets/shared --filter api

# Copy source and build shared + api
COPY packages/shared packages/shared
COPY apps/api apps/api

RUN pnpm --filter api prisma:generate && pnpm --filter @d5markets/shared build && pnpm --filter api build

FROM node:22-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
RUN apt-get update -y && apt-get install -y openssl && rm -rf /var/lib/apt/lists/*

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/pnpm-workspace.yaml ./pnpm-workspace.yaml
COPY --from=builder /app/packages/shared ./packages/shared
COPY --from=builder /app/apps/api ./apps/api

WORKDIR /app/apps/api
EXPOSE 4000
CMD ["node", "scripts/start.mjs"]
