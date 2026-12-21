import crypto from "node:crypto";
import { Keypair } from "@stellar/stellar-sdk";
import { config } from "../config.js";

function encryptionKey(): Buffer {
  return crypto.createHash("sha256").update(config.jwtSecret).digest();
}

export function encryptSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString("base64");
}

export function decryptSecret(payload: string): string {
  const buf = Buffer.from(payload, "base64");
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const data = buf.subarray(28);
  const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

export function generateSessionKeypair(): {
  secret: string;
  publicKeyHex: string;
  publicKeyG: string;
} {
  const kp = Keypair.random();
  return {
    secret: kp.secret(),
    publicKeyHex: Buffer.from(kp.rawPublicKey()).toString("hex"),
    publicKeyG: kp.publicKey(),
  };
}

export function isContractAddress(value: string): boolean {
  return /^C[A-Z0-9]{55}$/.test(value);
}

export function isClassicAddress(value: string): boolean {
  return /^G[A-Z0-9]{55}$/.test(value);
}

export function isOnchainTraderAddress(value: string): boolean {
  return isContractAddress(value) || isClassicAddress(value);
}
