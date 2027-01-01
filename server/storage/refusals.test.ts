import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { folder } from "../../testing/folder.ts";
import { openStores } from "./index.ts";

const day = 24 * 3_600_000;
const now = Date.parse("2026-01-31T00:00:00Z");
const by = (action: string, more: object = {}) => ({
  ...{ agentId: "a", action, projectId: "p", launch: "l", ...more },
});

test("A refusal is counted, seen and kept after a restart", () => {
  const path = join(folder("refusals"), "db.sqlite");
  const stores = openStores(path);
  const { refusals } = stores;
  refusals.save(by("pair", { taskId: "example/app#1" }), now - day);
  refusals.save(by("pair"), now);
  refusals.save(by("event", { agentId: "b" }), now - 1);
  const [pair, event] = refusals.list("p", now);
  assert.deepEqual(pair, {
    ...by("pair", { taskId: "example/app#1" }),
    ...{ at: new Date(now - day).toISOString(), count: 2, seen: 0 },
    lastAt: new Date(now).toISOString(),
  });
  assert.equal(event.agentId, "b");
  assert.deepEqual(refusals.list("other", now), []);
  refusals.see("a");
  assert.deepEqual(
    refusals.unseen(now).map((r) => r.agentId),
    ["b"],
  );
  refusals.save(by("pair"), now);
  assert.equal(refusals.unseen(now).length, 2);
  stores.close();
  const again = openStores(path);
  assert.deepEqual(
    again.refusals.list("p", now).map((r) => [r.count, r.seen]),
    [
      [3, 2],
      [1, 0],
    ],
  );
  again.close();
});

test("An agent has 20 actions at most, and a row goes after 30 days", () => {
  const { close, refusals } = openStores();
  for (let i = 0; i < 25; i++) refusals.save(by("a" + i), now - 30 * day);
  // One that it has already still counts for itself.
  refusals.save(by("a0"), now - 30 * day);
  const rows = refusals.list("p", now);
  assert.equal(rows.length, 21);
  const countOf = (action: string) =>
    rows.find((r) => r.action === action)!.count;
  assert.deepEqual([countOf("other"), countOf("a0")], [5, 2]);
  // Also before the next one is saved.
  assert.deepEqual(refusals.list("p", now + 1), []);
  assert.deepEqual(refusals.unseen(now + 1), []);
  refusals.save(by("new"), now + 1);
  assert.equal(refusals.list("p", now - day).length, 1);
  for (let i = 0; i < 110; i++)
    refusals.save(by("pair", { agentId: "x" + i }), now + 2);
  assert.equal(refusals.list("p", now + 2).length, 100);
  close();
});
