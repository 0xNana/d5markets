"use client";

import { contract, nativeToScVal } from "@stellar/stellar-sdk";
import {
  LocalStorageAdapter,
  SmartAccountKit,
  createEd25519Signer,
  createCallContractContext,
  createWebAuthnSigner,
} from "smart-account-kit";
import type { WalletBirthProvenance } from "@d5markets/shared";
import { API_BASE, d5Api } from "./api";
import { sameExternalSigner, signerParts } from "./context-rules";
import {
  resolveTradingRuleContracts,
  selectContextRulesToInstall,
} from "./settlement-session-rules";
import { readPersistedSession } from "./session";
import {
  ensureSmartAccountConnected as ensureSmartAccountConnectedWithDeps,
  restoreSmartAccountConnection as restoreSmartAccountConnectionWithDeps,
  type SavedSmartAccountIdentity,
  type SmartAccountReconnectDeps,
} from "./smart-account-session";
import { hexToBytes } from "./webauthn-pubkey";
import { resolveWebAuthnRpId } from "./webauthn-rp";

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
  "CDTH3LISCHWXL2IXWTP5XTZNRNREVVE4DMICTDRLFUOPL433WHTRBYE6";
const RELAYER_URL =
  process.env.NEXT_PUBLIC_SMART_ACCOUNT_RELAYER_URL ?? `${API_BASE}/trade-api/v1/relayer`;
const PASSKEY_STORAGE_KEY = "d5markets_passkey_wallet_v2";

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
      rpId: resolveWebAuthnRpId(
        typeof window !== "undefined" ? window.location.hostname : "localhost",
      ),
      rpName: "d5markets",
      storage: smartAccountStorage,
      contextRuleProbe: { maxRuleId: 128 },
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

function readSavedSmartAccountIdentity(): SavedSmartAccountIdentity | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(PASSKEY_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { credentialId?: string; contractId?: string };
      if (parsed.credentialId) {
        return { credentialId: parsed.credentialId, contractId: parsed.contractId };
      }
    }
  } catch {
    // Fall through to the persisted D5 session when local passkey metadata is missing.
  }
  const session = readPersistedSession();
  if (session?.user.stellar_address.startsWith("C")) {
    return {
      credentialId: "",
      contractId: session.user.stellar_address,
    };
  }
  return null;
}

async function hydrateSavedWalletIfNeeded(
  token: string | null | undefined,
  identity: SavedSmartAccountIdentity,
): Promise<SavedSmartAccountIdentity> {
  if (!identity.credentialId || !identity.contractId || !token) return identity;
  const kit = getSmartAccountKit();
  await bindLocalCredentialToContract(identity.credentialId, identity.contractId, false);
  if (!(await getLocalWalletBirthProvenance(identity.credentialId, identity.contractId))) {
    await hydrateLocalCredentialFromServer(
      kit,
      token,
      identity.credentialId,
      identity.contractId,
    );
  }
  return identity;
}

function smartAccountReconnectDeps(token?: string | null): SmartAccountReconnectDeps {
  return {
    getConnection: () => {
      const kit = getSmartAccountKit();
      return { isConnected: kit.isConnected, contractId: kit.contractId };
    },
    silentRestore: async () => {
      const kit = getSmartAccountKit();
      const restored = await kit.connectWallet();
      return restored?.contractId
        ? { isConnected: true, contractId: restored.contractId }
        : { isConnected: kit.isConnected, contractId: kit.contractId };
    },
    connectSavedWallet: async (identity, prompt) => {
      if (!identity.credentialId) return null;
      const sessionToken = token ?? readPersistedSession()?.token ?? null;
      await hydrateSavedWalletIfNeeded(sessionToken, identity);
      const kit = getSmartAccountKit();
      const connected = await kit.connectWallet({
        credentialId: identity.credentialId,
        contractId: identity.contractId,
        prompt,
      });
      return connected?.contractId
        ? { isConnected: true, contractId: connected.contractId }
        : null;
    },
    readSavedIdentity: readSavedSmartAccountIdentity,
  };
}

export async function restoreSmartAccountConnection(options?: {
  prompt?: boolean;
  token?: string | null;
}): Promise<string | null> {
  if (!isSmartAccountConfigured()) return null;
  return restoreSmartAccountConnectionWithDeps(
    smartAccountReconnectDeps(options?.token),
    { prompt: options?.prompt ?? false },
  );
}

export async function ensureSmartAccountConnected(token?: string | null): Promise<string> {
  if (!isSmartAccountConfigured()) {
    throw new Error("Passkey smart accounts are not configured on this deployment.");
  }
  return ensureSmartAccountConnectedWithDeps(smartAccountReconnectDeps(token));
}

export async function disconnectSmartAccount(): Promise<void> {
  if (!kitSingleton) return;
  try {
    await kitSingleton.disconnect();
  } catch {
    // Logout should still clear the D5 session if the kit disconnect fails.
  }
}

export async function connectSmartAccount(params: {
  token: string;
  credentialId: string;
  contractId?: string;
  prompt?: boolean;
}): Promise<string> {
  const kit = getSmartAccountKit();
  if (kit.isConnected && kit.contractId && (!params.contractId || kit.contractId === params.contractId)) {
    return kit.contractId;
  }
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
  if (params.prompt === false) {
    const restored = await restoreSmartAccountConnection({
      prompt: false,
      token: params.token,
    });
    if (restored) return restored;
  }
  const connected = await kit.connectWallet({
    credentialId: params.credentialId,
    contractId: params.contractId,
    prompt: params.prompt ?? true,
  });
  if (!connected?.contractId) {
    throw new Error("Could not reconnect the passkey smart account.");
  }
  return connected.contractId;
}

export async function enableSmartAccountSessionKey(token: string): Promise<void> {
  await ensureSmartAccountConnected(token);
  const kit = getSmartAccountKit();
  try {
    const vault = await d5Api.getVault(token);
    if (
      vault.session_key_ready &&
      vault.vault_withdraw_rules_ready &&
      vault.vault_deposit_rules_ready &&
      vault.onchain_rules_ready &&
      !vault.session_key_recovery_required
    ) {
      return;
    }
  } catch {
    // Continue with on-chain rule installation when the readiness read fails.
  }
  const prepared = await d5Api.prepareSessionKey(token);
  const contracts = resolveTradingRuleContracts({
    prepared,
    fallback: {
      vault: VAULT_ID,
      usdc: USDC_ID,
      marketSettlement: MARKET_SETTLEMENT_ID,
    },
  });
  const signer = createEd25519Signer(prepared.verifier, hexToBytes(prepared.public_key));

  const rules = await listAllContextRules();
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
  const hasUnexpectedEd25519Signer = defaultRule.signers.some((existing) => {
    const parts = signerParts(existing);
    return Boolean(
      parts &&
        parts.verifier === prepared.verifier &&
        !sameExternalSigner(existing, signer),
    );
  });
  if (hasUnexpectedEd25519Signer) {
    throw new Error(
      "This smart account has a different session key on its default rule. Reconnect the account before enabling trading.",
    );
  }

  // Contract-scoped rules let the passkey handle deposits while the backend
  // session key is limited to the MarketSettlement contract the API will verify.
  const pending = selectContextRulesToInstall({
    existing: rules,
    contracts,
    passkeySigner,
    sessionSigner: signer,
  });

  for (const spec of pending) {
    if (spec.signers.length !== 1) {
      throw new Error(
        `The signer for ${spec.name} could not be read from the default rule.`,
      );
    }

    const tx = await kit.rules.add(
      createCallContractContext(spec.target),
      spec.name,
      spec.signers as Parameters<SmartAccountKit["rules"]["add"]>[2],
      new Map(),
    );
    if (hasSessionKeyOnDefault) {
      await submitCoSignedSessionAdmin(token, tx);
    } else {
      const submitted = await kit.signAndSubmitAdmin(tx);
      if (!submitted.success) {
        throw new Error(
          submitted.error?.message ||
            `Passkey signing failed while installing ${spec.name}.`,
        );
      }
    }
  }

  try {
    await d5Api.confirmSessionKey(token, prepared.public_key);
  } catch (err) {
    const detail =
      err instanceof Error
        ? err.message
        : "The D5 settlement session rule is not installed yet.";
    throw new Error(
      `Instant trading was not enabled for MarketSettlement ${contracts.marketSettlement}. ${detail}`,
    );
  }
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

async function listAllContextRules(): Promise<
  Array<{
    id: number;
    context_type: unknown;
    signers: unknown[];
  }>
> {
  const kit = getSmartAccountKit();
  const count = await kit.rules.count();
  if (!Number.isSafeInteger(count) || count < 1 || count > 128) {
    throw new Error("The smart account authorization rules could not be read.");
  }
  const rules = [];
  for (let id = 0; id < count; id++) {
    try {
      const { result } = await kit.rules.get(id);
      rules.push(result);
    } catch {
      // Deleted rule ids stay in the monotonic counter and should be skipped.
    }
  }
  return rules;
}

export async function depositVaultWithPasskey(amountDollars: number): Promise<string> {
  const contractId = await ensureSmartAccountConnected();
  const kit = getSmartAccountKit();
  if (!VAULT_ID.startsWith("C")) throw new Error("D5Vault contract id is not configured.");
  const amountStroops = BigInt(Math.round(amountDollars * 10_000_000));
  const assembled = await contract.AssembledTransaction.build({
    method: "deposit",
    args: [
      nativeToScVal(contractId, { type: "address" }),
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
  const contractId = await ensureSmartAccountConnected();
  const kit = getSmartAccountKit();
  if (!VAULT_ID.startsWith("C")) throw new Error("D5Vault contract id is not configured.");
  if (!recipientAddress.trim()) throw new Error("Enter a Stellar wallet address.");
  const amountStroops = BigInt(Math.round(amountDollars * 10_000_000));
  const assembled = await contract.AssembledTransaction.build({
    method: "withdraw",
    args: [
      nativeToScVal(contractId, { type: "address" }),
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
