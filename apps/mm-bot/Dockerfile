FROM node:22-slim AS builder

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable

WORKDIR /app

# Copy workspace manifests first for deterministic dependency caching
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json packages/shared/package.json
COPY apps/api/package.json apps/api/package.json
COPY apps/mm-bot/package.json apps/mm-bot/package.json
COPY apps/web/package.json apps/web/package.json
COPY examples/x402-agent/package.json examples/x402-agent/package.json

RUN pnpm install --frozen-lockfile --filter @d5markets/shared --filter mm-bot

# Copy source and build shared + mm-bot
COPY packages/shared packages/shared
COPY apps/mm-bot apps/mm-bot

RUN pnpm --filter @d5markets/shared build && pnpm --filter mm-bot build

FROM node:22-slim AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/pnpm-workspace.yaml ./pnpm-workspace.yaml
COPY --from=builder /app/packages/shared ./packages/shared
COPY --from=builder /app/apps/mm-bot ./apps/mm-bot

WORKDIR /app/apps/mm-bot
EXPOSE 4010
CMD ["node", "dist/index.js"]
