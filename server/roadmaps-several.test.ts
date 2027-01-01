import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { after, leadWorld, step, task } from "./roadmaps.fixture.ts";
import {
  accepted,
  recordsOf,
  refusedWith,
  several,
} from "./roadmaps-several.fixture.ts";

test("Two plans run at the same time, each with its own steps", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  await p.run("Speed", [step(1), step(2, { after: after("step-1") })]);
  await p.run("Search", [step(3)]);
  assert.equal(await p.states("Speed"), "1 working, 2 waiting");
  assert.equal(await p.states("Search"), "3 working");
  await l.finish(1);
  assert.equal(await p.states("Speed"), "1 done, 2 working");
  assert.equal(await p.states("Search"), "3 working");
});

test("Two proposals wait together, and a newer one replaces only its own", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  await p.propose("Speed", [step(1)]);
  await p.propose("Search", [step(2)]);
  const search = await p.proposal("Search");
  await p.propose("speed", [step(3)]);
  assert.equal((await p.all()).length, 2);
  assert.equal((await p.proposal("Speed")).steps[0].key, "step-3");
  assert.deepEqual(await p.proposal("Search"), search);
});

test("What the owner does with one plan changes nothing of the other", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  await l.ok("limits", { type: "mac", running: 1 });
  await p.run("Speed", [step(1), step(2, { after: after("step-1") })]);
  const other = async () =>
    JSON.stringify(
      recordsOf(l.w.dbPath).find(
        (r) => r.name === "Speed" && r.state.kind === "running",
      ),
    );
  const before = await other();
  await p.propose("Search", [step(3)]);
  const { id, version } = await p.proposal("Search");
  accepted(await l.send({ type: "rename", id, name: "Find" }));
  // The name is no part of the version that the owner approves.
  accepted(await l.send({ type: "approve", id, version }));
  await p.act("Find", "stop");
  await p.act("Find", "dismiss");
  await p.propose("Themes", [step(4)]);
  const themes = await p.proposal("Themes");
  accepted(
    await l.send({ type: "refuse", id: themes.id, version: themes.version }),
  );
  assert.equal(await other(), before);
  assert.equal(await p.states("Speed"), "1 working, 2 waiting");
});

test("Two approvals at the same moment both count", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  await p.propose("Speed", [step(1)]);
  await p.propose("Search", [step(2)]);
  const answers = await Promise.all([p.approve("Speed"), p.approve("Search")]);
  answers.forEach(accepted);
  await l.look();
  assert.equal(await p.states("Speed"), "1 working");
  assert.equal(await p.states("Search"), "2 working");
  assert.equal(l.started().length, 2);
});

for (const together of [true, false])
  test(`A task in two proposals is only in the first one that is approved${together ? ", also with two clicks at once" : ""}`, async (t) => {
    const l = await leadWorld(t);
    const p = several(l);
    await p.propose("Speed", [step(1)]);
    await p.propose("Search", [step(2), step(1)]);
    const first = p.approve("Speed");
    if (!together) await first;
    const answers = await Promise.all([first, p.approve("Search")]);
    // Two clicks at once can arrive in either order.
    const turned = together && answers[0].status !== 200;
    const [won, lost] = turned ? answers.toReversed() : answers;
    const plan = turned ? "Search" : "Speed";
    accepted(won);
    refusedWith(
      lost,
      new RegExp(`“Issue 1”: its task is already in the plan “${plan}”`),
    );
    await l.look();
    assert.equal(l.started().length, turned ? 2 : 1);
    // Also a step that is done, but not one that is left out.
    refusedWith(
      await l.propose([step(1)], { name: "Third" }),
      new RegExp(`its task is already in the plan “${plan}”`),
    );
  });

test("A task is free once its step is left out or its plan ended", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  await p.run("Speed", [
    ...[step(1), step(2, { after: after("step-1") })],
    step(3, { after: after("step-2") }),
  ]);
  l.w.end(l.w.agent((await l.step(1)).launchId), { status: "failed" });
  await l.look();
  accepted(await p.solve("Speed", 1, "leave"));
  await l.look();
  assert.equal(await p.states("Speed"), "1 left, 2 working, 3 waiting");
  const both = [step(1), step(3)];
  refusedWith(await l.propose(both, { name: "Search" }), /step-3.*“Speed”/);
  accepted(await l.propose([step(1)], { name: "Search" }));
  await p.act("Speed", "stop");
  accepted(await l.propose(both, { name: "Search" }));
});

test("Two plans share the agents, and the step that waited longest starts first", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  await l.ok("limits", { type: "mac", running: 1 });
  await p.run("Speed", [step(1), step(2, { after: after("step-1") })]);
  l.w.pass(2);
  await p.run("Search", [step(3), step(4)]);
  assert.equal(l.started().length, 1);
  await l.finish(1);
  l.w.pass(2);
  await l.look();
  // Step 2 could start only now, so a step of the other plan waited longer.
  assert.match(await p.states("Search"), /3 working|4 working/);
  assert.equal(await p.states("Speed"), "1 done, 2 waiting");
});

test("A plan that needs the owner holds back no other one", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  await p.run("Speed", [step(1), step(2, { after: after("step-1") })]);
  l.w.end(l.w.agent((await l.step(1)).launchId), { status: "failed" });
  await l.look();
  assert.equal(await p.states("Speed"), "1 held, 2 waiting");
  // Neither does a proposal that cannot work.
  await p.propose("Themes", [step(3)]);
  l.tasks.get(task(3))!.completed = true;
  l.w.pass(6);
  await l.look();
  assert.ok((await p.proposal("Themes")).steps[0].problem);
  await p.run("Search", [step(4)]);
  assert.equal(await p.states("Search"), "4 working");
});

test("After a restart, both plans go on and nothing starts twice", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  await p.run("Speed", [step(1), step(2, { after: after("step-1") })]);
  await p.run("Search", [step(3)]);
  await p.propose("Themes", [step(4)]);
  const { version } = await p.proposal("Themes");
  await l.w.restart();
  await l.look();
  assert.equal(l.started().length, 2);
  assert.equal((await p.proposal("Themes")).version, version);
  await l.finish(1);
  assert.equal(await p.states("Speed"), "1 done, 2 working");
  assert.equal(await p.states("Search"), "3 working");
});

test("A plan has one name of its own, and every version keeps it", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  await p.run("Speed", [step(1), step(2, { after: after("step-1") })]);
  await p.propose("Search", [step(3)]);
  await p.version("Speed", [step(2), step(4)]);
  const { id, version } = await p.proposal("Speed");
  const plan = await p.plan("Speed");
  for (const name of ["search", " Search "])
    refusedWith(
      await l.send({ type: "rename", id: plan.id, name }),
      /Another plan has the name “Search”/,
    );
  accepted(await l.send({ type: "rename", id: plan.id, name: "Faster" }));
  assert.equal((await p.proposal("Faster")).version, version);
  accepted(await l.send({ type: "approve", id, version }));
  const now = await p.plan("Faster");
  assert.deepEqual([now.id, now.topic], [id, plan.id]);
  await p.act("Faster", "stop");
  // Nobody renames a plan that ended.
  refusedWith(
    await l.send({ type: "rename", id: now.id, name: "Old" }),
    /changed/,
  );
});

test("A finished plan stays until the owner dismisses it", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  await p.run("Speed", [step(1)]);
  await l.finish(1);
  assert.equal((await p.plan("Speed")).state.kind, "done");
  await p.run("Speed", [step(2)]);
  assert.equal((await p.all()).length, 2);
  const [done] = (await p.all()).filter((r) => r.state.kind === "done");
  accepted(await l.send({ type: "dismiss", id: done.id }));
  assert.equal((await p.all()).length, 1);
  assert.equal(await p.states("Speed"), "2 working");
});
