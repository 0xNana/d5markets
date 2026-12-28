-- Curve distribution markets settle on the same OracleGuard window close as binary Up/Down.
CREATE TABLE IF NOT EXISTS "CurvePool" (
    "marketTicker" TEXT NOT NULL,
    "seriesTicker" TEXT NOT NULL,
    "openPrice" DOUBLE PRECISION NOT NULL,
    "liquidityB" DOUBLE PRECISION NOT NULL,
    "quantities" JSONB NOT NULL,
    "consensusWeights" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CurvePool_pkey" PRIMARY KEY ("marketTicker")
);

CREATE TABLE IF NOT EXISTS "CurvePosition" (
    "id" TEXT NOT NULL,
    "clientOrderId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "marketTicker" TEXT NOT NULL,
    "seriesTicker" TEXT NOT NULL,
    "meanPrice" DOUBLE PRECISION NOT NULL,
    "sigmaPrice" DOUBLE PRECISION NOT NULL,
    "stakeStroops" BIGINT NOT NULL,
    "maxPayoutStroops" BIGINT NOT NULL,
    "multiplier" DOUBLE PRECISION NOT NULL,
    "shares" JSONB NOT NULL,
    "weights" JSONB NOT NULL,
    "status" TEXT NOT NULL,
    "payoutStroops" BIGINT,
    "realizedPnlStroops" BIGINT,
    "settlementPrice" TEXT,
    "settlementSource" TEXT,
    "winningBucket" INTEGER,
    "vaultBacked" BOOLEAN NOT NULL DEFAULT false,
    "createdTsMs" BIGINT NOT NULL,
    "closeTsMs" BIGINT NOT NULL,

    CONSTRAINT "CurvePosition_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "CurvePosition_userId_clientOrderId_key" ON "CurvePosition"("userId", "clientOrderId");
CREATE INDEX IF NOT EXISTS "CurvePosition_marketTicker_status_idx" ON "CurvePosition"("marketTicker", "status");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'CurvePool_marketTicker_fkey'
  ) THEN
    ALTER TABLE "CurvePool"
      ADD CONSTRAINT "CurvePool_marketTicker_fkey"
      FOREIGN KEY ("marketTicker") REFERENCES "MarketWindow"("ticker")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'CurvePosition_userId_fkey'
  ) THEN
    ALTER TABLE "CurvePosition"
      ADD CONSTRAINT "CurvePosition_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "User"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'CurvePosition_marketTicker_fkey'
  ) THEN
    ALTER TABLE "CurvePosition"
      ADD CONSTRAINT "CurvePosition_marketTicker_fkey"
      FOREIGN KEY ("marketTicker") REFERENCES "MarketWindow"("ticker")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;
