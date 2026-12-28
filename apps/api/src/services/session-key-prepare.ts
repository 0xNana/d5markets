import { SMART_ACCOUNT_CONTEXT_RULE_NAMES } from "@d5markets/shared";

const CONTRACT_ID = /^C[A-Z0-9]{55}$/;

export interface SessionKeyPrepareInput {
  publicKey: string;
  verifier: string;
  vaultContractId: string;
  marketSettlementContractId: string;
  usdcContractId: string;
}

export interface SessionKeyPrepareResponse {
  public_key: string;
  verifier: string;
  vault_contract_id: string;
  market_settlement_contract_id: string;
  usdc_contract_id: string;
  settlement_rule_name: string;
  note: string;
}

function requireContractId(value: string, label: string): string {
  if (!CONTRACT_ID.test(value)) {
    throw new Error(`${label} contract id is not configured.`);
  }
  return value;
}

export function buildSessionKeyPrepareResponse(
  input: SessionKeyPrepareInput,
): SessionKeyPrepareResponse {
  const vaultContractId = requireContractId(input.vaultContractId, "D5Vault");
  const marketSettlementContractId = requireContractId(
    input.marketSettlementContractId,
    "MarketSettlement",
  );
  const usdcContractId = requireContractId(input.usdcContractId, "USDC");
  if (marketSettlementContractId === vaultContractId) {
    throw new Error(
      "MarketSettlement contract id must not be the D5Vault contract.",
    );
  }
  return {
    public_key: input.publicKey,
    verifier: input.verifier,
    vault_contract_id: vaultContractId,
    market_settlement_contract_id: marketSettlementContractId,
    usdc_contract_id: usdcContractId,
    settlement_rule_name: SMART_ACCOUNT_CONTEXT_RULE_NAMES.settlementSession,
    note: "Install this Ed25519 signer as the only signer on the D5 Settlement rule for the MarketSettlement contract, then confirm.",
  };
}
