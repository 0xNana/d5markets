"use client";

import { contract, nativeToScVal } from "@stellar/stellar-sdk";
import {
  LocalStorageAdapter,
  SmartAccountKit,
  createEd25519Signer,
  createCallContractContext,
  createWebAuthnSigner,
} from "smart-account-kit";
import {
  SMART_ACCOUNT_CONTEXT_RULE_NAMES,
  type WalletBirthProvenance,
} from "@d5markets/shared";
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
const USDC_ID =
  process.env.NEXT_PUBLIC_USDC_CONTRACT_ID ??
  "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const MARKET_SETTLEMENT_ID =
  process.env.NEXT_PUBLIC_D5_MARKET_SETTLEMENT_CONTRACT_ID ??
  "CAVK3Q3IZOIONZCL3VHXP75XBKNW6O6NIKEUP3ICIKFBHKOPZCO3HVGW";
const RELAYER_URL =
  process.env.NEXT_PUBLIC_SMART_ACCOUNT_RELAYER_URL ?? `${API_BASE}/trade-api/v1/relayer`;

const smartAccountStorage = new LocalStorageAdapter();
let kitSingleton: SmartAccountKit | null = null;

function hasCompleteBirthProvenance(credential: {
  birthWasmHash?: string;
  creationTransactionHash?: string;
  creationLedger?: number;
  birthConstructorArgsHash?: string;
}): boolean {
  return (
    Boolean(credential.birthWasmHash) &&
    Boolean(credential.creationTransactionHash) &&
    Number.isSafeInteger(credential.creationLedger) &&
    (credential.creationLedger ?? 0) > 0 &&
    Boolean(credential.birthConstructorArgsHash)
  );
}

function toWalletBirthProvenance(credential: {
  birthWasmHash?: string;
  creationTransactionHash?: string;
  creationLedger?: number;
  birthConstructorArgsHash?: string;
}): WalletBirthProvenance | null {
  const birthWasmHash = credential.birthWasmHash;
  const creationTransactionHash = credential.creationTransactionHash;
  const creationLedger = credential.creationLedger;
  const birthConstructorArgsHash = credential.birthConstructorArgsHash;
  if (
    !birthWasmHash ||
    !creationTransactionHash ||
    typeof creationLedger !== "number" ||
    !Number.isSafeInteger(creationLedger) ||
    creationLedger < 1 ||
    !birthConstructorArgsHash
  ) {
    return null;
  }
  return {
    birth_wasm_hash: birthWasmHash,
    creation_transaction_hash: creationTransactionHash,
    creation_ledger: creationLedger,
    birth_constructor_args_hash: birthConstructorArgsHash,
  };
}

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
  if (credential.contractId !== "" || !hasCompleteBirthProvenance(credential)) {
    if (required) throw new Error("Smart account deployment provenance was not persisted locally.");
    return;
  }
  await smartAccountStorage.update(credentialId, { contractId });
}

export async function getLocalWalletBirthProvenance(
  credentialId: string,
  contractId: string,
): Promise<WalletBirthProvenance | null> {
  const credential = await smartAccountStorage.get(credentialId);
  if (!credential || credential.contractId !== contractId) return null;
  return toWalletBirthProvenance(credential);
}

async function hydrateLocalCredentialFromServer(
  kit: SmartAccountKit,
  token: string,
  credentialId: string,
  contractId: string,
): Promise<void> {
  const response = await d5Api.getPasskeyWalletProvenance(token);
  const provenance = response.wallet_provenance;
  if (!provenance) return;
  if (response.credential_id !== credentialId || response.contract_id !== contractId) {
    throw new Error("Stored passkey provenance does not match the authenticated wallet.");
  }
  if (
    !response.public_key ||
    !/^[a-fA-F0-9]{130}$/.test(response.public_key) ||
    !/^[a-fA-F0-9]{64}$/.test(provenance.birth_wasm_hash) ||
    !/^[a-fA-F0-9]{64}$/.test(provenance.creation_transaction_hash) ||
    !Number.isSafeInteger(provenance.creation_ledger) ||
    provenance.creation_ledger < 1 ||
    !/^[a-fA-F0-9]{64}$/.test(provenance.birth_constructor_args_hash)
  ) {
    throw new Error("Stored passkey provenance is incomplete or malformed.");
  }

  const localCredential = await smartAccountStorage.get(credentialId);
  if (localCredential?.contractId && localCredential.contractId !== contractId) {
    throw new Error("This passkey is already associated with a different smart account.");
  }
  if (localCredential) {
    const localPublicKeyHex = Array.from(localCredential.publicKey)
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
    if (localPublicKeyHex !== response.public_key.toLowerCase()) {
      throw new Error("Stored passkey public key does not match the authenticated credential.");
    }
  } else {
    await kit.credentials.save({
      credentialId,
      publicKey: hexToBytes(response.public_key),
      nickname: "d5markets",
      contractId,
      isPrimary: true,
    });
  }
  await smartAccountStorage.update(credentialId, {
    contractId,
    deploymentStatus: "deployed",
    birthWasmHash: provenance.birth_wasm_hash,
    creationTransactionHash: provenance.creation_transaction_hash,
    creationLedger: provenance.creation_ledger,
    birthConstructorArgsHash: provenance.birth_constructor_args_hash,
  });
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
  token: string;
  credentialId: string;
  contractId?: string;
}): Promise<string> {
  const kit = getSmartAccountKit();
  if (params.contractId) {
    await bindLocalCredentialToContract(params.credentialId, params.contractId, false);
    if (!(await getLocalWalletBirthProvenance(params.credentialId, params.contractId))) {
      await hydrateLocalCredentialFromServer(
        kit,
        params.token,
        params.credentialId,
        params.contractId,
      );
    }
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

  const rules = await kit.rules.list();
  const defaultRule = rules.find((rule) => rule.id === 0);
  if (!defaultRule) {
    throw new Error("The smart account default authorization rule could not be read.");
  }
  const credentialId = kit.credentialId;
  const credential = credentialId
    ? await smartAccountStorage.get(credentialId)
    : null;
  if (!credentialId || !credential) {
    throw new Error("The connected passkey signer could not be read from this device.");
  }
  const passkeySigner = createWebAuthnSigner(
    WEBAUTHN_VERIFIER,
    credential.publicKey,
    credentialId,
  );
  if (!defaultRule.signers.some((existing) => sameExternalSigner(existing, passkeySigner))) {
    throw new Error("The connected passkey is not authorized by the smart account default rule.");
  }

  const hasSessionKeyOnDefault = defaultRule.signers.some((existing) =>
    sameExternalSigner(existing, signer),
  );
  const hasUnexpectedEd25519Signer = defaultRule.signers.some(
    (existing) =>
      existing.tag === "External" &&
      existing.values[0] === prepared.verifier &&
      !sameExternalSigner(existing, signer),
  );
  if (hasUnexpectedEd25519Signer) {
    throw new Error(
      "This smart account has a different session key on its default rule. Reconnect the account before enabling trading.",
    );
  }

  // Contract-scoped rules let the passkey handle deposits while the backend
  // session key is limited to MarketSettlement calls.
  const ruleSpecs = [
    {
      target: VAULT_ID,
      name: SMART_ACCOUNT_CONTEXT_RULE_NAMES.vaultPasskey,
      signers: [passkeySigner],
    },
    {
      target: USDC_ID,
      name: SMART_ACCOUNT_CONTEXT_RULE_NAMES.usdcPasskey,
      signers: [passkeySigner],
    },
    {
      target: MARKET_SETTLEMENT_ID,
      name: SMART_ACCOUNT_CONTEXT_RULE_NAMES.settlementSession,
      signers: [signer],
    },
  ];

  for (const spec of ruleSpecs) {
    const exists = rules.some(
      (rule) =>
        rule.context_type.tag === "CallContract" &&
        rule.context_type.values[0] === spec.target &&
        rule.signers.length === spec.signers.length &&
        spec.signers.every((wanted) =>
          rule.signers.some((existing) => sameExternalSigner(existing, wanted)),
        ),
    );
    if (exists) continue;
    if (spec.signers.length !== 1) {
      throw new Error(
        `The passkey signer for ${spec.name} could not be read from the default rule.`,
      );
    }

    const tx = await kit.rules.add(
      createCallContractContext(spec.target),
      spec.name,
      spec.signers,
      new Map(),
    );
    if (hasSessionKeyOnDefault) {
      await submitCoSignedSessionAdmin(token, tx);
    } else {
      const submitted = await kit.signAndSubmitAdmin(tx);
      if (!submitted.success) {
        throw new Error(submitted.error.message);
      }
    }
  }

  await d5Api.confirmSessionKey(token, prepared.public_key);
}

async function submitCoSignedSessionAdmin(
  token: string,
  transaction: Awaited<ReturnType<SmartAccountKit["rules"]["add"]>>,
): Promise<void> {
  const kit = getSmartAccountKit();
  const signed = await kit.signAdmin(transaction, {
    resolveContextRuleIds: () => [0],
  });
  const operation = signed.built?.operations[0];
  if (!operation || operation.type !== "invokeHostFunction") {
    throw new Error("The smart-account repair call was not an invoke operation.");
  }
  const auth = operation.auth ?? [];
  if (auth.length !== 1) {
    throw new Error("The smart-account repair call did not contain one authorization.");
  }
  const submitted = await d5Api.submitSessionKeyAdminAction(token, {
    func: operation.func.toXdr("base64"),
    auth: auth.map((entry) => entry.toXdr("base64")),
  });
  if (!submitted.tx_hash) {
    throw new Error("The smart-account repair transaction was not confirmed.");
  }
}

function sameExternalSigner(
  left: { tag: string; values: readonly unknown[] },
  right: { tag: string; values: readonly unknown[] },
): boolean {
  if (left.tag !== "External" || right.tag !== "External") return false;
  if (left.values[0] !== right.values[0]) return false;
  const leftBytes = left.values[1];
  const rightBytes = right.values[1];
  if (!(leftBytes instanceof Uint8Array) || !(rightBytes instanceof Uint8Array)) {
    return false;
  }
  if (leftBytes.length !== rightBytes.length) return false;
  return leftBytes.every((byte, index) => byte === rightBytes[index]);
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

export async function withdrawVaultWithPasskey(
  amountDollars: number,
  recipientAddress: string,
): Promise<string> {
  const kit = getSmartAccountKit();
  if (!kit.contractId) throw new Error("Smart account is not connected.");
  if (!VAULT_ID.startsWith("C")) throw new Error("D5Vault contract id is not configured.");
  if (!recipientAddress.trim()) throw new Error("Enter a Stellar wallet address.");
  const amountStroops = BigInt(Math.round(amountDollars * 10_000_000));
  const assembled = await contract.AssembledTransaction.build({
    method: "withdraw",
    args: [
      nativeToScVal(kit.contractId, { type: "address" }),
      nativeToScVal(recipientAddress.trim(), { type: "address" }),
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
