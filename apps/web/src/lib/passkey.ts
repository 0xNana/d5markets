import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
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
  isSmartAccountConfigured,
} from "./smart-account";
import { extractP256PublicKeyFromAttestation } from "./webauthn-pubkey";

export type PasskeyProgressStep =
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

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { message?: string } & T;
  if (!res.ok) {
    throw new Error(data.message ?? `HTTP ${res.status}`);
  }
  return data;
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
      credentialId: params.credentialId,
      contractId,
    });
  }
  const bound = await d5Api.bindSmartAccount(params.token, contractId, params.credentialId);
  persistCredential({
    credentialId: params.credentialId,
    username: params.username,
    publicKeyHex: params.publicKey ? bytesToHex(params.publicKey) : getSavedPasskeyWallet()?.publicKeyHex,
    contractId,
  });
  try {
    params.onProgress?.("session");
    await enableSmartAccountSessionKey(params.token);
    const refreshed = await d5Api.getAccount(params.token);
    return refreshed.account;
  } catch (err) {
    console.warn("[passkey] session key setup skipped:", (err as Error).message);
    return bound.user;
  }
}

async function loginWithPasskey(
  credentialId?: string,
  onProgress?: (step: PasskeyProgressStep) => void,
): Promise<PasskeyWalletResult> {
  onProgress?.("passkey");
  const optionsRes = await postJson<{
    challenge_id: string;
    options: PublicKeyCredentialRequestOptionsJSON;
  }>("/trade-api/v1/auth/passkey/login/options", credentialId ? { credential_id: credentialId } : {});

  const assertion: AuthenticationResponseJSON = await startAuthentication({
    optionsJSON: optionsRes.options,
  });

  onProgress?.("verifying");
  const verified = await postJson<{
    token: string;
    user: PasskeyWalletResult["user"];
    credential_id: string;
  }>("/trade-api/v1/auth/passkey/login/verify", {
    challenge_id: optionsRes.challenge_id,
    credential: assertion,
  });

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
): Promise<PasskeyWalletResult> {
  onProgress?.("passkey");
  const optionsRes = await postJson<{
    challenge_id: string;
    options: PublicKeyCredentialCreationOptionsJSON;
  }>("/trade-api/v1/auth/passkey/register/options", username ? { username } : {});

  const attestation: RegistrationResponseJSON = await startRegistration({
    optionsJSON: optionsRes.options,
  });

  onProgress?.("verifying");
  const verified = await postJson<{
    token: string;
    user: PasskeyWalletResult["user"];
    credential_id: string;
  }>("/trade-api/v1/auth/passkey/register/verify", {
    challenge_id: optionsRes.challenge_id,
    username,
    credential: attestation,
  });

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

/**
 * Signs in with a verified WebAuthn passkey. Returning users complete an
 * assertion; first-time users register a new credential. When the smart-account
 * factory is configured, the verified credential is bound to a secp256r1
 * Soroban contract wallet. Cancelled prompts throw instead of minting a fake session.
 */
export async function createOrConnectPasskeyWallet(
  preferredUsername?: string,
  onProgress?: (step: PasskeyProgressStep) => void,
): Promise<PasskeyWalletResult> {
  if (typeof window === "undefined" || typeof window.PublicKeyCredential === "undefined") {
    throw new Error("This browser does not support WebAuthn passkeys. Use the demo session instead.");
  }

  const saved = getSavedPasskeyWallet();
  if (saved?.credentialId) {
    try {
      return await loginWithPasskey(saved.credentialId, onProgress);
    } catch (err) {
      const message = (err as Error).message.toLowerCase();
      if (message.includes("cancel") || message.includes("not allowed") || message.includes("abort")) {
        throw err;
      }
    }
  }

  try {
    return await loginWithPasskey(undefined, onProgress);
  } catch (err) {
    const message = (err as Error).message.toLowerCase();
    if (message.includes("cancel") || message.includes("not allowed") || message.includes("abort")) {
      throw new Error("Passkey sign-in was cancelled.");
    }
  }

  return registerPasskey(preferredUsername?.trim() || undefined, onProgress);
}
