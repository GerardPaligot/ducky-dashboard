import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { type Worktree } from "../shared/schema/worktrees.ts";
import { createWorktreeCheck } from "./checks.ts";
import { type Listing } from "./cleanup-list.ts";
import { createSizes } from "./sizes.ts";

const minutes = 60_000;

const row = (id: string, group: Worktree["group"] = "safe"): Worktree => ({
  ...{ id, title: id, group, project: "App", head: "a".repeat(40) },
  // "/a/topic" belongs to "/a".
  ...{ sourceIds: [id.slice(0, 2)], main: false },
  ...{ kept: false, removable: group === "safe", agents: [] },
});

const listing = (ids: string[], silent: string[] = []): Listing => ({
  list: { worktrees: ids.map((id) => row(id)), errors: [] },
  silent,
});

// The test answers each check, and moves the clock.
function start() {
  const asked: {
    sourceId?: string;
    resolve(found: Listing): void;
    reject(error: Error): void;
  }[] = [];
  const clock = { now: 0 };
  const checks = createWorktreeCheck(
    (sourceId) =>
      new Promise((resolve, reject) =>
        asked.push({ sourceId, resolve, reject }),
      ),
    { sizes: createSizes(async () => 5), now: () => clock.now },
  );
  return {
    ...{ asked, clock, checks },
    async answer(ids: string[], silent?: string[]) {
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
  assert.equal(checks.known().problem, undefined);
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

test("Without a list, the answer says that the check failed, until one succeeds", async () => {
  const { checks, answer, fail, ids } = start();
  const problem = () => checks.known().problem;
  assert.equal(problem(), undefined);
  await fail();
  assert.match(problem()!, /could not check the worktrees/);
  checks.changed();
  await answer(["/a", "/b"]);
  assert.equal(problem(), undefined);
  // The project that answers has none any more.
  checks.changed();
  await answer([], ["/a"]);
  assert.deepEqual(ids(), ["/a"]);

  // Its tool did not answer, which is not an empty list either.
  const silent = start();
  silent.checks.known();
  await silent.answer([], ["/a"]);
  assert.match(silent.checks.known().problem!, /could not check/);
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
  await answer(["/poor"], ["/p"]);
  // The page that waited still sees what was found.
  assert.equal((await poor).worktrees[0].id, "/poor");
  assert.equal(ids(), undefined);
  checks.changed();
  await fail();
  assert.equal(ids(), undefined);

  checks.changed();
  await answer(["/a", "/b"]);
  checks.changed();
  await answer(["/a"], ["/a", "/b"]);
  assert.deepEqual(ids(), ["/a", "/b"]);
  assert.deepEqual(checks.sizes().sizes, { "/a": 5, "/b": 5 });

  // Only the project that is silent keeps its earlier ones.
  checks.changed();
  await answer(["/a/poor", "/b/new"], ["/a"]);
  assert.deepEqual(ids(), ["/b/new", "/a"]);
  assert.deepEqual(checks.known().list!.errors, []);
  assert.deepEqual(checks.sizes().sizes, { "/a": 5, "/b/new": 5 });
});

test("A project that is silent in the first good list is named once, until it answers", async () => {
  const { checks, answer, ids } = start();
  const missing = () =>
    checks.known().list!.errors.map(({ sourceIds }) => sourceIds);
  checks.known();
  await answer(["/a", "/b/one", "/b/two"], ["/b"]);
  assert.deepEqual(ids(), ["/a"]);
  assert.deepEqual(missing(), [["/b"]]);
  assert.match(
    checks.known().list!.errors[0].reason,
    /could not check all its worktrees/,
  );
  checks.changed();
  await answer(["/a", "/b/one"]);
  assert.deepEqual(missing(), []);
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

test("The check of one project does not wait for the others, and is not shared after a change", async () => {
  const { asked, checks, answer, ids } = start();
  checks.changed();
  await answer(["/a/one", "/a/two", "/b/one"]);

  const all = checks.read();
  const early = [checks.readProject("/a"), checks.readProject("/a")];
  const other = checks.readProject("/b");
  assert.deepEqual(
    asked.slice(1).map((a) => a.sourceId),
    [undefined, "/a", "/b"],
  );
  await answer(["/b/one"]);
  assert.equal((await other).worktrees.length, 1);

  // It has already read this one.
  checks.forget("/a/one");
  checks.changed();
  const late = checks.readProject("/a");
  assert.equal(asked.length, 5);
  await answer(["/a/two", "/a/new"]);
  assert.equal((await late).worktrees.length, 2);
  asked[2].resolve(listing(["/a/one", "/a/two"]));
  for (const list of await Promise.all(early))
    assert.deepEqual(
      list.worktrees.map((w) => w.id),
      ["/a/two"],
    );
  await setImmediate();
  // The later one said what to measure, and the others keep their sizes.
  assert.deepEqual(checks.sizes().sizes, {
    ...{ "/a/two": 5, "/a/new": 5, "/b/one": 5 },
  });
  // Removing one keeps the size of another that only its project listed.
  checks.forget("/a/two");
  assert.deepEqual(checks.sizes().sizes, { "/a/new": 5, "/b/one": 5 });
  assert.deepEqual(ids(), ["/b/one"]);

  // An outage does not forget a size.
  const poor = checks.readProject("/a");
  await answer([], ["/a"]);
  assert.deepEqual((await poor).worktrees, []);
  assert.equal(checks.sizeOf("/a/new"), 5);

  asked[1].resolve(listing(["/a/one", "/a/two", "/b/one"]));
  assert.deepEqual(
    (await all).worktrees.map((w) => w.id),
    ["/b/one"],
  );
});

test("A choice to keep shows in the last list at once", async () => {
  const { checks, answer } = start();
  checks.changed();
  await answer(["/a", "/b"]);
  const kept = () =>
    checks.known().list?.worktrees.flatMap((w) => (w.kept ? [w.id] : []));
  checks.mark("/a", true);
  assert.deepEqual(kept(), ["/a"]);
  checks.mark("/a", false);
  assert.deepEqual(kept(), []);
});
