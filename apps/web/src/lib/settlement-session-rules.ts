import { SMART_ACCOUNT_CONTEXT_RULE_NAMES } from "@d5markets/shared";
import {
  contextRuleHasSigners,
  type ContextRuleLike,
} from "./context-rules";

const CONTRACT_ID = /^C[A-Z0-9]{55}$/;

export interface TradingRuleContracts {
  vault: string;
  usdc: string;
  marketSettlement: string;
}

export interface SessionKeyPrepareContracts {
  vault_contract_id?: string | null;
  market_settlement_contract_id?: string | null;
  usdc_contract_id?: string | null;
  settlement_rule_name?: string | null;
}

export interface ContextRuleInstall {
  target: string;
  name: string;
  kind: "passkey" | "session";
  signers: unknown[];
}

export function isStellarContractId(value: string | null | undefined): value is string {
  return typeof value === "string" && CONTRACT_ID.test(value);
}

function contractIdOrFallback(
  serverValue: string | null | undefined,
  fallback: string,
  label: string,
): string {
  if (serverValue == null || serverValue === "") {
    if (!isStellarContractId(fallback)) {
      throw new Error(`${label} contract id is not configured.`);
    }
    return fallback;
  }
  if (!isStellarContractId(serverValue)) {
    throw new Error(
      `The API returned an invalid ${label} contract id, so the passkey rule was not installed.`,
    );
  }
  return serverValue;
}

export function resolveTradingRuleContracts(params: {
  prepared: SessionKeyPrepareContracts;
  fallback: TradingRuleContracts;
}): TradingRuleContracts {
  if (
    params.prepared.settlement_rule_name &&
    params.prepared.settlement_rule_name !== SMART_ACCOUNT_CONTEXT_RULE_NAMES.settlementSession
  ) {
    throw new Error(
      `The API requested a settlement rule named "${params.prepared.settlement_rule_name}", which this app cannot install.`,
    );
  }

  const contracts = {
    vault: contractIdOrFallback(
      params.prepared.vault_contract_id,
      params.fallback.vault,
      "D5Vault",
    ),
    usdc: contractIdOrFallback(
      params.prepared.usdc_contract_id,
      params.fallback.usdc,
      "USDC",
    ),
    marketSettlement: contractIdOrFallback(
      params.prepared.market_settlement_contract_id,
      params.fallback.marketSettlement,
      "MarketSettlement",
    ),
  };

  if (contracts.marketSettlement === contracts.vault) {
    throw new Error(
      "Refusing to install the D5 Settlement session rule on D5Vault. The reported MarketSettlement and D5Vault contracts are the same.",
    );
  }
  return contracts;
}

function policiesAreEmpty(policies: unknown): boolean {
  if (policies instanceof Map) return policies.size === 0;
  if (Array.isArray(policies)) return policies.length === 0;
  if (policies && typeof policies === "object") return Object.keys(policies).length === 0;
  return policies == null;
}

export function contextRuleMatchesApiRequirement(
  rule: ContextRuleLike,
  target: string,
  signers: readonly unknown[],
): boolean {
  return (
    contextRuleHasSigners(rule, target, signers) &&
    policiesAreEmpty(rule.policies)
  );
}

export function selectContextRulesToInstall(params: {
  existing: readonly ContextRuleLike[];
  contracts: TradingRuleContracts;
  passkeySigner: unknown;
  sessionSigner: unknown;
}): ContextRuleInstall[] {
  const specs: ContextRuleInstall[] = [
    {
      target: params.contracts.vault,
      name: SMART_ACCOUNT_CONTEXT_RULE_NAMES.vaultPasskey,
      kind: "passkey",
      signers: [params.passkeySigner],
    },
    {
      target: params.contracts.usdc,
      name: SMART_ACCOUNT_CONTEXT_RULE_NAMES.usdcPasskey,
      kind: "passkey",
      signers: [params.passkeySigner],
    },
    {
      target: params.contracts.marketSettlement,
      name: SMART_ACCOUNT_CONTEXT_RULE_NAMES.settlementSession,
      kind: "session",
      signers: [params.sessionSigner],
    },
  ];

  return specs.filter(
    (spec) =>
      !params.existing.some((rule) =>
        contextRuleMatchesApiRequirement(rule, spec.target, spec.signers),
      ),
  );
}

export function settlementRuleNeedsPasskey(
  installs: readonly ContextRuleInstall[],
): boolean {
  return installs.some((rule) => rule.kind === "session");
}
