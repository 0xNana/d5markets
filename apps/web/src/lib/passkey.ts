import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/browser";
import { truncateAddress } from "smart-account-kit";
import { API_BASE } from "./api";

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
    avatar_seed: string;
    cash: string;
    buying_power: string;
    trade_credit: string;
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

function persistCredential(credentialId: string, username: string): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(
    PASSKEY_STORAGE_KEY,
    JSON.stringify({ credentialId, username } satisfies SavedPasskey),
  );
}

async function loginWithPasskey(credentialId?: string): Promise<PasskeyWalletResult> {
  const optionsRes = await postJson<{
    challenge_id: string;
    options: PublicKeyCredentialRequestOptionsJSON;
  }>("/trade-api/v1/auth/passkey/login/options", credentialId ? { credential_id: credentialId } : {});

  const assertion: AuthenticationResponseJSON = await startAuthentication({
    optionsJSON: optionsRes.options,
  });

  const verified = await postJson<{
    token: string;
    user: PasskeyWalletResult["user"];
    credential_id: string;
  }>("/trade-api/v1/auth/passkey/login/verify", {
    challenge_id: optionsRes.challenge_id,
    credential: assertion,
  });

  persistCredential(verified.credential_id, verified.user.username);
  return {
    stellarAddress: verified.user.stellar_address,
    credentialId: verified.credential_id,
    username: verified.user.username,
    method: "webauthn-passkey",
    token: verified.token,
    user: verified.user,
  };
}

async function registerPasskey(username?: string): Promise<PasskeyWalletResult> {
  const optionsRes = await postJson<{
    challenge_id: string;
    options: PublicKeyCredentialCreationOptionsJSON;
  }>("/trade-api/v1/auth/passkey/register/options", username ? { username } : {});

  const attestation: RegistrationResponseJSON = await startRegistration({
    optionsJSON: optionsRes.options,
  });

  const verified = await postJson<{
    token: string;
    user: PasskeyWalletResult["user"];
    credential_id: string;
  }>("/trade-api/v1/auth/passkey/register/verify", {
    challenge_id: optionsRes.challenge_id,
    username,
    credential: attestation,
  });

  persistCredential(verified.credential_id, verified.user.username);
  return {
    stellarAddress: verified.user.stellar_address,
    credentialId: verified.credential_id,
    username: verified.user.username,
    method: "webauthn-passkey",
    token: verified.token,
    user: verified.user,
  };
}

/**
 * Signs in with a verified WebAuthn passkey. Returning users complete an
 * assertion; first-time users register a new credential. Cancelled prompts
 * throw instead of minting a fake session.
 */
export async function createOrConnectPasskeyWallet(
  preferredUsername?: string,
): Promise<PasskeyWalletResult> {
  if (typeof window === "undefined" || typeof window.PublicKeyCredential === "undefined") {
    throw new Error("This browser does not support WebAuthn passkeys. Use the demo session instead.");
  }

  const saved = getSavedPasskeyWallet();
  if (saved?.credentialId) {
    try {
      return await loginWithPasskey(saved.credentialId);
    } catch (err) {
      const message = (err as Error).message.toLowerCase();
      if (message.includes("cancel") || message.includes("not allowed") || message.includes("abort")) {
        throw err;
      }
      // Server may have restarted and dropped in-memory credentials; register again.
    }
  }

  try {
    return await loginWithPasskey();
  } catch (err) {
    const message = (err as Error).message.toLowerCase();
    if (message.includes("cancel") || message.includes("not allowed") || message.includes("abort")) {
      throw new Error("Passkey sign-in was cancelled.");
    }
  }

  return registerPasskey(preferredUsername?.trim() || undefined);
}
