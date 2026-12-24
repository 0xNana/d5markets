import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MatchingEngine } from "./matching-engine.js";

function createEngine(): MatchingEngine {
  const engine = new MatchingEngine();
  engine.ensureUser({
    userId: "usr_session_test",
    username: "session_test",
    stellarAddress: `G${"S".repeat(55)}`,
  });
  return engine;
}

describe("session credential security", () => {
  it("stores only a token hash and expires bearer sessions", () => {
    const engine = createEngine();
    const now = 1_800_000_000_000;
    const token = engine.issueSessionToken("usr_session_test", now);

    assert.deepEqual(engine.resolveAuthToken(token, now), {
      userId: "usr_session_test",
      permissions: ["read", "trade"],
    });
    assert.equal(engine.resolveAuthToken(token, now + MatchingEngine.sessionTtlMs), null);
    assert.equal(engine.resolveAuthToken(token, now), null);
    assert.equal("sessions" in engine.dumpSnapshot(), false);
  });

  it("supports explicit session revocation", () => {
    const engine = createEngine();
    const token = engine.issueSessionToken("usr_session_test");

    assert.equal(engine.revokeSessionToken(token), true);
    assert.equal(engine.resolveAuthToken(token), null);
    assert.equal(engine.revokeSessionToken(token), false);
  });
});
