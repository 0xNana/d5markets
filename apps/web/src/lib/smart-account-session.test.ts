import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  SMART_ACCOUNT_DISCONNECTED_ERROR,
  ensureSmartAccountConnected,
  isPasskeySmartAccountSession,
  restoreSmartAccountConnection,
  runConnectedSmartAccountOperation,
  type SmartAccountConnectionState,
  type SmartAccountReconnectDeps,
} from "./smart-account-session";

function memoryDeps(initial: {
  connected?: boolean;
  contractId?: string;
  silentContractId?: string | null;
  savedCredentialId?: string;
  savedContractId?: string;
}): SmartAccountReconnectDeps & { state: SmartAccountConnectionState; prompts: number } {
  const state: SmartAccountConnectionState = {
    isConnected: Boolean(initial.connected),
    contractId: initial.contractId,
  };
  const deps = {
    state,
    prompts: 0,
    getConnection: () => ({ ...state }),
    silentRestore: async () => {
      if (!initial.silentContractId) return null;
      state.isConnected = true;
      state.contractId = initial.silentContractId;
      return { ...state };
    },
    connectSavedWallet: async (
      identity: { credentialId: string; contractId?: string },
      prompt: boolean,
    ) => {
      if (prompt) deps.prompts += 1;
      state.isConnected = true;
      state.contractId = identity.contractId ?? initial.savedContractId;
      return { ...state };
    },
    readSavedIdentity: () =>
      initial.savedCredentialId
        ? {
            credentialId: initial.savedCredentialId,
            contractId: initial.savedContractId,
          }
        : null,
  };
  return deps;
}

describe("smart-account reconnect after session restore", () => {
  it("treats a restored passkey bearer session as a smart-account session", () => {
    assert.equal(
      isPasskeySmartAccountSession({
        method: "webauthn-passkey",
        user: {
          account_kind: "smart-account",
          stellar_address: "CAVK3Q3IZOIONZCL3VHXP75XBKNW6O6NIKEUP3ICIKFBHKOPZCO3HVGW",
        },
      }),
      true,
    );
  });

  it("silently reconnects the kit after a simulated page refresh", async () => {
    const deps = memoryDeps({
      connected: false,
      silentContractId: "CAVK3Q3IZOIONZCL3VHXP75XBKNW6O6NIKEUP3ICIKFBHKOPZCO3HVGW",
      savedCredentialId: "cred-1",
      savedContractId: "CAVK3Q3IZOIONZCL3VHXP75XBKNW6O6NIKEUP3ICIKFBHKOPZCO3HVGW",
    });

    const restored = await restoreSmartAccountConnection(deps, { prompt: false });
    assert.equal(restored, "CAVK3Q3IZOIONZCL3VHXP75XBKNW6O6NIKEUP3ICIKFBHKOPZCO3HVGW");
    assert.equal(deps.state.isConnected, true);
    assert.equal(deps.prompts, 0);
  });

  it("does not fail smart-account operations with Smart account is not connected after reload", async () => {
    const deps = memoryDeps({
      connected: false,
      silentContractId: null,
      savedCredentialId: "cred-1",
      savedContractId: "CAVK3Q3IZOIONZCL3VHXP75XBKNW6O6NIKEUP3ICIKFBHKOPZCO3HVGW",
    });

    const contractId = await runConnectedSmartAccountOperation({
      deps,
      operation: async (connectedId) => {
        if (!connectedId) {
          throw new Error(SMART_ACCOUNT_DISCONNECTED_ERROR);
        }
        return connectedId;
      },
    });

    assert.equal(contractId, "CAVK3Q3IZOIONZCL3VHXP75XBKNW6O6NIKEUP3ICIKFBHKOPZCO3HVGW");
    assert.equal(deps.prompts, 1);
    await assert.doesNotReject(() => ensureSmartAccountConnected(deps));
  });
});
