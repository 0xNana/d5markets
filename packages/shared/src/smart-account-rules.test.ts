import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  SMART_ACCOUNT_CONTEXT_RULE_NAME_MAX_BYTES,
  SMART_ACCOUNT_CONTEXT_RULE_NAMES,
  listSmartAccountContextRuleNames,
  smartAccountContextRuleNameByteLength,
} from "./smart-account-rules.js";

describe("smart account context rule names", () => {
  it("keeps every configured context rule name within 20 UTF-8 bytes", () => {
    const names = listSmartAccountContextRuleNames();
    assert.ok(names.length > 0);
    for (const name of names) {
      const bytes =
        typeof Buffer !== "undefined"
          ? Buffer.byteLength(name, "utf8")
          : smartAccountContextRuleNameByteLength(name);
      assert.ok(
        bytes <= SMART_ACCOUNT_CONTEXT_RULE_NAME_MAX_BYTES,
        `${JSON.stringify(name)} is ${bytes} UTF-8 bytes`,
      );
      assert.equal(bytes, Buffer.byteLength(name, "utf8"));
    }
  });

  it("uses the shortened settlement session rule name", () => {
    assert.equal(SMART_ACCOUNT_CONTEXT_RULE_NAMES.settlementSession, "D5 Settlement");
    assert.equal(Buffer.byteLength("D5 settlement session", "utf8"), 21);
    assert.equal(
      Buffer.byteLength(SMART_ACCOUNT_CONTEXT_RULE_NAMES.settlementSession, "utf8"),
      13,
    );
  });
});
