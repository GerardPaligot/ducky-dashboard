import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { roadmap } from "../shared/schema/roadmaps.ts";
import { leadWorld, step } from "./roadmaps.fixture.ts";
import { digest } from "./roadmaps-shape.ts";
import { accepted, recordsOf } from "./roadmaps-several.fixture.ts";
import { kindsOf, today } from "./roadmaps-today.fixture.ts";

// The version as the release before several plans made it.
const versionOfToday = (record: Record<string, any>, fixed: string[]) =>
  digest([
    record.steps.map(
      ({ since, changes, state, stateAt, ...rest }: Record<string, any>) =>
        rest,
    ),
    record.message && [record.message.launch, record.message.problem],
    fixed,
  ]);

const isOf = (kind: string) => (r: Record<string, any>) =>
  r.state.kind === kind;

test("After the update, a stored plan of 30 steps goes on, and nothing starts twice", async (t) => {
  const l = await leadWorld(t);
  const plan = await today(l);
  await l.w.restart(() => plan.store());
  const before = (await l.approved())!;
  const stored = recordsOf(l.w.dbPath).find(isOf("running"))!;
  // Reading it changes nothing, not even with an empty field.
  assert.deepEqual(JSON.parse(JSON.stringify(roadmap.parse(stored))), stored);
  const kinds = kindsOf(before.steps);
  assert.deepEqual(
    [1, 2, 3, 4, 5, 6, 11, 12, 13, 14].map((n) => kinds[n]),
    [
      ...["done", "left", "held", "ready", "review", "working"],
      ...["waiting", "stopped", "unconfirmed", "waiting"],
    ],
  );
  l.w.pass(6);
  await l.look();
  await l.look();
  const now = (await l.approved())!;
  assert.deepEqual([now.id, now.version], [plan.id, before.version]);
  assert.deepEqual([now.name, now.topic], [undefined, undefined]);
  // The owner has nothing new to approve.
  assert.equal(await l.proposed(), undefined);
  const after = kindsOf(now.steps);
  assert.deepEqual(
    [1, 2, 3, 4, 6, 12, 13].map((n) => after[n]),
    ["done", "left", "held", "ready", "working", "stopped", "unconfirmed"],
  );
  for (const { afterPlans, state } of now.steps)
    assert.ok(!afterPlans && !("lost" in state));
  // The places that are free go to the steps that waited.
  assert.equal(after[11], "working");
  assert.ok(l.started().length > 10);
  for (const [, count] of await plan.starts()) assert.equal(count, 1);
  // The two that nobody can be sure about got no agent.
  for (const n of [12, 13])
    assert.ok(!l.started().includes((await l.step(n)).launchId));
});

test("A proposal that waited during the update can still be approved", async (t) => {
  const l = await leadWorld(t);
  await l.propose([step(1), step(2)]);
  const { id, version } = (await l.proposed())!;
  const [record] = recordsOf(l.w.dbPath);
  assert.equal(version, versionOfToday(record, []));
  await l.w.restart();
  l.w.pass(6);
  await l.look();
  assert.equal((await l.proposed())!.version, version);
  accepted(await l.send({ type: "approve", id, version }));
});

test("A new version in the form of today still changes the only plan", async (t) => {
  const l = await leadWorld(t);
  const plan = await today(l);
  await l.w.restart(() => plan.store(false));
  accepted(await l.propose([step(12), step(31)]));
  const version = recordsOf(l.w.dbPath).find(isOf("proposed"))!;
  const { steps } = recordsOf(l.w.dbPath).find(isOf("running"))!;
  const started = steps
    .filter(
      (s: { state: { kind: string } }) =>
        !["waiting", "stopped"].includes(s.state.kind),
    )
    .map((s: { launch: { requestId: string } }) => s.launch.requestId);
  assert.equal(version.version, versionOfToday(version, started));
  await l.w.restart(() => plan.store(false));
  accepted(await l.approve());
  const now = (await l.approved())!;
  assert.equal(now.topic, plan.id);
  assert.equal((await l.w.read()).roadmaps!.length, 1);
  assert.deepEqual(
    now.steps.filter((s) => s.state.kind === "waiting").map((s) => s.key),
    ["step-12", "step-31"],
  );
  // Another one, without a name and without an ID.
  accepted(await l.propose([step(32)]));
  const { state } = (await l.proposed())!;
  assert.ok(state.kind === "proposed" && state.revises === now.id);
});
