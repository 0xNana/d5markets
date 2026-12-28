import {
  startAuthentication,
  startRegistration,
  WebAuthnAbortService,
} from "@simplewebauthn/browser";
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/browser";
import { truncateAddress } from "smart-account-kit";
import { API_BASE, d5Api } from "./api";
import {
  connectSmartAccount,
  deploySmartAccountFromCredential,
  enableSmartAccountSessionKey,
  getLocalWalletBirthProvenance,
  getSmartAccountKit,
  isSmartAccountConfigured,
} from "./smart-account";
import {
  isPasskeyCancellation,
  provisionPasskeyTradingAuthorization,
} from "./trading-authorization";
import { extractP256PublicKeyFromAttestation } from "./webauthn-pubkey";

export type PasskeyProgressStep =
  | "requesting"
  | "passkey"
  | "verifying"
  | "deploying"
  | "connecting"
  | "session";

export interface PasskeyWalletResult {
  stellarAddress: string;
  credentialId: string;
  username: string;
  method: "webauthn-passkey" | "delegated-session";
  token: string;
  user: {
    user_id: string;
    username: string;
    stellar_address: string;
    account_kind?: "guest" | "passkey" | "smart-account" | "bot";
    avatar_seed: string;
    cash: string;
    buying_power: string;
    trade_credit: string;
    vault_available?: string;
    last_vault_tx?: string | null;
    session_key_ready?: boolean;
    elo: number;
    elo_tier: string;
    wins: number;
    losses: number;
    volume: string;
    realized_pnl: string;
    reward_points: number;
  };
}

const PASSKEY_STORAGE_KEY = "d5markets_passkey_wallet_v2";
const PASSKEY_SERVICE_TIMEOUT_MS = 20_000;
const PASSKEY_CEREMONY_FALLBACK_TIMEOUT_MS = 90_000;
const PASSKEY_CEREMONY_GRACE_MS = 30_000;
let activePasskeyAttempt: AbortController | null = null;

function beginPasskeyAttempt(): AbortController {
  cancelPasskeyAttempt();
  const controller = new AbortController();
  activePasskeyAttempt = controller;
  return controller;
}

function finishPasskeyAttempt(controller: AbortController): void {
  if (activePasskeyAttempt === controller) activePasskeyAttempt = null;
}

export function cancelPasskeyAttempt(): void {
  activePasskeyAttempt?.abort();
  activePasskeyAttempt = null;
  WebAuthnAbortService.cancelCeremony();
}

function throwIfPasskeyAttemptAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new DOMException("Passkey request canceled.", "AbortError");
  }
}

async function startPasskeyCeremony<T>(
  start: () => Promise<T>,
  signal: AbortSignal,
  browserTimeoutMs?: number,
): Promise<T> {
  throwIfPasskeyAttemptAborted(signal);
  const ceremonyTimeoutMs =
    Math.max(PASSKEY_CEREMONY_FALLBACK_TIMEOUT_MS, browserTimeoutMs ?? 0) +
    PASSKEY_CEREMONY_GRACE_MS;
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const cancelOnAbort = () => WebAuthnAbortService.cancelCeremony();
  signal.addEventListener("abort", cancelOnAbort, { once: true });

  try {
    return await Promise.race([
      start(),
      new Promise<T>((_resolve, reject) => {
        timeoutId = setTimeout(() => {
          reject(new Error("Passkey request timed out. Retry from the browser profile where your D5 passkey is saved."));
          WebAuthnAbortService.cancelCeremony();
        }, ceremonyTimeoutMs);
      }),
    ]);
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    signal.removeEventListener("abort", cancelOnAbort);
  }
}

interface SavedPasskey {
  credentialId: string;
  username: string;
  publicKeyHex?: string;
  contractId?: string;
}

export function getSavedPasskeyWallet(): SavedPasskey | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(PASSKEY_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as SavedPasskey) : null;
  } catch {
    return null;
  }
}

export function formatShortAddress(addr: string): string {
  try {
    return truncateAddress(addr, 4);
  } catch {
    return addr.length > 10 ? `${addr.slice(0, 4)}...${addr.slice(-4)}` : addr;
  }
}

async function postJson<T>(path: string, body: unknown, signal: AbortSignal): Promise<T> {
  throwIfPasskeyAttemptAborted(signal);
  const requestController = new AbortController();
  let timedOut = false;
  const abortRequest = () => requestController.abort(signal.reason);
  signal.addEventListener("abort", abortRequest, { once: true });
  const timeoutId = setTimeout(() => {
    timedOut = true;
    requestController.abort(new DOMException("Passkey service request timed out.", "TimeoutError"));
  }, PASSKEY_SERVICE_TIMEOUT_MS);

  try {
    const res = await fetch(`${API_BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: requestController.signal,
    });
    const data = (await res.json().catch((err: unknown) => {
      if (requestController.signal.aborted) throw err;
      return {};
    })) as { message?: string } & T;
    if (!res.ok) {
      throw new Error(data.message ?? `HTTP ${res.status}`);
    }
    return data;
  } catch (err) {
    if (timedOut) throw new Error("The D5 passkey service did not respond in time. Try again.");
    throw err;
  } finally {
    clearTimeout(timeoutId);
    signal.removeEventListener("abort", abortRequest);
  }
}

function persistCredential(saved: SavedPasskey): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(PASSKEY_STORAGE_KEY, JSON.stringify(saved));
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function bindAndEnableSession(params: {
  token: string;
  credentialId: string;
  username: string;
  publicKey?: Uint8Array;
  existingContractId?: string;
  mode: "signup" | "login";
  onProgress?: (step: PasskeyProgressStep) => void;
}): Promise<PasskeyWalletResult["user"] | null> {
  if (!isSmartAccountConfigured()) return null;
  let contractId = params.existingContractId;
  if (!contractId && params.publicKey) {
    params.onProgress?.("deploying");
    const deployed = await deploySmartAccountFromCredential({
      credentialId: params.credentialId,
      publicKey: params.publicKey,
      nickname: params.username,
    });
    contractId = deployed.contractId;
  } else {
    params.onProgress?.("connecting");
    contractId = await connectSmartAccount({
      token: params.token,
      credentialId: params.credentialId,
      contractId,
    });
  }
  const provenance = await getLocalWalletBirthProvenance(params.credentialId, contractId);
  const bound = await d5Api.bindSmartAccount(
    params.token,
    contractId,
    params.credentialId,
    provenance ?? undefined,
  );
  persistCredential({
    credentialId: params.credentialId,
    username: params.username,
    publicKeyHex: params.publicKey ? bytesToHex(params.publicKey) : getSavedPasskeyWallet()?.publicKeyHex,
    contractId,
  });
  try {
    params.onProgress?.("session");
    await provisionPasskeyTradingAuthorization({
      mode: params.mode,
      getVault: () => d5Api.getVault(params.token),
      enableSession: () => enableSmartAccountSessionKey(params.token),
    });
    const refreshed = await d5Api.getAccount(params.token);
    return refreshed.account;
  } catch (err) {
    if (isPasskeyCancellation(err)) {
      console.warn("[passkey] instant trading setup canceled during sign-in");
    } else {
      console.warn("[passkey] instant trading setup deferred:", (err as Error).message);
    }
    return bound.user;
  }
}

async function loginWithPasskey(
  credentialId?: string,
  onProgress?: (step: PasskeyProgressStep) => void,
  signal?: AbortSignal,
): Promise<PasskeyWalletResult> {
  if (!signal) throw new Error("Passkey request is missing its cancellation signal.");
  onProgress?.("requesting");
  const optionsRes = await postJson<{
    challenge_id: string;
    options: PublicKeyCredentialRequestOptionsJSON;
  }>(
    "/trade-api/v1/auth/passkey/login/options",
    credentialId ? { credential_id: credentialId } : {},
    signal,
  );

  throwIfPasskeyAttemptAborted(signal);
  onProgress?.("passkey");
  const assertion: AuthenticationResponseJSON = await startPasskeyCeremony(
    () => startAuthentication({ optionsJSON: optionsRes.options }),
    signal,
    optionsRes.options.timeout,
  );

  onProgress?.("verifying");
  const verified = await postJson<{
    token: string;
    user: PasskeyWalletResult["user"];
    credential_id: string;
  }>("/trade-api/v1/auth/passkey/login/verify", {
    challenge_id: optionsRes.challenge_id,
    credential: assertion,
  }, signal);
  throwIfPasskeyAttemptAborted(signal);

  persistCredential({
    credentialId: verified.credential_id,
    username: verified.user.username,
    publicKeyHex: getSavedPasskeyWallet()?.publicKeyHex,
    contractId: verified.user.stellar_address.startsWith("C")
      ? verified.user.stellar_address
      : getSavedPasskeyWallet()?.contractId,
  });

  let user = verified.user;
  if (isSmartAccountConfigured()) {
    try {
      const saved = getSavedPasskeyWallet();
      const boundUser = await bindAndEnableSession({
        token: verified.token,
        credentialId: verified.credential_id,
        username: verified.user.username,
        publicKey: saved?.publicKeyHex ? hexToBytes(saved.publicKeyHex) : undefined,
        existingContractId: verified.user.stellar_address.startsWith("C")
          ? verified.user.stellar_address
          : saved?.contractId,
        mode: "login",
        onProgress,
      });
      if (boundUser) user = boundUser;
    } catch (err) {
      console.warn("[passkey] smart account reconnect failed:", (err as Error).message);
    }
  }

  return {
    stellarAddress: user.stellar_address,
    credentialId: verified.credential_id,
    username: user.username,
    method: "webauthn-passkey",
    token: verified.token,
    user,
  };
}

async function registerPasskey(
  username?: string,
  onProgress?: (step: PasskeyProgressStep) => void,
  signal?: AbortSignal,
): Promise<PasskeyWalletResult> {
  if (!signal) throw new Error("Passkey request is missing its cancellation signal.");
  onProgress?.("requesting");
  const optionsRes = await postJson<{
    challenge_id: string;
    options: PublicKeyCredentialCreationOptionsJSON;
  }>("/trade-api/v1/auth/passkey/register/options", username ? { username } : {}, signal);

  throwIfPasskeyAttemptAborted(signal);
  onProgress?.("passkey");
  const attestation: RegistrationResponseJSON = await startPasskeyCeremony(
    () => startRegistration({ optionsJSON: optionsRes.options }),
    signal,
    optionsRes.options.timeout,
  );

  onProgress?.("verifying");
  const verified = await postJson<{
    token: string;
    user: PasskeyWalletResult["user"];
    credential_id: string;
  }>("/trade-api/v1/auth/passkey/register/verify", {
    challenge_id: optionsRes.challenge_id,
    username,
    credential: attestation,
  }, signal);
  throwIfPasskeyAttemptAborted(signal);

  const publicKey = extractP256PublicKeyFromAttestation(attestation.response.attestationObject);
  persistCredential({
    credentialId: verified.credential_id,
    username: verified.user.username,
    publicKeyHex: bytesToHex(publicKey),
  });

  let user = verified.user;
  if (isSmartAccountConfigured()) {
    const boundUser = await bindAndEnableSession({
      token: verified.token,
      credentialId: verified.credential_id,
      username: verified.user.username,
      publicKey,
      mode: "signup",
      onProgress,
    });
    if (boundUser) user = boundUser;
  }

  return {
    stellarAddress: user.stellar_address,
    credentialId: verified.credential_id,
    username: user.username,
    method: "webauthn-passkey",
    token: verified.token,
    user,
  };
}

function assertWebAuthnSupported(): void {
  if (typeof window === "undefined" || typeof window.PublicKeyCredential === "undefined") {
    throw new Error("This browser does not support WebAuthn passkeys. Use the demo session instead.");
  }
}


function isUnknownPasskeyCredential(err: unknown): boolean {
  const message = err instanceof Error ? err.message.toLowerCase() : "";
  return message.includes("isn't registered") || message.includes("unknown passkey credential");
}

/**
 * Signs in with a verified WebAuthn passkey. When the smart-account factory is
 * configured, the verified credential is bound to a secp256r1 Soroban wallet.
 */
export async function signInWithPasskey(
  onProgress?: (step: PasskeyProgressStep) => void,
): Promise<PasskeyWalletResult> {
  assertWebAuthnSupported();
  const controller = beginPasskeyAttempt();
  try {
    const saved = getSavedPasskeyWallet();
    if (saved?.credentialId) {
      try {
        return await loginWithPasskey(saved.credentialId, onProgress, controller.signal);
      } catch (err) {
        if (isPasskeyCancellation(err)) throw new Error("Passkey sign-in was cancelled.");
        if (!isUnknownPasskeyCredential(err)) throw err;
      }
    }

    try {
      return await loginWithPasskey(undefined, onProgress, controller.signal);
    } catch (err) {
      if (isPasskeyCancellation(err)) throw new Error("Passkey sign-in was cancelled.");
      throw err;
    }
  } finally {
    finishPasskeyAttempt(controller);
  }
}

/**
 * Reconnects an existing D5 smart account by proving possession of a passkey
 * whose public key is already recorded in the account's onchain default rule.
 */
export async function recoverSmartAccountWithPasskey(
  contractId: string,
  onProgress?: (step: PasskeyProgressStep) => void,
): Promise<PasskeyWalletResult> {
  assertWebAuthnSupported();
  const normalizedContractId = contractId.trim().toUpperCase();
  if (!/^C[A-Z0-9]{55}$/.test(normalizedContractId)) {
    throw new Error("Enter the full C... Stellar smart-account address.");
  }

  const controller = beginPasskeyAttempt();
  try {
    onProgress?.("requesting");
    const optionsRes = await postJson<{
      challenge_id: string;
      options: PublicKeyCredentialRequestOptionsJSON;
    }>("/trade-api/v1/auth/passkey/recovery/options", {
      contract_id: normalizedContractId,
    }, controller.signal);
    throwIfPasskeyAttemptAborted(controller.signal);
    onProgress?.("passkey");
    const assertion = await startPasskeyCeremony(
      () => startAuthentication({ optionsJSON: optionsRes.options }),
      controller.signal,
      optionsRes.options.timeout,
    );

    onProgress?.("verifying");
    const verified = await postJson<{
      token: string;
      user: PasskeyWalletResult["user"];
      credential_id: string;
      public_key: string;
    }>("/trade-api/v1/auth/passkey/recovery/verify", {
      challenge_id: optionsRes.challenge_id,
      contract_id: normalizedContractId,
      credential: assertion,
    }, controller.signal);
    if (!/^[a-fA-F0-9]{130}$/.test(verified.public_key)) {
      throw new Error("The recovered onchain passkey key is malformed.");
    }

    persistCredential({
      credentialId: verified.credential_id,
      username: verified.user.username,
      publicKeyHex: verified.public_key.toLowerCase(),
      contractId: normalizedContractId,
    });

    let user = verified.user;
    if (isSmartAccountConfigured()) {
      try {
        const publicKey = hexToBytes(verified.public_key);
        await getSmartAccountKit().credentials.save({
          credentialId: verified.credential_id,
          publicKey,
          nickname: verified.user.username,
          contractId: normalizedContractId,
          isPrimary: true,
        });
        const boundUser = await bindAndEnableSession({
          token: verified.token,
          credentialId: verified.credential_id,
          username: verified.user.username,
          publicKey,
          existingContractId: normalizedContractId,
          mode: "login",
          onProgress,
        });
        if (boundUser) user = boundUser;
      } catch (err) {
        console.warn("[passkey] recovered smart account reconnect incomplete:", (err as Error).message);
      }
    }

    return {
      stellarAddress: user.stellar_address,
      credentialId: verified.credential_id,
      username: user.username,
      method: "webauthn-passkey",
      token: verified.token,
      user,
    };
  } finally {
    finishPasskeyAttempt(controller);
  }
}

/**
 * Registers a new user and passkey without attempting sign-in first.
 */
export async function createPasskeyWallet(
  preferredUsername?: string,
  onProgress?: (step: PasskeyProgressStep) => void,
): Promise<PasskeyWalletResult> {
  assertWebAuthnSupported();
  const controller = beginPasskeyAttempt();
  try {
    return await registerPasskey(
      preferredUsername?.trim() || undefined,
      onProgress,
      controller.signal,
    );
  } finally {
    finishPasskeyAttempt(controller);
  }
}
