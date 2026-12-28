import { ApiRequestError } from "./api";

export const INSTANT_TRADING_PROGRESS = "Enabling instant trading...";
export const INSTANT_TRADING_TRADE_PROMPT = "Confirm passkey once to enable instant trading";
export const SETTLEMENT_RULE_JARGON = "MarketSettlement session rule";

export const SETTLEMENT_AUTHORIZATION_ERROR_CODES = [
  "SETTLEMENT_SESSION_NOT_READY",
  "SETTLEMENT_AUTHORIZATION_NOT_READY",
] as const;

export interface VaultAuthorizationSnapshot {
  session_key_ready: boolean;
  session_key_recovery_required: boolean;
  vault_withdraw_rules_ready: boolean;
  vault_deposit_rules_ready: boolean;
  onchain_rules_ready: boolean;
}

export function isTradingAuthorizationReady(
  vault: VaultAuthorizationSnapshot | null | undefined,
): boolean {
  return Boolean(
    vault &&
      vault.session_key_ready &&
      vault.vault_withdraw_rules_ready &&
      vault.vault_deposit_rules_ready &&
      vault.onchain_rules_ready &&
      !vault.session_key_recovery_required,
  );
}

export function vaultPanelAuthorizationBanner(
  vault: VaultAuthorizationSnapshot | null | undefined,
): string | null {
  if (!vault || vault.session_key_recovery_required) return null;
  // Missing vault/USDC/settlement rules are provisioned during passkey
  // creation, login, deposit, or the next trade. The trading terminal never
  // shows a standing authorization banner for those cases.
  return null;
}

export function isSettlementAuthorizationError(err: unknown): boolean {
  if (err instanceof ApiRequestError) {
    if (
      err.code &&
      SETTLEMENT_AUTHORIZATION_ERROR_CODES.includes(
        err.code as (typeof SETTLEMENT_AUTHORIZATION_ERROR_CODES)[number],
      )
    ) {
      return true;
    }
  }
  const message = err instanceof Error ? err.message.toLowerCase() : "";
  return (
    message.includes("settlement authorization") ||
    message.includes("trading session is not ready") ||
    message.includes("has not authorized d5 settlement") ||
    message.includes("d5 settlement session rule")
  );
}

export function isPasskeyCancellation(err: unknown): boolean {
  if (err instanceof Error && err.name === "AbortError") return true;
  const message = err instanceof Error ? err.message.toLowerCase() : "";
  return message.includes("cancel") || message.includes("not allowed") || message.includes("abort");
}

export async function provisionPasskeyTradingAuthorization(params: {
  mode: "signup" | "login";
  getVault: () => Promise<VaultAuthorizationSnapshot>;
  enableSession: () => Promise<void>;
}): Promise<"skipped" | "provisioned"> {
  if (params.mode === "login") {
    try {
      const vault = await params.getVault();
      if (isTradingAuthorizationReady(vault)) {
        return "skipped";
      }
    } catch {
      // A readiness read failure should not skip the one-time login setup.
    }
  }
  await params.enableSession();
  return "provisioned";
}

export async function runTradeWithTradingAuthorization<T>(params: {
  trade: () => Promise<T>;
  ensureReady: () => Promise<void>;
  onPrompt?: (message: string) => void;
  isReady?: () => boolean;
}): Promise<T> {
  if (params.isReady && !params.isReady()) {
    params.onPrompt?.(INSTANT_TRADING_TRADE_PROMPT);
    await params.ensureReady();
    return params.trade();
  }
  try {
    return await params.trade();
  } catch (err) {
    if (!isSettlementAuthorizationError(err)) throw err;
    params.onPrompt?.(INSTANT_TRADING_TRADE_PROMPT);
    await params.ensureReady();
    return await params.trade();
  }
}
