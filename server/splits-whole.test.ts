import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { found, splitWorld, stateOf } from "./splits.fixture.ts";
import { type SplitWorld } from "./splits.fixture.ts";

const stays = async (s: SplitWorld) => {
  const launch = await s.refine();
  await s.says(found);
  await s.says({ answer: "whole", reason: "It is one change." });
  return launch;
};

test("The whole task keeps waiting for its place after a restart", async (t) => {
  const s = await splitWorld(t);
  const launch = await stays(s);
  await s.w.post("plans", { type: "pause", paused: true });
  await s.clicks({ type: "whole" });
  const { build, state } = await s.shown();
  assert.equal(state.kind, "whole");
  assert.ok(build.state.kind === "waiting");
  assert.ok(build.state.note, JSON.stringify(build.state));
  await s.w.restart();
  await s.look();
  assert.deepEqual((await s.shown()).build, build);
  assert.equal(s.launchOf(launch.requestId), undefined);
  await s.w.post("plans", { type: "pause", paused: false });
  await s.look();
  assert.equal(stateOf(await s.shown()), "over whole");
  assert.ok(s.launchOf(launch.requestId));
});

test("A whole task that stopped is tried again once", async (t) => {
  const s = await splitWorld(t);
  const launch = await stays(s);
  s.tasks.get(s.task)!.completed = true;
  await s.clicks({ type: "whole" });
  await s.w.restart();
  const { build, state } = await s.shown();
  assert.equal(state.kind, "whole");
  assert.ok(build.state.kind === "stopped", JSON.stringify(build.state));
  s.tasks.get(s.task)!.completed = false;
  const both = await Promise.all([
    s.solve("retry", launch.requestId),
    s.solve("retry", launch.requestId),
  ]);
  assert.deepEqual(both.map((b) => b.status).sort(), [200, 409]);
  await s.look();
  assert.equal(stateOf(await s.shown()), "over whole");
  assert.equal(s.w.state.started.filter((x) => x.taskId === s.task).length, 3);
});

test("A whole task whose start is not known asks the owner", async (t) => {
  const s = await splitWorld(t);
  const launch = await stays(s);
  // The tool started it, and its answer was lost.
  s.w.state.answer = () => Promise.reject(Error("private"));
  await s.clicks({ type: "whole" });
  s.w.state.answer = undefined;
  await s.look();
  const known = await s.shown();
  assert.ok(
    ["unconfirmed", "working"].includes(known.build.state.kind),
    JSON.stringify(known.build.state),
  );
  await s.w.restart();
  await s.look();
  // Whatever Ducky knows, there is one agent.
  assert.equal(
    s.w.state.started.filter((x) => x.requestId === launch.requestId).length,
    1,
  );
});
