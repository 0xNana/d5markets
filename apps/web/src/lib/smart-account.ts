"use client";

import { contract, nativeToScVal } from "@stellar/stellar-sdk";
import {
  LocalStorageAdapter,
  SmartAccountKit,
  createEd25519Signer,
} from "smart-account-kit";
import { API_BASE, d5Api } from "./api";
import { hexToBytes } from "./webauthn-pubkey";

const RPC_URL =
  process.env.NEXT_PUBLIC_STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org";
const NETWORK_PASSPHRASE =
  process.env.NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE ?? "Test SDF Network ; September 2015";
const WASM_HASH =
  process.env.NEXT_PUBLIC_SMART_ACCOUNT_WASM_HASH ??
  "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1";
const WEBAUTHN_VERIFIER =
  process.env.NEXT_PUBLIC_WEBAUTHN_VERIFIER ??
  "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F";
const ED25519_VERIFIER =
  process.env.NEXT_PUBLIC_ED25519_VERIFIER ??
  "CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4";
const VAULT_ID =
  process.env.NEXT_PUBLIC_D5_VAULT_CONTRACT_ID ??
  "CCSPWYSW4WNKRWNU3KEKXWEORQ4TGLC6IF65PULDA7E4JCOSZAVMN7I6";
const RELAYER_URL =
  process.env.NEXT_PUBLIC_SMART_ACCOUNT_RELAYER_URL ?? `${API_BASE}/trade-api/v1/relayer`;

const smartAccountStorage = new LocalStorageAdapter();
let kitSingleton: SmartAccountKit | null = null;

async function bindLocalCredentialToContract(
  credentialId: string,
  contractId: string,
  required: boolean,
): Promise<void> {
  const credential = await smartAccountStorage.get(credentialId);
  if (!credential) {
    if (required) throw new Error("Smart account credential was not persisted locally.");
    return;
  }
  if (credential.contractId === contractId) return;
  const hasCompleteBirth =
    Boolean(credential.birthWasmHash) &&
    Boolean(credential.creationTransactionHash) &&
    Number.isSafeInteger(credential.creationLedger) &&
    (credential.creationLedger ?? 0) > 0 &&
    Boolean(credential.birthConstructorArgsHash);
  if (credential.contractId !== "" || !hasCompleteBirth) {
    if (required) throw new Error("Smart account deployment provenance was not persisted locally.");
    return;
  }
  await smartAccountStorage.update(credentialId, { contractId });
}

export function isSmartAccountConfigured(): boolean {
  return Boolean(WASM_HASH && WEBAUTHN_VERIFIER && VAULT_ID.startsWith("C"));
}

export function getSmartAccountKit(): SmartAccountKit {
  if (!kitSingleton) {
    kitSingleton = new SmartAccountKit({
      rpcUrl: RPC_URL,
      networkPassphrase: NETWORK_PASSPHRASE,
      accountWasmHash: WASM_HASH,
      webauthnVerifierAddress: WEBAUTHN_VERIFIER,
      ed25519VerifierAddress: ED25519_VERIFIER,
      relayerUrl: RELAYER_URL,
      rpId: typeof window !== "undefined" ? window.location.hostname : "localhost",
      rpName: "d5markets",
      storage: smartAccountStorage,
    });
  }
  return kitSingleton;
}

export async function deploySmartAccountFromCredential(params: {
  credentialId: string;
  publicKey: Uint8Array;
  nickname: string;
}): Promise<{ contractId: string; creationTx: string | null }> {
  const kit = getSmartAccountKit();
  await kit.credentials.save({
    credentialId: params.credentialId,
    publicKey: params.publicKey,
    nickname: params.nickname,
    isPrimary: true,
  });
  const deployed = await kit.credentials.deploy(params.credentialId, { autoSubmit: true });
  if (deployed.submitResult && !deployed.submitResult.success) {
    throw new Error(deployed.submitResult.error.message);
  }
  if (!deployed.submitResult) {
    throw new Error("Smart account deployment did not return a submission result.");
  }
  await bindLocalCredentialToContract(params.credentialId, deployed.contractId, true);
  await kit.connectWallet({
    credentialId: params.credentialId,
    contractId: deployed.contractId,
    prompt: true,
  });
  return {
    contractId: deployed.contractId,
    creationTx: deployed.submitResult?.success ? deployed.submitResult.hash : null,
  };
}

export async function connectSmartAccount(params: {
  credentialId: string;
  contractId?: string;
}): Promise<string> {
  const kit = getSmartAccountKit();
  if (params.contractId) {
    await bindLocalCredentialToContract(params.credentialId, params.contractId, false);
  }
  const connected = await kit.connectWallet({
    credentialId: params.credentialId,
    contractId: params.contractId,
    prompt: true,
  });
  if (!connected?.contractId) {
    throw new Error("Could not reconnect the passkey smart account.");
  }
  return connected.contractId;
}

export async function enableSmartAccountSessionKey(token: string): Promise<void> {
  const kit = getSmartAccountKit();
  if (!kit.isConnected) {
    throw new Error("Connect the passkey smart account before enabling a session key.");
  }
  const prepared = await d5Api.prepareSessionKey(token);
  const signer = createEd25519Signer(prepared.verifier, hexToBytes(prepared.public_key));
  const tx = await kit.signers.addBatch(0, [signer]);
  const submitted = await kit.signAndSubmitAdmin(tx);
  if (!submitted.success) {
    throw new Error(submitted.error.message);
  }
  await d5Api.confirmSessionKey(token, prepared.public_key);
}

export async function depositVaultWithPasskey(amountDollars: number): Promise<string> {
  const kit = getSmartAccountKit();
  if (!kit.contractId) throw new Error("Smart account is not connected.");
  if (!VAULT_ID.startsWith("C")) throw new Error("D5Vault contract id is not configured.");
  const amountStroops = BigInt(Math.round(amountDollars * 10_000_000));
  const assembled = await contract.AssembledTransaction.build({
    method: "deposit",
    args: [
      nativeToScVal(kit.contractId, { type: "address" }),
      nativeToScVal(amountStroops, { type: "i128" }),
    ],
    contractId: VAULT_ID,
    networkPassphrase: NETWORK_PASSPHRASE,
    rpcUrl: RPC_URL,
    parseResultXdr: () => undefined,
  });
  const submitted = await kit.signAndSubmit(assembled);
  if (!submitted.success) {
    throw new Error(submitted.error.message);
  }
  return submitted.hash;
}
