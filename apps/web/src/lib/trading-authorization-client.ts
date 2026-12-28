"use client";

import { d5Api } from "./api";
import {
  enableSmartAccountSessionKey,
  ensureSmartAccountConnected,
  isSmartAccountConfigured,
} from "./smart-account";
import {
  isTradingAuthorizationReady,
  type VaultAuthorizationSnapshot,
} from "./trading-authorization";

export async function ensurePasskeyTradingAuthorization(token: string): Promise<VaultAuthorizationSnapshot> {
  if (!isSmartAccountConfigured()) {
    throw new Error("Passkey smart accounts are not configured on this deployment.");
  }
  const current = await d5Api.getVault(token);
  if (current.session_key_recovery_required) {
    throw new Error(
      "This smart account still needs its original trading signer restored before instant trading can be enabled.",
    );
  }
  if (isTradingAuthorizationReady(current)) {
    return current;
  }

  await ensureSmartAccountConnected(token);
  await enableSmartAccountSessionKey(token);
  const refreshed = await d5Api.getVault(token);
  if (!isTradingAuthorizationReady(refreshed)) {
    throw new Error("Instant trading could not be enabled. Confirm the passkey prompt and try again.");
  }
  return refreshed;
}
