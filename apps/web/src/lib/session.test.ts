import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { UserSummary } from "./api";
import {
  SESSION_STORAGE_KEY,
  clearPersistedSession,
  persistAuthState,
  readPersistedSession,
  restoreAndRevalidateSession,
  writePersistedSession,
  type SessionStorageLike,
} from "./session";

function memoryStorage(initial: Record<string, string> = {}): SessionStorageLike {
  const data = { ...initial };
  return {
    getItem(key) {
      return Object.prototype.hasOwnProperty.call(data, key) ? data[key]! : null;
    },
    setItem(key, value) {
      data[key] = value;
    },
    removeItem(key) {
      delete data[key];
    },
  };
}

function sampleUser(overrides: Partial<UserSummary> = {}): UserSummary {
  return {
    user_id: "usr_guest",
    username: "ReloadGuest",
    stellar_address: "GD5DEMOTEST",
    account_kind: "guest",
    avatar_seed: "seed",
    cash: "100.00",
    buying_power: "100.00",
    trade_credit: "0.00",
    elo: 100,
    elo_tier: "Bronze",
    wins: 0,
    losses: 0,
    volume: "0.00",
    realized_pnl: "0.00",
    reward_points: 0,
    ...overrides,
  };
}

describe("browser session persistence", () => {
  it("round-trips a signed-in session through storage", () => {
    const storage = memoryStorage();
    const session = {
      token: "d5s_reload_token",
      user: sampleUser(),
      method: "delegated-session" as const,
    };
    writePersistedSession(session, storage);
    assert.deepEqual(readPersistedSession(storage), session);
  });

  it("keeps a restored session when account refresh fails with a network error", async () => {
    const storage = memoryStorage();
    persistAuthState("d5s_reload_token", sampleUser(), "delegated-session", storage);

    const restored = await restoreAndRevalidateSession({
      storage,
      getAccount: async () => {
        throw new TypeError("Failed to fetch");
      },
    });

    assert.equal(restored?.token, "d5s_reload_token");
    assert.equal(restored?.user.username, "ReloadGuest");
    assert.equal(readPersistedSession(storage)?.token, "d5s_reload_token");
  });

  it("clears the session only when the API reports an invalid token", async () => {
    const storage = memoryStorage();
    persistAuthState("d5s_expired", sampleUser(), "webauthn-passkey", storage);

    const restored = await restoreAndRevalidateSession({
      storage,
      getAccount: async () => {
        throw Object.assign(new Error("Invalid Bearer token or API key"), { status: 401 });
      },
    });

    assert.equal(restored, null);
    assert.equal(readPersistedSession(storage), null);
    assert.equal(storage.getItem(SESSION_STORAGE_KEY), null);
  });

  it("updates the cached user after a successful reload validation", async () => {
    const storage = memoryStorage();
    persistAuthState("d5s_reload_token", sampleUser(), "delegated-session", storage);

    const restored = await restoreAndRevalidateSession({
      storage,
      getAccount: async () => sampleUser({ cash: "88.00", buying_power: "88.00" }),
    });

    assert.equal(restored?.user.cash, "88.00");
    assert.equal(readPersistedSession(storage)?.user.buying_power, "88.00");
  });

  it("clears persisted auth on logout", () => {
    const storage = memoryStorage();
    persistAuthState("d5s_reload_token", sampleUser(), "delegated-session", storage);
    persistAuthState(null, null, null, storage);
    clearPersistedSession(storage);
    assert.equal(readPersistedSession(storage), null);
  });
});
