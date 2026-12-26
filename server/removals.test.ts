import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { createRemover } from "./removals.ts";
import { openRemovals } from "./storage/removals.ts";

test("When Ducky cannot write the result, it stops and does not block the next removal", async () => {
  const store = openRemovals(":memory:");
  const removed: string[] = [];
  const remover = createRemover(
    {
      ...store,
      save(run) {
        if (removed.length === 1) throw Error("secret");
        store.save(run);
      },
    },
    { changed: () => {}, forget: () => {}, sizeOf: () => undefined },
    async ({ id }) => {
      removed.push(id);
      return { state: "removed" };
    },
    { changed: () => {} },
  );
  const worktrees = ["/a", "/b"].map((id) => ({
    ...{ id, head: "a".repeat(40), missing: false },
  }));
  assert.ok(remover.start({ worktrees, projectId: "one" }));
  await setImmediate();
  assert.deepEqual(removed, ["/a"]);
  assert.deepEqual(
    remover.last()?.results.map((r) => r.state),
    ["unconfirmed", "kept"],
  );
  // The page of its project still shows the result.
  assert.equal(remover.last()?.projectId, "one");
  // One that cannot even begin blocks nothing either.
  assert.throws(() => remover.start({ worktrees, projectId: "one" }));
  removed.push("/other");
  assert.ok(remover.start({ worktrees, projectId: "one" }));
});
