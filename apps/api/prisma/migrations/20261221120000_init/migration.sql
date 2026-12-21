-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "stellarAddress" TEXT NOT NULL,
    "credentialId" TEXT,
    "avatarSeed" TEXT NOT NULL,
    "cashStroops" BIGINT NOT NULL DEFAULT 1000000000,
    "heldStroops" BIGINT NOT NULL DEFAULT 0,
    "tradeCreditStroops" BIGINT NOT NULL DEFAULT 100000000,
    "elo" INTEGER NOT NULL DEFAULT 100,
    "wins" INTEGER NOT NULL DEFAULT 0,
    "losses" INTEGER NOT NULL DEFAULT 0,
    "settledCount" INTEGER NOT NULL DEFAULT 0,
    "volumeDollars" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "realizedPnlStroops" BIGINT NOT NULL DEFAULT 0,
    "takerVolume30dDollars" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "makerContracts30d" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "rewardPoints" INTEGER NOT NULL DEFAULT 0,
    "faucetWindowStartMs" BIGINT NOT NULL DEFAULT 0,
    "faucetWindowCount" INTEGER NOT NULL DEFAULT 0,
    "faucetDayKey" TEXT NOT NULL DEFAULT '',
    "faucetDayDollars" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebAuthnCredential" (
    "credentialId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "publicKey" BYTEA NOT NULL,
    "counter" INTEGER NOT NULL DEFAULT 0,
    "transports" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WebAuthnCredential_pkey" PRIMARY KEY ("credentialId")
);

-- CreateTable
CREATE TABLE "Session" (
    "token" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("token")
);

-- CreateTable
CREATE TABLE "ApiKey" (
    "id" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "permissions" TEXT[],
    "mode" TEXT NOT NULL DEFAULT 'live',
    "maxOrderDollars" DOUBLE PRECISION NOT NULL DEFAULT 1000,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApiKey_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketWindow" (
    "ticker" TEXT NOT NULL,
    "seriesTicker" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "cadenceSecs" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "openTsMs" BIGINT NOT NULL,
    "closeTsMs" BIGINT NOT NULL,
    "priceToBeat" TEXT,
    "finalPrice" TEXT,
    "currentPrice" TEXT,
    "winner" TEXT,
    "unchanged" BOOLEAN NOT NULL DEFAULT false,
    "volumeContracts" TEXT NOT NULL DEFAULT '0.00',
    "onchainOpenTx" TEXT,
    "onchainSettleTx" TEXT,
    "onchainOpenStatus" TEXT NOT NULL DEFAULT 'pending',
    "onchainSettleStatus" TEXT NOT NULL DEFAULT 'pending',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketWindow_pkey" PRIMARY KEY ("ticker")
);

-- CreateTable
CREATE TABLE "Order" (
    "id" TEXT NOT NULL,
    "clientOrderId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "marketTicker" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "priceCents" INTEGER NOT NULL,
    "timeInForce" TEXT NOT NULL,
    "postOnly" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL,
    "countCenti" INTEGER NOT NULL,
    "fillCenti" INTEGER NOT NULL DEFAULT 0,
    "remainingCenti" INTEGER NOT NULL,
    "fillNotionalStroops" BIGINT NOT NULL DEFAULT 0,
    "feesPaidStroops" BIGINT NOT NULL DEFAULT 0,
    "heldStroops" BIGINT NOT NULL DEFAULT 0,
    "heldContractsCenti" INTEGER NOT NULL DEFAULT 0,
    "seq" INTEGER NOT NULL DEFAULT 0,
    "isApiOrder" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Fill" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "marketTicker" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "isTaker" BOOLEAN NOT NULL,
    "price" TEXT NOT NULL,
    "count" TEXT NOT NULL,
    "fee" TEXT NOT NULL,
    "rebate" TEXT NOT NULL,
    "postPosition" TEXT NOT NULL,
    "tsMs" BIGINT NOT NULL,

    CONSTRAINT "Fill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Trade" (
    "id" TEXT NOT NULL,
    "marketTicker" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "price" TEXT NOT NULL,
    "count" TEXT NOT NULL,
    "takerSide" TEXT NOT NULL,
    "tsMs" BIGINT NOT NULL,

    CONSTRAINT "Trade_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Position" (
    "userId" TEXT NOT NULL,
    "marketTicker" TEXT NOT NULL,
    "seriesTicker" TEXT NOT NULL,
    "upCenti" INTEGER NOT NULL DEFAULT 0,
    "downCenti" INTEGER NOT NULL DEFAULT 0,
    "upCostStroops" BIGINT NOT NULL DEFAULT 0,
    "downCostStroops" BIGINT NOT NULL DEFAULT 0,
    "realizedPnlStroops" BIGINT NOT NULL DEFAULT 0,
    "settledPayoutStroops" BIGINT,
    "claimed" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "Position_pkey" PRIMARY KEY ("userId","marketTicker")
);

-- CreateTable
CREATE TABLE "BoostPosition" (
    "id" TEXT NOT NULL,
    "clientOrderId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "marketTicker" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "stakeStroops" BIGINT NOT NULL,
    "betCostStroops" BIGINT NOT NULL,
    "maxPayoutStroops" BIGINT NOT NULL,
    "multiplier" DOUBLE PRECISION NOT NULL,
    "strikePrice" DOUBLE PRECISION NOT NULL,
    "priceToBeat" DOUBLE PRECISION NOT NULL,
    "stepDollars" DOUBLE PRECISION NOT NULL,
    "ratePerStepDollars" DOUBLE PRECISION NOT NULL,
    "status" TEXT NOT NULL,
    "payoutStroops" BIGINT,
    "createdTsMs" BIGINT NOT NULL,
    "closeTsMs" BIGINT NOT NULL,

    CONSTRAINT "BoostPosition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SocialTake" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "marketTicker" TEXT NOT NULL,
    "seriesTicker" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "amount" TEXT NOT NULL,
    "entryPrice" TEXT NOT NULL,
    "isHotTake" BOOLEAN NOT NULL DEFAULT false,
    "body" TEXT NOT NULL,
    "gifUrl" TEXT,
    "likesCount" INTEGER NOT NULL DEFAULT 0,
    "copiesCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SocialTake_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TakeLike" (
    "takeId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "TakeLike_pkey" PRIMARY KEY ("takeId","userId")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_username_key" ON "User"("username");

-- CreateIndex
CREATE UNIQUE INDEX "User_stellarAddress_key" ON "User"("stellarAddress");

-- CreateIndex
CREATE UNIQUE INDEX "ApiKey_keyHash_key" ON "ApiKey"("keyHash");

-- CreateIndex
CREATE INDEX "Order_marketTicker_status_idx" ON "Order"("marketTicker", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Order_userId_clientOrderId_key" ON "Order"("userId", "clientOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "BoostPosition_userId_clientOrderId_key" ON "BoostPosition"("userId", "clientOrderId");

-- AddForeignKey
ALTER TABLE "WebAuthnCredential" ADD CONSTRAINT "WebAuthnCredential_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApiKey" ADD CONSTRAINT "ApiKey_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_marketTicker_fkey" FOREIGN KEY ("marketTicker") REFERENCES "MarketWindow"("ticker") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Fill" ADD CONSTRAINT "Fill_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Fill" ADD CONSTRAINT "Fill_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Fill" ADD CONSTRAINT "Fill_marketTicker_fkey" FOREIGN KEY ("marketTicker") REFERENCES "MarketWindow"("ticker") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trade" ADD CONSTRAINT "Trade_marketTicker_fkey" FOREIGN KEY ("marketTicker") REFERENCES "MarketWindow"("ticker") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Position" ADD CONSTRAINT "Position_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Position" ADD CONSTRAINT "Position_marketTicker_fkey" FOREIGN KEY ("marketTicker") REFERENCES "MarketWindow"("ticker") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BoostPosition" ADD CONSTRAINT "BoostPosition_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BoostPosition" ADD CONSTRAINT "BoostPosition_marketTicker_fkey" FOREIGN KEY ("marketTicker") REFERENCES "MarketWindow"("ticker") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialTake" ADD CONSTRAINT "SocialTake_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TakeLike" ADD CONSTRAINT "TakeLike_takeId_fkey" FOREIGN KEY ("takeId") REFERENCES "SocialTake"("id") ON DELETE CASCADE ON UPDATE CASCADE;

