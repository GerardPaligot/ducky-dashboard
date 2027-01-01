import "../testing/setup.ts";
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
    {
      ...{ changed: () => {}, forget: () => {}, sizeOf: () => undefined },
      sourcesOf: () => [],
    },
    async ({ id }) => {
      removed.push(id);
      return { state: "removed" };
    },
    { changed: () => {} },
  );
  const worktrees = ["/a", "/b"].map((id) => ({
    ...{ id, title: id, project: "App", head: "a".repeat(40) },
    group: "safe" as const,
  }));
  const place = { projectId: "one" };
  assert.ok(remover.start({ worktrees, place }));
  await setImmediate();
  assert.deepEqual(removed, ["/a"]);
  assert.deepEqual(
    remover.last()?.results.map((r) => r.state),
    ["unconfirmed", "stayed"],
  );
  // The page of its project still shows the result.
  assert.deepEqual(remover.last()?.place, place);
  // One that cannot even begin blocks nothing either.
  assert.throws(() => remover.start({ worktrees, place }));
  removed.push("/other");
  assert.ok(remover.start({ worktrees, place }));
});
