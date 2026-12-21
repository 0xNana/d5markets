import { Transaction } from "@stellar/stellar-sdk";
import { decodePaymentSignatureHeader } from "@x402/core/http";
import { gatherAuthEntrySignatureStatus } from "@x402/stellar";
import type { Request } from "express";
import { config } from "../config.js";

const PAYMENT_HEADERS = ["payment-signature", "x-payment", "payment"];

export function extractVerifiedPayerAddress(req: Request): string {
  const header = PAYMENT_HEADERS.map((name) => req.header(name)).find(
    (value) => typeof value === "string" && value.length > 0,
  );
  if (!header) {
    throw new Error("Missing verified x402 payment header");
  }

  const paymentPayload = decodePaymentSignatureHeader(header);
  const transactionXdr = paymentPayload.payload?.transaction;
  if (typeof transactionXdr !== "string" || transactionXdr.length === 0) {
    throw new Error("x402 payment payload is missing a Stellar transaction");
  }

  const transaction = new Transaction(transactionXdr, config.stellarNetworkPassphrase);
  const signers = gatherAuthEntrySignatureStatus({
    transaction,
    simulate: false,
  });
  const payer = signers.alreadySigned[0];
  if (!payer || !(payer.startsWith("G") || payer.startsWith("C"))) {
    throw new Error("Unable to extract verified Stellar payer from x402 auth entries");
  }
  return payer;
}
