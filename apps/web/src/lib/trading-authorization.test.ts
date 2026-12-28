import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { ApiRequestError } from "./api";
import {
  INSTANT_TRADING_TRADE_PROMPT,
  SETTLEMENT_RULE_JARGON,
  isSettlementAuthorizationError,
  isTradingAuthorizationReady,
  provisionPasskeyTradingAuthorization,
  runTradeWithTradingAuthorization,
  vaultPanelAuthorizationBanner,
  type VaultAuthorizationSnapshot,
} from "./trading-authorization";

const readyVault: VaultAuthorizationSnapshot = {
  session_key_ready: true,
  session_key_recovery_required: false,
  vault_withdraw_rules_ready: true,
  vault_deposit_rules_ready: true,
  onchain_rules_ready: true,
};

const missingSettlement: VaultAuthorizationSnapshot = {
  ...readyVault,
  onchain_rules_ready: false,
};

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

describe("passkey trading authorization provisioning", () => {
  it("provisions the settlement rule automatically during new passkey signup", async () => {
    let enableCalls = 0;
    const result = await provisionPasskeyTradingAuthorization({
      mode: "signup",
      getVault: async () => missingSettlement,
      enableSession: async () => {
        enableCalls += 1;
      },
    });
    assert.equal(result, "provisioned");
    assert.equal(enableCalls, 1);
  });

  it("auto-provisions on existing passkey login when the settlement rule is missing", async () => {
    let enableCalls = 0;
    const result = await provisionPasskeyTradingAuthorization({
      mode: "login",
      getVault: async () => missingSettlement,
      enableSession: async () => {
        enableCalls += 1;
      },
    });
    assert.equal(result, "provisioned");
    assert.equal(enableCalls, 1);
  });

  it("skips cleanly on login when the settlement rule is already present", async () => {
    let enableCalls = 0;
    const result = await provisionPasskeyTradingAuthorization({
      mode: "login",
      getVault: async () => readyVault,
      enableSession: async () => {
        enableCalls += 1;
      },
    });
    assert.equal(result, "skipped");
    assert.equal(enableCalls, 0);
    assert.equal(isTradingAuthorizationReady(readyVault), true);
  });
});

describe("trading terminal authorization UX", () => {
  it("does not render a MarketSettlement session rule banner", () => {
    assert.equal(vaultPanelAuthorizationBanner(missingSettlement), null);
    assert.equal(vaultPanelAuthorizationBanner(readyVault), null);

    const files = [
      "components/Modals.tsx",
      "components/MarketTerminal.tsx",
      "components/OrderTicket.tsx",
      "components/CurveMarketPanel.tsx",
    ];
    for (const relative of files) {
      const source = fs.readFileSync(path.join(webRoot, relative), "utf8");
      assert.equal(
        source.includes(SETTLEMENT_RULE_JARGON),
        false,
        `${relative} still contains settlement-rule jargon`,
      );
      assert.equal(
        source.includes("D5 settlement authorization needs setup"),
        false,
        `${relative} still contains the settlement authorization banner`,
      );
    }
  });

  it("enables instant trading before the first trade when vault readiness is known", async () => {
    let trades = 0;
    let ensured = 0;
    await runTradeWithTradingAuthorization({
      trade: async () => {
        trades += 1;
        return "filled";
      },
      isReady: () => false,
      ensureReady: async () => {
        ensured += 1;
      },
    });
    assert.equal(trades, 1);
    assert.equal(ensured, 1);
  });

  it("retries a trade after one plain-English passkey confirmation", async () => {
    let trades = 0;
    let prompts: string[] = [];
    const result = await runTradeWithTradingAuthorization({
      trade: async () => {
        trades += 1;
        if (trades === 1) {
          throw new ApiRequestError(
            409,
            "Confirm passkey once to enable instant trading, then retry.",
            "SETTLEMENT_AUTHORIZATION_NOT_READY",
          );
        }
        return "filled";
      },
      onPrompt: (message) => {
        prompts.push(message);
      },
      ensureReady: async () => undefined,
    });
    assert.equal(result, "filled");
    assert.equal(trades, 2);
    assert.deepEqual(prompts, [INSTANT_TRADING_TRADE_PROMPT]);
    assert.equal(
      isSettlementAuthorizationError(
        new ApiRequestError(409, "nope", "SETTLEMENT_SESSION_NOT_READY"),
      ),
      true,
    );
  });

  it("does not place a trade or swallow the error when the settlement rule install fails", async () => {
    let trades = 0;
    const installError = new ApiRequestError(
      409,
      "The D5 settlement session rule is not installed yet.",
      "SESSION_KEY_RULES_INCOMPLETE",
    );
    await assert.rejects(
      () =>
        runTradeWithTradingAuthorization({
          trade: async () => {
            trades += 1;
            return "filled";
          },
          isReady: () => false,
          ensureReady: async () => {
            throw installError;
          },
        }),
      (err: unknown) => err === installError,
    );
    assert.equal(trades, 0);
  });

  it("surfaces a failed retry install instead of submitting the trade again", async () => {
    let trades = 0;
    const retryError = new Error(
      "Instant trading was not enabled for MarketSettlement CDTH3LISCHWXL2IXWTP5XTZNRNREVVE4DMICTDRLFUOPL433WHTRBYE6. The D5 settlement session rule is not installed yet.",
    );
    await assert.rejects(
      () =>
        runTradeWithTradingAuthorization({
          trade: async () => {
            trades += 1;
            throw new ApiRequestError(
              409,
              "Confirm passkey once to enable instant trading, then retry.",
              "SETTLEMENT_AUTHORIZATION_NOT_READY",
            );
          },
          ensureReady: async () => {
            throw retryError;
          },
        }),
      (err: unknown) => err === retryError,
    );
    assert.equal(trades, 1);
  });
});
