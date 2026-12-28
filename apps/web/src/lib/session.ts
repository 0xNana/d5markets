import type { UserSummary } from "./api";

export const SESSION_STORAGE_KEY = "d5markets_session_v1";
export const LEGACY_TOKEN_STORAGE_KEY = "d5_token";

export type SessionMethod = "webauthn-passkey" | "delegated-session" | null;

export interface PersistedSession {
  token: string;
  user: UserSummary;
  method: SessionMethod;
}

export type SessionStorageLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

function browserStorage(): SessionStorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function isUserSummary(value: unknown): value is UserSummary {
  if (!value || typeof value !== "object") return false;
  const user = value as Partial<UserSummary>;
  return (
    typeof user.user_id === "string" &&
    typeof user.username === "string" &&
    typeof user.stellar_address === "string"
  );
}

function isSessionMethod(value: unknown): value is SessionMethod {
  return value === null || value === "webauthn-passkey" || value === "delegated-session";
}

export function readPersistedSession(
  storage: SessionStorageLike | null = browserStorage(),
): PersistedSession | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedSession>;
    if (
      typeof parsed.token !== "string" ||
      parsed.token.length === 0 ||
      !isUserSummary(parsed.user) ||
      !isSessionMethod(parsed.method ?? null)
    ) {
      return null;
    }
    return {
      token: parsed.token,
      user: parsed.user,
      method: parsed.method ?? null,
    };
  } catch {
    return null;
  }
}

export function writePersistedSession(
  session: PersistedSession,
  storage: SessionStorageLike | null = browserStorage(),
): void {
  if (!storage) return;
  storage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  storage.removeItem(LEGACY_TOKEN_STORAGE_KEY);
}

export function clearPersistedSession(
  storage: SessionStorageLike | null = browserStorage(),
): void {
  if (!storage) return;
  storage.removeItem(SESSION_STORAGE_KEY);
  storage.removeItem(LEGACY_TOKEN_STORAGE_KEY);
}

export function persistAuthState(
  token: string | null,
  user: UserSummary | null,
  method: SessionMethod = null,
  storage: SessionStorageLike | null = browserStorage(),
): void {
  if (token && user) {
    writePersistedSession({ token, user, method }, storage);
    return;
  }
  clearPersistedSession(storage);
}

export function isUnauthorizedSessionError(err: unknown): boolean {
  if (!err || typeof err !== "object" || !("status" in err)) return false;
  const status = (err as { status: unknown }).status;
  return status === 401 || status === 403;
}

export async function restoreAndRevalidateSession(params: {
  getAccount: (token: string) => Promise<UserSummary>;
  storage?: SessionStorageLike | null;
}): Promise<PersistedSession | null> {
  const storage = params.storage === undefined ? browserStorage() : params.storage;
  const persisted = readPersistedSession(storage);
  if (!persisted) {
    clearPersistedSession(storage);
    return null;
  }

  try {
    const account = await params.getAccount(persisted.token);
    const next = { token: persisted.token, user: account, method: persisted.method };
    writePersistedSession(next, storage);
    return next;
  } catch (err) {
    if (isUnauthorizedSessionError(err)) {
      clearPersistedSession(storage);
      return null;
    }
    return persisted;
  }
}
