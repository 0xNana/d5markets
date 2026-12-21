-- AlterTable
ALTER TABLE "User" ADD COLUMN "accountKind" TEXT NOT NULL DEFAULT 'guest';
ALTER TABLE "User" ADD COLUMN "sessionKeyPublic" TEXT;
ALTER TABLE "User" ADD COLUMN "sessionKeySecretEnc" TEXT;
ALTER TABLE "User" ADD COLUMN "lastVaultTx" TEXT;
ALTER TABLE "User" ADD COLUMN "vaultAvailableStroops" BIGINT NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Fill" ADD COLUMN "onchainTx" TEXT;
ALTER TABLE "Fill" ADD COLUMN "onchainStatus" TEXT NOT NULL DEFAULT 'skipped';
ALTER TABLE "Fill" ADD COLUMN "onchainMethod" TEXT;

-- AlterTable
ALTER TABLE "Position" ADD COLUMN "onchainPayoutTx" TEXT;
