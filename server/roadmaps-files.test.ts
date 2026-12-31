import "../testing/setup.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { earlyWorld } from "./early.fixture.ts";
import { changedBy } from "./roadmaps-files.ts";
import { step, task } from "./roadmaps.fixture.ts";
import { accepted, several } from "./roadmaps-several.fixture.ts";

test("Only work that changed the same files counts, with a folder above them", () => {
  const work = [
    { taskId: "a", title: "First", files: ["src/a/b.ts"] },
    { taskId: "b", title: "Second", files: ["src/ab.ts", "docs/guide.md"] },
  ];
  assert.deepEqual(changedBy(["src/a"], work), [
    { taskId: "a", title: "First" },
  ]);
  assert.deepEqual(changedBy(["src/a/b.ts/", "docs"], work)?.length, 2);
  assert.equal(changedBy(["src/c.ts"], work), undefined);
  assert.equal(changedBy(undefined, work), undefined);
});

test("The owner reads which running work changed the same files, and can approve with it", async (t) => {
  const l = await earlyWorld(t);
  const p = several(l);
  await p.run("Speed", [step(1)]);
  const one = await l.task(1);
  await one.write({ "src/a.ts": "one" });
  // Not in a commit yet.
  l.put(l.treeOf(one.id), { "docs/new.md": "two" });
  await p.propose("Search", [
    step(2, { files: ["src"] }),
    step(3, { files: ["docs/new.md"] }),
    step(4, { files: ["other"] }),
  ]);
  const { filesUnread, id, steps, version } = await p.proposal("Search");
  const found = [{ taskId: task(1), title: "Issue 1" }];
  assert.deepEqual(
    steps.map((s) => s.changedBy),
    [found, found, undefined],
  );
  assert.equal(filesUnread, undefined);
  // The next look reads them again, and the version that the owner approves stays.
  await one.write({ "other/b.ts": "three" });
  l.w.pass(6);
  await l.look();
  const next = await p.proposal("Search");
  assert.deepEqual(next.steps[2].changedBy, found);
  assert.equal(next.version, version);
  accepted(await l.send({ type: "approve", id, version }));
  const plan = await p.plan("Search");
  assert.ok(plan.steps.every((s) => !s.changedBy));
});

test("Work that Git cannot read is said, and never counts as no files", async (t) => {
  const l = await earlyWorld(t);
  const p = several(l);
  await p.run("Speed", [step(1)]);
  const { launchId } = await p.step("Speed", 1);
  const { git } = l.w.services;
  const { changedSince } = git;
  let asked = 0;
  l.w.services.git = {
    ...git,
    changedSince: async (cwd, start) => {
      if (cwd !== join(l.w.trees, launchId)) return changedSince(cwd, start);
      asked++;
      throw Error("private");
    },
  };
  // Nothing is read for a plan without a guess.
  await p.propose("Themes", [step(3)]);
  assert.equal(asked, 0);
  assert.equal((await p.proposal("Themes")).filesUnread, undefined);
  await p.propose("Search", [step(2, { files: ["src"] })]);
  assert.ok(asked);
  assert.equal((await p.proposal("Search")).filesUnread, true);
  accepted(await p.approve("Search"));
});
