import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { type Worktree } from "../shared/schema/worktrees.ts";
import { createWorktreeCheck } from "./checks.ts";
import { type Listing } from "./cleanup.ts";
import { createSizes } from "./sizes.ts";

const minutes = 60_000;

const row = (id: string, group: Worktree["group"] = "safe"): Worktree => ({
  ...{ id, group, project: "App", head: "a".repeat(40) },
  ...{ removable: group === "safe", agents: [] },
});

// The test answers each check, and moves the clock.
function start() {
  const asked: {
    resolve(found: Listing): void;
    reject(error: Error): void;
  }[] = [];
  const clock = { now: 0 };
  const checks = createWorktreeCheck(
    () => new Promise((resolve, reject) => asked.push({ resolve, reject })),
    { sizes: createSizes(async () => 5), now: () => clock.now },
  );
  const listing = (ids: string[], silent = false): Listing => ({
    list: { worktrees: ids.map((id) => row(id)), errors: [] },
    silent,
  });
  return {
    ...{ asked, clock, checks },
    async answer(ids: string[], silent?: boolean) {
      asked.at(-1)!.resolve(listing(ids, silent));
      await setImmediate();
    },
    async fail() {
      asked.at(-1)!.reject(Error("secret"));
      await setImmediate();
    },
    ids: () => checks.known().list?.worktrees.map((w) => w.id),
  };
}

test("A page that only asks starts a check 30 minutes after the last one began", async () => {
  const { asked, clock, checks, answer, fail, ids } = start();
  assert.deepEqual(checks.known(), {
    list: undefined,
    checking: true,
    sizes: { sizes: {}, measuring: false },
  });
  assert.equal(asked.length, 1);
  clock.now = 10 * minutes;
  await answer(["/a"]);
  assert.deepEqual(ids(), ["/a"]);
  clock.now = 30 * minutes - 1;
  assert.equal(checks.known().checking, false);
  assert.equal(asked.length, 1);
  clock.now = 30 * minutes;
  assert.equal(checks.known().checking, true);
  // One that failed counts too, and leaves the list.
  await fail();
  assert.deepEqual(ids(), ["/a"]);
  assert.equal(asked.length, 2);
  // Also one that a page waited for.
  clock.now = 50 * minutes;
  const waited = checks.read();
  await answer(["/b"]);
  await waited;
  clock.now = 79 * minutes;
  assert.deepEqual(ids(), ["/b"]);
  assert.equal(asked.length, 3);
});

test("Everything that asks shares the check that runs, and one more after a change", async () => {
  const { asked, checks, answer } = start();
  const early = Promise.all([checks.read(), checks.read()]);
  checks.known();
  assert.equal(asked.length, 1);

  checks.changed();
  checks.changed();
  const late = Promise.all([checks.read(), checks.read()]);
  // Never two at the same time.
  assert.equal(asked.length, 1);
  await answer(["/old"]);
  for (const list of await early) assert.equal(list.worktrees[0].id, "/old");
  assert.equal(asked.length, 2);
  assert.equal(checks.known().checking, true);
  await answer(["/new"]);
  for (const list of await late) assert.equal(list.worktrees[0].id, "/new");
  assert.equal(asked.length, 2);
  assert.equal(checks.known().checking, false);

  // Without a check that runs, a change starts one at once, also after a failure.
  checks.changed();
  assert.equal(asked.length, 3);
  checks.changed();
  asked.at(-1)!.reject(Error("secret"));
  await setImmediate();
  assert.equal(asked.length, 4);
});

test("An outage never replaces the last good list, and is not one itself", async () => {
  const { checks, answer, fail, ids } = start();
  const poor = checks.read();
  await answer(["/poor"], true);
  // The page that waited still sees what was found.
  assert.equal((await poor).worktrees[0].id, "/poor");
  assert.equal(ids(), undefined);
  checks.changed();
  await fail();
  assert.equal(ids(), undefined);

  checks.changed();
  await answer(["/a", "/b"]);
  checks.changed();
  await answer(["/a"], true);
  assert.deepEqual(ids(), ["/a", "/b"]);
  assert.deepEqual(checks.sizes().sizes, { "/a": 5, "/b": 5 });
});

test("A worktree that was removed leaves the list at once", async () => {
  const { checks, answer, ids } = start();
  checks.changed();
  await answer(["/a", "/b", "/c"]);
  checks.forget("/a");
  assert.deepEqual(ids(), ["/b", "/c"]);
  assert.deepEqual(checks.sizes().sizes, { "/b": 5, "/c": 5 });

  // The check that runs has already read this one.
  const running = checks.read();
  checks.forget("/b");
  await answer(["/b", "/c"]);
  assert.deepEqual(
    (await running).worktrees.map((w) => w.id),
    ["/c"],
  );
  assert.deepEqual(ids(), ["/c"]);

  // Someone made it again since.
  checks.changed();
  await answer(["/b", "/c"]);
  assert.deepEqual(ids(), ["/b", "/c"]);
});
