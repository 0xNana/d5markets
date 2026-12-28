import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildSessionKeyPrepareResponse } from "./session-key-prepare.js";

const vault = "CCSPWYSW4WNKRWNU3KEKXWEORQ4TGLC6IF65PULDA7E4JCOSZAVMN7I6";
const settlement = "CDTH3LISCHWXL2IXWTP5XTZNRNREVVE4DMICTDRLFUOPL433WHTRBYE6";
const usdc = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

describe("session key prepare payload", () => {
  it("returns the active MarketSettlement and D5Vault contract ids", () => {
    const payload = buildSessionKeyPrepareResponse({
      publicKey: "ab".repeat(32),
      verifier: "CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4",
      vaultContractId: vault,
      marketSettlementContractId: settlement,
      usdcContractId: usdc,
    });
    assert.equal(payload.market_settlement_contract_id, settlement);
    assert.equal(payload.vault_contract_id, vault);
    assert.equal(payload.usdc_contract_id, usdc);
    assert.equal(payload.settlement_rule_name, "D5 Settlement");
    assert.notEqual(payload.market_settlement_contract_id, payload.vault_contract_id);
  });

  it("refuses to describe a settlement rule that would be installed on D5Vault", () => {
    assert.throws(
      () =>
        buildSessionKeyPrepareResponse({
          publicKey: "ab".repeat(32),
          verifier: "CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4",
          vaultContractId: vault,
          marketSettlementContractId: vault,
          usdcContractId: usdc,
        }),
      /must not be the D5Vault contract/,
    );
  });
});
