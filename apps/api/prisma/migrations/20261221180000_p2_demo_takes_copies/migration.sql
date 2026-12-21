-- AlterTable
ALTER TABLE "Trade" ADD COLUMN "isDemo" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "SocialTake" ADD COLUMN "isDemo" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "TakeCopy" (
    "takeId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TakeCopy_pkey" PRIMARY KEY ("takeId","userId")
);

-- AddForeignKey
ALTER TABLE "TakeCopy" ADD CONSTRAINT "TakeCopy_takeId_fkey" FOREIGN KEY ("takeId") REFERENCES "SocialTake"("id") ON DELETE CASCADE ON UPDATE CASCADE;
