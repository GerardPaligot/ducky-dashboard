import "../../testing/setup.ts";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { studio, type Studio } from "../designs.fixture.ts";
import { folder } from "../../testing/folder.ts";
import { type Workflow } from "../../shared/schema/workflows.ts";
import { lead } from "../workflows.fixture.ts";
import { openActivity } from "./activity.ts";
import { backUp, outgrown, releaseCopy } from "./backups.ts";

// A project with this many reviewers. `needsCopy` says if the release from before the
// step cannot read what the step stored.
async function project(
  t: TestContext,
  reviewers: number,
  settings: Partial<Workflow> = {},
) {
  const s = await studio(t, { settings: { openPR: true, ...settings } });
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

for (const [name, store] of Object.entries(steps))
  test(`${name} with a final check needs a newer release`, async (t) => {
    const { s, needsCopy } = await project(t, 1, { final: lead });
    await store(s);
    assert.equal(needsCopy(), true);
    assert.equal(s.version(), 11);
  });

test("An activity from before the merges of Ducky still shows", () => {
  const path = join(folder("older"), "ducky.sqlite");
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE activity (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL,
    kind TEXT NOT NULL, item TEXT NOT NULL, title TEXT NOT NULL, url TEXT
  ) STRICT;
  INSERT INTO activity VALUES (1,'2026-01-01T00:00:00.000Z','pr-merged','a#1','Old',NULL)`);
  db.close();
  for (const _ of [1, 2]) {
    const activity = openActivity(path);
    assert.deepEqual(
      activity.list().map((a) => [a.title, a.detail]),
      [["Old", undefined]],
    );
    activity.close();
  }
});
