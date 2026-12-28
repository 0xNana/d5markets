export const SMART_ACCOUNT_DISCONNECTED_ERROR = "Smart account is not connected.";

export interface SavedSmartAccountIdentity {
  credentialId: string;
  contractId?: string;
}

export interface SmartAccountConnectionState {
  isConnected: boolean;
  contractId?: string;
}

export interface SmartAccountReconnectDeps {
  getConnection: () => SmartAccountConnectionState;
  silentRestore: () => Promise<SmartAccountConnectionState | null>;
  connectSavedWallet: (
    identity: SavedSmartAccountIdentity,
    prompt: boolean,
  ) => Promise<SmartAccountConnectionState | null>;
  readSavedIdentity: () => SavedSmartAccountIdentity | null;
}

export function isPasskeySmartAccountSession(session: {
  method?: string | null;
  user?: { account_kind?: string; stellar_address?: string } | null;
} | null): boolean {
  if (!session?.user) return false;
  return (
    session.method === "webauthn-passkey" ||
    session.user.account_kind === "smart-account" ||
    Boolean(session.user.stellar_address?.startsWith("C"))
  );
}

export async function restoreSmartAccountConnection(
  deps: SmartAccountReconnectDeps,
  options: { prompt?: boolean } = {},
): Promise<string | null> {
  const current = deps.getConnection();
  if (current.isConnected && current.contractId) {
    return current.contractId;
  }

  try {
    const silent = await deps.silentRestore();
    if (silent?.isConnected && silent.contractId) {
      return silent.contractId;
    }
  } catch {
    // Fall through to saved-wallet reconnect when the kit session is missing.
  }

  const saved = deps.readSavedIdentity();
  if (!saved?.credentialId) {
    return null;
  }

  // smart-account-kit prompts for WebAuthn whenever a credentialId is supplied
  // and the stored kit session cannot be restored. Keep page-load reconnect
  // silent; prompt only inside a user action.
  if (!options.prompt) {
    return null;
  }

  const connected = await deps.connectSavedWallet(saved, true);
  return connected?.contractId ?? null;
}

export async function ensureSmartAccountConnected(
  deps: SmartAccountReconnectDeps,
): Promise<string> {
  const restored = await restoreSmartAccountConnection(deps, { prompt: true });
  if (!restored) {
    throw new Error("Confirm your passkey to reconnect this smart account.");
  }
  return restored;
}

export async function runConnectedSmartAccountOperation<T>(params: {
  deps: SmartAccountReconnectDeps;
  operation: (contractId: string) => Promise<T>;
}): Promise<T> {
  const contractId = await ensureSmartAccountConnected(params.deps);
  return params.operation(contractId);
}
