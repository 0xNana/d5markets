import { Keypair } from "@stellar/stellar-sdk";
import { dollarsToStroops, stroopsToDollarsStr } from "@d5markets/shared";
import { config } from "../config.js";
import { StellarClient } from "../services/stellar-client.js";

function parseAmount(value: string): bigint {
  if (!/^\d+(?:\.\d{1,7})?$/.test(value)) {
    throw new Error("Amount must be a positive USDC amount with up to 7 decimal places.");
  }
  const amount = dollarsToStroops(value);
  if (amount <= 0n || amount > dollarsToStroops("100")) {
    throw new Error("Amount must be greater than $0 and no more than $100 per deposit.");
  }
  return amount;
}

async function main(): Promise<void> {
  if (config.stellarNetwork !== "testnet") {
    throw new Error("This market-maker deposit helper is restricted to Stellar Testnet.");
  }
  if (!config.mmBotSecretKey.startsWith("S")) {
    throw new Error("MM_BOT_SECRET_KEY is not configured for this API environment.");
  }

  const signer = Keypair.fromSecret(config.mmBotSecretKey);
  const stellar = new StellarClient();
  const [walletBalance, vaultBalance] = await Promise.all([
    stellar.readTokenBalance(config.usdcSacContractId, signer.publicKey()),
    stellar.readVaultBalance(signer.publicKey()),
  ]);

  if (walletBalance === null || vaultBalance === null) {
    throw new Error("Could not read the market-maker wallet or D5Vault balance from Stellar Testnet.");
  }

  const amountArg = process.argv[2];
  if (!amountArg) {
    console.log(
      JSON.stringify({
        account: signer.publicKey(),
        wallet_usdc: stroopsToDollarsStr(walletBalance),
        vault_available: stroopsToDollarsStr(vaultBalance),
        usage: "Pass an amount, for example 30.00, to deposit Circle Testnet USDC into D5Vault.",
      }),
    );
    return;
  }

  const amount = parseAmount(amountArg);
  if (walletBalance < amount) {
    throw new Error(
      `Market-maker wallet has $${stroopsToDollarsStr(walletBalance)} USDC; deposit requires $${stroopsToDollarsStr(amount)}. No transaction was submitted.`,
    );
  }

  const confirmed = await stellar.depositVaultAsClassic({ signer, amountStroops: amount });
  if (!confirmed) {
    throw new Error("D5Vault deposit did not confirm on Stellar Testnet.");
  }

  const vaultAfter = await stellar.readVaultBalance(signer.publicKey());
  console.log(
    JSON.stringify({
      account: signer.publicKey(),
      deposited_usdc: stroopsToDollarsStr(amount),
      vault_available: vaultAfter === null ? null : stroopsToDollarsStr(vaultAfter),
      tx_hash: confirmed.hash,
      explorer_url: `https://stellar.expert/explorer/testnet/tx/${confirmed.hash}`,
    }),
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "D5Vault deposit failed.");
  process.exitCode = 1;
});
