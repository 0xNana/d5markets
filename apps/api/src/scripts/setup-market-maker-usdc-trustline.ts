import {
  Asset,
  Horizon,
  Keypair,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { config } from "../config.js";

const EXPECTED_MARKET_MAKER =
  "GCGT3MPR4BEKTHJWP5MHRJWCJ2TDIIQD4JQXHN74NC4MYIFQDTXWM6OU";
const CIRCLE_TESTNET_USDC_ISSUER =
  "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const TRUST_LIMIT = "100";

async function main(): Promise<void> {
  if (config.stellarNetwork !== "testnet") {
    throw new Error("The market-maker USDC trustline helper is restricted to Stellar Testnet.");
  }
  if (!config.mmBotSecretKey.startsWith("S")) {
    throw new Error("MM_BOT_SECRET_KEY is not configured for this API environment.");
  }

  const signer = Keypair.fromSecret(config.mmBotSecretKey);
  if (signer.publicKey() !== EXPECTED_MARKET_MAKER) {
    throw new Error("MM_BOT_SECRET_KEY does not match the configured D5 market-maker account.");
  }

  const horizon = new Horizon.Server(config.stellarHorizonUrl);
  const account = await horizon.loadAccount(signer.publicKey());
  const alreadyTrusted = account.balances.some(
    (balance) =>
      "asset_code" in balance &&
      balance.asset_code === "USDC" &&
      balance.asset_issuer === CIRCLE_TESTNET_USDC_ISSUER,
  );

  if (alreadyTrusted) {
    console.log(JSON.stringify({ account: signer.publicKey(), usdc_trustline: "already_exists" }));
    return;
  }

  const fee = String(await horizon.fetchBaseFee());
  const transaction = new TransactionBuilder(account, {
    fee,
    networkPassphrase: config.stellarNetworkPassphrase,
  })
    .addOperation(
      Operation.changeTrust({
        asset: new Asset("USDC", CIRCLE_TESTNET_USDC_ISSUER),
        limit: TRUST_LIMIT,
      }),
    )
    .setTimeout(30)
    .build();
  transaction.sign(signer);

  const submitted = await horizon.submitTransaction(transaction);
  const confirmedAccount = await horizon.loadAccount(signer.publicKey());
  const confirmed = confirmedAccount.balances.some(
    (balance) =>
      "asset_code" in balance &&
      balance.asset_code === "USDC" &&
      balance.asset_issuer === CIRCLE_TESTNET_USDC_ISSUER,
  );
  if (!confirmed) {
    throw new Error("The USDC trustline transaction submitted but is not visible in Horizon yet.");
  }

  console.log(
    JSON.stringify({
      account: signer.publicKey(),
      usdc_trustline: "confirmed",
      trust_limit: TRUST_LIMIT,
      tx_hash: submitted.hash,
      explorer_url: `https://stellar.expert/explorer/testnet/tx/${submitted.hash}`,
    }),
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "USDC trustline setup failed.");
  process.exitCode = 1;
});
