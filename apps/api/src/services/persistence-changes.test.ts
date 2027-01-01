import assert from "node:assert/strict";
import { test } from "node:test";
import { WriteTracker } from "./persistence-changes.js";

test("writes a row only when it differs from the last commit", () => {
  const tracker = new WriteTracker();
  const first = tracker.begin();
  assert.equal(first.changed("user:a", { cash: 1n }), true);
  first.commit();

  const same = tracker.begin();
  assert.equal(same.changed("user:a", { cash: 1n }), false);
  same.commit();

  const edited = tracker.begin();
  assert.equal(edited.changed("user:a", { cash: 2n }), true);
});

test("an uncommitted or reset write is retried", () => {
  const tracker = new WriteTracker();
  tracker.begin().changed("user:a", { cash: 1n });
  const retry = tracker.begin();
  assert.equal(retry.changed("user:a", { cash: 1n }), true);
  retry.commit();
  tracker.reset();
  assert.equal(tracker.begin().changed("user:a", { cash: 1n }), true);
});
