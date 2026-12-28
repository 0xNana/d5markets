import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveWebAuthnRpId } from "./webauthn-rp";

describe("resolveWebAuthnRpId", () => {
  it("uses the registrable d5markets.xyz domain for apex and subdomains", () => {
    assert.equal(resolveWebAuthnRpId("d5markets.xyz"), "d5markets.xyz");
    assert.equal(resolveWebAuthnRpId("app.d5markets.xyz"), "d5markets.xyz");
    assert.equal(resolveWebAuthnRpId("docs.d5markets.xyz"), "d5markets.xyz");
    assert.equal(resolveWebAuthnRpId("www.d5markets.xyz"), "d5markets.xyz");
  });

  it("keeps localhost and Vercel preview hosts bound to the current hostname", () => {
    assert.equal(resolveWebAuthnRpId("localhost"), "localhost");
    assert.equal(resolveWebAuthnRpId("127.0.0.1"), "127.0.0.1");
    assert.equal(resolveWebAuthnRpId("d5markets.vercel.app"), "d5markets.vercel.app");
    assert.equal(
      resolveWebAuthnRpId("d5markets-git-feature.vercel.app"),
      "d5markets-git-feature.vercel.app",
    );
  });
});
