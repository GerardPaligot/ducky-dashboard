import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { folder } from "../../testing/folder.ts";
import { openStandIns } from "./stand-ins.ts";

test("What the owner allowed stays after a restart, for its own computer and account", () => {
  const path = join(folder("stand-ins"), "test.sqlite");
  const key = {
    ...{ computer: "computer-1a2b3c4d", orchestrator: "orca" as const },
    ...{ provider: "claude", account: "one" },
  };
  const elsewhere = { ...key, computer: "computer-00000000" };
  const first = openStandIns(path);
  first.set({ ...key, owner: "me", other: "two", otherOwner: undefined });
  first.set({ ...key, owner: "me", other: "three", otherOwner: "you" });
  first.set({ ...elsewhere, owner: undefined, other: "x", otherOwner: "you" });
  first.close();
  const later = openStandIns(path);
  const saved = { ...key, owner: "me", other: "three", otherOwner: "you" };
  assert.deepEqual(later.get(key), saved);
  assert.deepEqual(later.list(key.computer), [saved]);
  assert.equal(later.list().length, 2);
  assert.equal(later.get({ ...key, account: "other" }), undefined);
  later.remove(key);
  assert.equal(later.get(key), undefined);
  assert.equal(later.list().length, 1);
  later.close();
});
