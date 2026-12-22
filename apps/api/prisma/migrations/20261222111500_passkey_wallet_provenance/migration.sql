ALTER TABLE "WebAuthnCredential"
ADD COLUMN "walletContractId" TEXT,
ADD COLUMN "birthWasmHash" TEXT,
ADD COLUMN "creationTransactionHash" TEXT,
ADD COLUMN "creationLedger" INTEGER,
ADD COLUMN "birthConstructorArgsHash" TEXT;
