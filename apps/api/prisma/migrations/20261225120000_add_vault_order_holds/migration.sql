ALTER TABLE "Order"
ADD COLUMN "heldVaultStroops" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN "vaultBacked" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Position"
ADD COLUMN "onchainBacked" BOOLEAN NOT NULL DEFAULT false;

UPDATE "Position" AS position
SET "onchainBacked" = true
WHERE EXISTS (
  SELECT 1
  FROM "Fill" AS fill_row
  WHERE fill_row."userId" = position."userId"
    AND fill_row."marketTicker" = position."marketTicker"
    AND fill_row."onchainStatus" = 'confirmed'
)
AND NOT EXISTS (
  SELECT 1
  FROM "Fill" AS fill_row
  WHERE fill_row."userId" = position."userId"
    AND fill_row."marketTicker" = position."marketTicker"
    AND fill_row."onchainStatus" <> 'confirmed'
);
