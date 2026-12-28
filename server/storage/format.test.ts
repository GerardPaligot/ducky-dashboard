import "../../testing/setup.ts";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { studio, type Studio } from "../designs.fixture.ts";
import { folder } from "../../testing/folder.ts";
import { type Workflow } from "../../shared/schema/workflows.ts";
import { broken, lead, mainAt } from "../workflows.fixture.ts";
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

test("A repair needs a newer release, with or without a workflow of a task before it", async (t) => {
  const { s, needsCopy } = await project(t, 1);
  s.state.health = mainAt("c", broken());
  await s.launch();
  assert.equal(needsCopy(), false);
  await s.launch(s.repair());
  assert.equal(needsCopy(), true);
  assert.equal(s.version(), 13);
});

test("What the reviews teach needs a newer release, and turning it on does not", async (t) => {
  const { s, needsCopy } = await project(t, 1);
  const { id: projectId } = s.project;
  await s.post("lessons", { type: "weekly", projectId, on: true });
  assert.equal(needsCopy(), false);
  s.services.readMergedTimes = async () =>
    [1, 2, 3].map((number) => ({ number, mergedAt: new Date().toISOString() }));
  const bot = { ...s.bots[0], id: crypto.randomUUID(), name: "Mole" };
  await s.post("bots", {
    ...{ type: "save", bots: [{ ...bot, kind: "assistant", comments: false }] },
  });
  await s.post("lessons", { type: "learn", projectId });
  assert.equal(needsCopy(), true);
  assert.equal(s.version(), 16);
});

test("The news of a default branch or of an account need a newer release", () => {
  const path = join(folder("news"), "ducky.sqlite");
  const activity = openActivity(path);
  const version = () => {
    const db = new DatabaseSync(path);
    const { user_version } = db.prepare("PRAGMA user_version").get()!;
    db.close();
    return Number(user_version);
  };
  const seen = { agents: {}, prs: {}, tasks: [] };
  const news = { item: "Main:example/app", title: "example/app" };
  activity.save(seen, [{ ...news, kind: "pr-failed" }]);
  assert.ok(version() < 13);
  activity.save(seen, [{ ...news, kind: "main-broken" }]);
  assert.equal(version(), 13);
  activity.save(seen, [{ ...news, kind: "quota-waiting" }]);
  assert.equal(version(), 15);
  activity.close();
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
