import "../../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { studio, type Studio } from "../designs.fixture.ts";
import { backUp, outgrown, releaseCopy } from "./backups.ts";

// A project with this many reviewers. `needsCopy` says if the release from before the
// step cannot read what the step stored.
async function project(t: TestContext, reviewers: number) {
  const s = await studio(t, { settings: { openPR: true } });
  await s.hire(reviewers);
  // Only what the step stores counts.
  s.sql("PRAGMA user_version = 8");
  backUp(s.dbPath, releaseCopy("older"));
  return { s, needsCopy: () => outgrown(s.dbPath, "older") };
}

const steps: Record<string, (s: Studio) => Promise<unknown>> = {
  "The workflow of a project": (s) =>
    s.post("workflows", { type: "save", workflow: s.workflow }),
  "The workflow of a task": (s) => s.launch(),
  "A planned agent": (s) => s.plan("before", s.approved()),
  "A design": (s) => s.start(),
};

for (const [name, store] of Object.entries(steps))
  test(`${name} with more than three reviewers needs a newer release`, async (t) => {
    const few = await project(t, 3);
    await store(few.s);
    assert.equal(few.needsCopy(), false);
    t.mock.timers.reset();
    const many = await project(t, 4);
    await store(many.s);
    assert.equal(many.needsCopy(), true);
    assert.equal(many.s.version(), 9);
  });
