import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { type LocalFinding } from "../../shared/schema/local.ts";
import { type ApprovedLaunch } from "../../shared/schema/launch.ts";
import { type Step } from "../../shared/schema/roadmaps.ts";
import { folder } from "../../testing/folder.ts";
import { waiting } from "../early.fixture.ts";
import { after, leadWorld, step } from "../roadmaps.fixture.ts";
import { backUp, restore } from "./backups.ts";
import {
  early,
  formatOf,
  knowsLaunch,
  raiseForLaunch,
  raiseForSteps,
  raiseForWaits,
} from "./format.ts";
import { openLocal } from "./local.ts";
import { openWorkflows } from "./workflows.ts";

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const at = "2026-01-02T00:00:00.000Z";
const id = (letter: string) => letter.repeat(40);

const formatAfter = (act: (db: DatabaseSync) => void) => {
  const db = new DatabaseSync(":memory:");
  try {
    act(db);
    return formatOf(db);
  } finally {
    db.close();
  }
};

test("Only the wait for code that is not merged yet needs a newer release", () => {
  const waits = (until: "finished" | "code" | "merged") =>
    [
      { key: "a", after: [], state: { kind: "waiting" } },
      { key: "b", after: [{ step: "a", until }], state: { kind: "waiting" } },
    ] as unknown as Step[];
  const raised = (until: Parameters<typeof waits>[0]) =>
    formatAfter((db) => raiseForWaits(db, waits(until)));
  assert.deepEqual(
    [raised("finished"), raised("merged"), raised("code")],
    [0, 0, early],
  );
});

test("A launch and a run that get the merged code later need a newer release", () => {
  const update = { author: { profile: "conflict-fixer", prompt: "" } };
  const launch = {
    ...{ profile: "auto", prompt: "" },
    workflow: { update },
  } as unknown as ApprovedLaunch;
  assert.equal(
    formatAfter((db) => raiseForLaunch(db, launch)),
    early,
  );
  assert.equal(
    formatAfter((db) => raiseForSteps(db, { update })),
    early,
  );
  assert.deepEqual(
    [knowsLaunch(early - 1, launch), knowsLaunch(early, launch)],
    [false, true],
  );
});

test("An older copy leaves out a plan with that wait, and keeps the others", async (t) => {
  const l = await leadWorld(t);
  l.w.sql(`PRAGMA user_version = ${early - 1}`);
  backUp(l.w.dbPath, "copy.sqlite");
  await l.run([step(1), step(2, { after: after("step-1") })]);
  const kept = async (wait: "code" | "merged") => {
    l.w.sql(
      "UPDATE roadmaps SET record=json_set(record, '$.steps[1].after[0].until', ?)",
      wait,
    );
    await l.w.restart(() => restore(l.w.dbPath, "copy.sqlite"));
    return (await l.w.read()).roadmaps!.length;
  };
  assert.equal(await kept("merged"), 1);
  assert.equal(await kept("code"), 0);
});

test("Without the replaced database, nothing tells if the merged code was asked for", async (t) => {
  const { l, two } = await waiting(t);
  backUp(l.w.dbPath, "copy.sqlite");
  await l.w.restart(() => {
    rmSync(l.w.dbPath);
    restore(l.w.dbPath, "copy.sqlite");
  });
  await l.w.observe();
  const { state, unsure } = await two.shown();
  assert.equal(state.kind, "stopped");
  assert.ok(unsure!.includes("update"));
});

test("What was said about a commit follows it to its new ID, and only for its task", (t) => {
  const store = openLocal(join(folder("early"), "ducky.sqlite"));
  t.after(() => store.close());
  for (const run of [1, 2]) {
    const review = {
      ...{ id: uuid(10 + run), runId: uuid(run), at, commit: id("a") },
    };
    const finding = (n: number, more: Partial<LocalFinding>): LocalFinding => ({
      ...{ ...review, id: `${review.id}.${n}`, reviewer: review.id },
      ...{ type: "fix", text: "The list is empty.", ...more },
    });
    store.addReview(review, "digest", [
      finding(1, { answer: { kind: "fixed", at, commit: id("b") } }),
      finding(2, { answer: { kind: "refused", at, reason: "It is asked." } }),
    ]);
    store.addReport(
      {
        ...{ id: uuid(20 + run), runId: uuid(run), at, commit: id("b") },
        ...{ profile: "auto", state: "checked" },
      },
      "digest",
    );
  }
  const commits = (run: number) => [
    ...store.reviews(uuid(run)).map((r) => r.commit[0]),
    ...store
      .findings(uuid(run))
      .flatMap((f) => [
        f.commit[0],
        f.answer?.kind === "fixed" ? f.answer.commit[0] : "-",
      ]),
    ...store.reports(uuid(run)).map((r) => r.commit[0]),
  ];
  // Two commits can change places, so no commit moves twice.
  const moved = new Map([
    [id("a"), id("c")],
    [id("b"), id("d")],
    [id("c"), id("c")],
    [id("d"), id("d")],
  ]);
  store.moveCommits(uuid(1), moved);
  const once = commits(1);
  assert.equal(once.join(""), "cc" + "dc" + "-d");
  store.moveCommits(uuid(1), moved);
  assert.deepEqual(commits(1), once);
  assert.equal(commits(2).join(""), "aaba-b");
});

test("Only a task without the merged code still counts as an early start", async (t) => {
  const s = await waiting(t);
  const { l, one, two } = s;
  const store = openWorkflows(l.w.dbPath);
  const ids = () => store.early().map((r) => r.id);
  assert.deepEqual(ids(), [two.id]);
  store.change(two.id, {
    early: {
      ...store.run(two.id)!.early!,
      from: [uuid(1), one.id, uuid(2)].map((id) => ({
        ...{ id, taskId: "example/app#1", title: '“Quoted” "title"' },
        commit: "a".repeat(40),
      })),
    },
  });
  const before = store.run(two.id)!;
  store.moveEarly(one.id, uuid(3));
  const after = structuredClone(store.run(two.id)!);
  assert.deepEqual(
    after.early!.from.map((f) => f.id),
    [uuid(1), uuid(3), uuid(2)],
  );
  after.early!.from[1].id = one.id;
  assert.deepEqual(after, before);
  store.change(two.id, {
    early: {
      ...before.early!,
      end: {
        ...{ at, onto: id("a"), commit: id("b"), way: "merge", conflicts: [] },
      },
    },
  });
  assert.deepEqual(ids(), []);
});
