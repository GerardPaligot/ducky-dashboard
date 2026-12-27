import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type HealthState } from "../shared/schema/health.ts";
import { answer, checking, lastState, merge } from "./final.fixture.ts";
import { broken, mainAt, noteOf, untested } from "./workflows.fixture.ts";

const holds: [string, HealthState, RegExp][] = [
  ["broken", broken(), /^main is broken/],
  ["not tested", untested(), /^main was not tested/],
  [
    "running after a red commit",
    { kind: "running", red: true },
    /^main did not pass yet/,
  ],
];

for (const [name, state, note] of holds)
  test(`Ducky merges nothing while the default branch is ${name}`, async (t) => {
    const w = await checking(t);
    w.state.health = mainAt("c", state);
    await answer(w, merge);
    // It can last for days, and that is no question for the owner.
    for (const hours of [0, 1, 30, 30]) {
      w.pass(hours * 60);
      await w.observe();
      assert.equal(await w.at(), "waiting final");
      assert.match(await noteOf(w), note);
      assert.deepEqual(w.state.merges, []);
    }
    w.state.health = mainAt("d", { kind: "passed" });
    await w.observe();
    assert.equal(w.state.merges.length, 1);
  });

test("A default branch that is fine, or that has no CI, holds back nothing", async (t) => {
  for (const state of [
    { kind: "passed" },
    { kind: "none" },
    { kind: "running" },
  ] as const) {
    const w = await checking(t);
    w.state.health = mainAt("c", state);
    await answer(w, merge);
    await w.observe();
    assert.equal(w.state.merges.length, 1, state.kind);
    t.mock.timers.reset();
  }
});

test("The time that the default branch was broken is not the fault of GitHub", async (t) => {
  const w = await checking(t);
  w.state.health = mainAt("c", broken());
  await answer(w, merge);
  w.pass(40 * 60);
  await w.observe();
  w.state.health = mainAt("d", { kind: "passed" });
  // The repair was merged, so GitHub computes the conflicts again.
  w.pull({ conflicts: undefined });
  await w.observe();
  assert.equal(await w.at(), "waiting final");
  w.pull({ conflicts: false });
  await w.observe();
  assert.equal(w.state.merges.length, 1);
});

test("Checks that Ducky cannot read keep the merge back, then become a question", async (t) => {
  const w = await checking(t);
  w.state.healthDown = true;
  await answer(w, merge);
  await w.observe();
  assert.match(await noteOf(w), /could not read the checks of the default/);
  assert.deepEqual(w.state.merges, []);
  w.pass(25 * 60);
  await w.observe();
  assert.match(await lastState(w), /^asks: Ducky could not read the checks/);
  assert.deepEqual(w.state.merges, []);
});

test("The owner can still merge into a broken default branch", async (t) => {
  const w = await checking(t);
  w.state.health = mainAt("c", broken());
  const pull = w.state.pull!;
  const { status, body } = await w.post("merge", {
    ...{ url: pull.url, base: "main", method: "squash" },
    head: pull.headRefOid,
  });
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(w.state.merges.length, 1);
});
