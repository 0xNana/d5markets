import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  resolveTradingRuleContracts,
  selectContextRulesToInstall,
  settlementRuleNeedsPasskey,
} from "./settlement-session-rules";

const vault = "CCSPWYSW4WNKRWNU3KEKXWEORQ4TGLC6IF65PULDA7E4JCOSZAVMN7I6";
const usdc = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const liveSettlement = "CDTH3LISCHWXL2IXWTP5XTZNRNREVVE4DMICTDRLFUOPL433WHTRBYE6";
const staleSettlement = "CAVK3Q3IZOIONZCL3VHXP75XBKNW6O6NIKEUP3ICIKFBHKOPZCO3HVGW";

const passkeySigner = {
  tag: "External",
  values: ["CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F", new Uint8Array([4, 5, 6])],
};
const sessionSigner = {
  tag: "External",
  values: ["CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4", new Uint8Array(32).fill(7)],
};

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

describe("trading rule contract resolution", () => {
  it("prefers the MarketSettlement and D5Vault ids returned by session-key prepare", () => {
    const contracts = resolveTradingRuleContracts({
      prepared: {
        vault_contract_id: vault,
        market_settlement_contract_id: liveSettlement,
        usdc_contract_id: usdc,
        settlement_rule_name: "D5 Settlement",
      },
      fallback: {
        vault,
        usdc,
        marketSettlement: staleSettlement,
      },
    });
    assert.equal(contracts.marketSettlement, liveSettlement);
    assert.equal(contracts.vault, vault);
    assert.notEqual(contracts.marketSettlement, staleSettlement);
  });

  it("falls back to the env default only when prepare omits the contract id", () => {
    const contracts = resolveTradingRuleContracts({
      prepared: {},
      fallback: {
        vault,
        usdc,
        marketSettlement: liveSettlement,
      },
    });
    assert.equal(contracts.marketSettlement, liveSettlement);
  });

  it("refuses to install the settlement rule on D5Vault", () => {
    assert.throws(
      () =>
        resolveTradingRuleContracts({
          prepared: {
            vault_contract_id: vault,
            market_settlement_contract_id: vault,
          },
          fallback: { vault, usdc, marketSettlement: liveSettlement },
        }),
      /on D5Vault/,
    );
  });
});

describe("D5 Settlement rule install selection", () => {
  const existingOnStaleSettlement = [
    {
      context_type: ["CallContract", vault] as unknown,
      signers: [passkeySigner],
      policies: [],
    },
    {
      context_type: ["CallContract", usdc] as unknown,
      signers: [passkeySigner],
      policies: [],
    },
    {
      context_type: ["CallContract", staleSettlement] as unknown,
      signers: [sessionSigner],
      policies: [],
    },
  ];

  it("requires a passkey install when only the retired MarketSettlement contract has the session rule", () => {
    const contracts = resolveTradingRuleContracts({
      prepared: {
        vault_contract_id: vault,
        market_settlement_contract_id: liveSettlement,
        usdc_contract_id: usdc,
      },
      fallback: {
        vault,
        usdc,
        marketSettlement: staleSettlement,
      },
    });
    const pending = selectContextRulesToInstall({
      existing: existingOnStaleSettlement,
      contracts,
      passkeySigner,
      sessionSigner,
    });
    assert.equal(settlementRuleNeedsPasskey(pending), true);
    assert.deepEqual(
      pending.map((rule) => ({ name: rule.name, target: rule.target, kind: rule.kind })),
      [{ name: "D5 Settlement", target: liveSettlement, kind: "session" }],
    );
    assert.equal(
      pending.some((rule) => rule.target === vault || rule.target === staleSettlement),
      false,
    );
  });

  it("does not treat a D5Vault passkey rule as the D5 Settlement session rule", () => {
    const pending = selectContextRulesToInstall({
      existing: [
        {
          context_type: { tag: "CallContract", values: [vault] },
          signers: [passkeySigner],
          policies: new Map(),
        },
      ],
      contracts: { vault, usdc, marketSettlement: liveSettlement },
      passkeySigner,
      sessionSigner,
    });
    assert.equal(
      pending.some((rule) => rule.name === "D5 Settlement" && rule.target === liveSettlement),
      true,
    );
    assert.equal(settlementRuleNeedsPasskey(pending), true);
  });

  it("skips the passkey only when the live MarketSettlement rule already matches the API check", () => {
    const pending = selectContextRulesToInstall({
      existing: [
        ...existingOnStaleSettlement,
        {
          context_type: ["CallContract", liveSettlement],
          signers: [sessionSigner],
          policies: [],
        },
      ],
      contracts: { vault, usdc, marketSettlement: liveSettlement },
      passkeySigner,
      sessionSigner,
    });
    assert.deepEqual(pending, []);
    assert.equal(settlementRuleNeedsPasskey(pending), false);
  });

  it("still requires install when the live rule has policies the API will reject", () => {
    const pending = selectContextRulesToInstall({
      existing: [
        {
          context_type: ["CallContract", liveSettlement],
          signers: [sessionSigner],
          policies: [{ tag: "spending_limit" }],
        },
      ],
      contracts: { vault, usdc, marketSettlement: liveSettlement },
      passkeySigner,
      sessionSigner,
    });
    assert.equal(
      pending.some((rule) => rule.target === liveSettlement && rule.kind === "session"),
      true,
    );
  });

  it("wires enableSmartAccountSessionKey to the server contract ids and the passkey signer", () => {
    const source = fs.readFileSync(path.join(webRoot, "lib/smart-account.ts"), "utf8");
    assert.match(source, /resolveTradingRuleContracts/);
    assert.match(source, /selectContextRulesToInstall/);
    assert.match(source, /signAndSubmitAdmin/);
    assert.equal(source.includes("target: MARKET_SETTLEMENT_ID"), false);
    assert.equal(source.includes("target: VAULT_ID"), false);
  });
});
