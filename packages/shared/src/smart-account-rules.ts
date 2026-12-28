/** OpenZeppelin Stellar smart-account `MAX_NAME_SIZE` for context rule names. */
export const SMART_ACCOUNT_CONTEXT_RULE_NAME_MAX_BYTES = 20;

/**
 * Canonical Smart Account context-rule names used by the web client and the
 * API repair path. Every value must stay within
 * {@link SMART_ACCOUNT_CONTEXT_RULE_NAME_MAX_BYTES} UTF-8 bytes.
 */
export const SMART_ACCOUNT_CONTEXT_RULE_NAMES = {
  vaultPasskey: "D5 Vault passkey",
  usdcPasskey: "D5 USDC passkey",
  settlementSession: "D5 Settlement",
} as const;

export type SmartAccountContextRuleName =
  (typeof SMART_ACCOUNT_CONTEXT_RULE_NAMES)[keyof typeof SMART_ACCOUNT_CONTEXT_RULE_NAMES];

export function smartAccountContextRuleNameByteLength(name: string): number {
  return new TextEncoder().encode(name).length;
}

export function listSmartAccountContextRuleNames(): SmartAccountContextRuleName[] {
  return Object.values(SMART_ACCOUNT_CONTEXT_RULE_NAMES);
}
