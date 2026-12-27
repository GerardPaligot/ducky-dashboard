import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { firstLimits, limitsOf } from "../../shared/limits.ts";
import { type LimitRequest } from "../../shared/schema/limits.ts";
import { world, type World } from "../workflows.fixture.ts";
import { backUp, restore } from "./backups.ts";

const copy = "copy.sqlite";

const limitsNow = async (w: World) => (await w.read()).limits!;

const changes = ({ root: sourceId }: World): LimitRequest[] => [
  { type: "mac", running: "none" },
  { type: "account", account: 75 },
  { type: "project", sourceId, running: 2 },
  { type: "reviewers", sourceId, reviewers: 9 },
];

test("The limits last after a restart, and a change of one keeps the others", async (t) => {
  const w = await world(t);
  assert.deepEqual(await limitsNow(w), {
    ...{ running: 3, account: 90, projects: [] },
  });
  assert.equal(limitsOf(await limitsNow(w), w.root).reviewers, 6);
  for (const change of changes(w)) await w.limit(change);
  await w.restart();
  const projects = [{ sourceId: w.root, running: 2, reviewers: 9 }];
  assert.deepEqual(await limitsNow(w), {
    ...{ running: "none", account: 75, projects },
  });
  await w.limit({ type: "mac", running: 20 });
  await w.limit({ type: "project", sourceId: w.root, running: "same" });
  assert.deepEqual(await limitsNow(w), {
    ...{ running: 20, account: 75 },
    projects: [{ sourceId: w.root, reviewers: 9 }],
  });
});

test("A limit out of its choices, or of a project that is not in Ducky, is refused", async (t) => {
  const w = await world(t);
  const sourceId = w.root;
  for (const body of [
    ...[0, 21, 1.5, "3", null].map((running) => ({ type: "mac", running })),
    ...[45, 82.5, 101, "90"].map((account) => ({ type: "account", account })),
    ...[0, 21, "none"].map((running) => ({
      ...{ type: "project", sourceId, running },
    })),
    ...[0, 11, "same"].map((reviewers) => ({
      ...{ type: "reviewers", sourceId, reviewers },
    })),
    { type: "mac", running: 2, sourceId },
  ]) {
    const answer = await w.post("limits", body);
    assert.equal(answer.status, 400, JSON.stringify(body));
    assert.equal(answer.body.error, "Check the limit, then save again.");
  }
  for (const body of changes({ ...w, root: "/ducky-test/other" }).slice(2))
    assert.equal((await w.post("limits", body)).status, 403);
  assert.deepEqual(await limitsNow(w), firstLimits);
});

test("A restored copy brings back its limits, and one from before them gives the first ones", async (t) => {
  const w = await world(t);
  for (const change of changes(w)) await w.limit(change);
  const kept = await limitsNow(w);
  backUp(w.dbPath, copy);
  await w.limit({ type: "mac", running: 1 });
  const goBack = () => w.restart(() => void restore(w.dbPath, copy));
  await goBack();
  assert.deepEqual(await limitsNow(w), kept);
  // An older release has no such tables.
  const db = new DatabaseSync(join(dirname(w.dbPath), "backups", copy));
  db.exec(
    "DROP TABLE macLimit; DROP TABLE accountLimit; DROP TABLE projectLimits",
  );
  db.close();
  await goBack();
  assert.deepEqual(await limitsNow(w), firstLimits);
});
