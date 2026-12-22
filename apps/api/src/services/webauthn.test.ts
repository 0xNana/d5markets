import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { WebAuthnCredential } from "@simplewebauthn/server";
import { WebAuthnService, type StoredWalletBirthProvenance } from "./webauthn.js";

const credentialId = "credential-id-1";
const provenance: StoredWalletBirthProvenance = {
  contractId: `C${"A".repeat(55)}`,
  birthWasmHash: "a".repeat(64),
  creationTransactionHash: "b".repeat(64),
  creationLedger: 123,
  birthConstructorArgsHash: "c".repeat(64),
};

function createService(): WebAuthnService {
  const service = new WebAuthnService();
  const credential: WebAuthnCredential = {
    id: credentialId,
    publicKey: new Uint8Array(65),
    counter: 0,
  };
  service.saveCredential("user-1", credential);
  return service;
}

describe("WebAuthn wallet provenance", () => {
  it("persists provenance across credential hydration", () => {
    const service = createService();
    service.saveWalletProvenance("user-1", credentialId, provenance);

    const restored = new WebAuthnService();
    restored.loadCredentials(service.dumpCredentials());

    assert.deepEqual(restored.getWalletProvenance("user-1", credentialId), provenance);
  });

  it("only returns or saves provenance for the credential owner", () => {
    const service = createService();

    assert.equal(service.getWalletProvenance("user-2", credentialId), null);
    assert.throws(
      () => service.saveWalletProvenance("user-2", credentialId, provenance),
      /unowned passkey credential/,
    );
  });
});
