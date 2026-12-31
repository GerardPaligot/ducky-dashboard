import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { endPath, judgePath, seenAt } from "../shared/completions.ts";
import { complete, issueOf, judges } from "./completions.fixture.ts";
import { ask, keyOf, setMerger } from "./final.fixture.ts";
import { titlesHere } from "./titles.ts";
import {
  architect,
  found,
  part,
  proposal,
  splitWorld,
  stateOf,
} from "./splits.fixture.ts";
import { follow } from "./local.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { lead, onGitHub } from "./workflows.fixture.ts";

const two = proposal(
  part(1),
  part(2, { criteria: [{ text: "Both.", covers: [2, 3] }] }),
);

// A project where the Chief of Staff checks the results, and completes the tasks.
async function ending(t: TestContext) {
  const s = await splitWorld(t, {
    settings: { on: true, review: undefined, final: lead },
  });
  const { readTaskDetail } = s.w.services;
  const hub = issueOf(s.w);
  s.w.services.readTaskDetail = readTaskDetail;
  await setMerger(s.w, "lead");
  const end = async () =>
    (await s.w.read()).completions!.find((c) => c.taskId === s.task)!;
  return {
    ...{ ...s, hub, end },
    judge: async (body?: object) => {
      const last = judges(s.w).at(-1)!;
      const answer = await ask(s.w, body, keyOf(last.prompt), judgePath);
      assert.equal(answer.status, 200, JSON.stringify(answer.body));
      if (body) {
        s.w.end(s.w.agent(last.requestId));
        for (let i = 0; i < 3; i++) await s.look();
      }
      return answer.body;
    },
  };
}

test("The task ends only when the check compared the merged work with its criteria", async (t) => {
  const s = await ending(t);
  await s.runs(two);
  await s.merges(1);
  // No merge of a part completes the whole task.
  assert.deepEqual(s.hub.writes, []);
  assert.equal(judges(s.w).length, 0);
  await s.merges(2);
  await s.look();
  assert.equal(stateOf(await s.shown()), "ending");
  assert.deepEqual(s.hub.writes, []);
  const { result, split } = await s.judge();
  assert.equal(result, "Done in #71, #72.");
  assert.match(split.what, /default branch of `origin`/);
  assert.equal(split.criteria.length, 3);
  assert.deepEqual(
    split.parts.map((p: { covers: number[] }) => p.covers),
    [[1], [2, 3]],
  );
  assert.deepEqual(split.leftOut, []);

  await s.judge(complete);
  assert.deepEqual(s.hub.writes, ["comment " + s.task, "close " + s.task]);
  assert.equal(stateOf(await s.shown()), "over done");
});

test("The last part ends with its merge, and not with its pull request", async (t) => {
  const s = await splitWorld(t);
  await s.runs(two);
  await s.merges(1);
  const pull = await s.opens(2);
  s.w.pass(5);
  await s.look();
  assert.notEqual((await s.part(2)).state.kind, "done");
  assert.equal(stateOf(await s.shown()), "running");
  s.merge(pull);
  await s.look();
  assert.equal(stateOf(await s.shown()), "ending");
});

test("The last part is not done when its workflow stops before a pull request", async (t) => {
  const s = await splitWorld(t, { settings: { on: true, review: undefined } });
  await s.runs(two);
  await s.merges(1);
  const { launchId } = await s.part(2);
  const work = follow(s.w, launchId);
  await work.writes();
  await work.commits();
  s.w.end(s.w.agent(launchId));
  s.w.pass(5);
  await s.look();
  await s.ok("workflows", { type: "stop", id: launchId });
  s.w.pass(5);
  await s.look();
  const { state } = await s.part(2);
  assert.equal(state.kind, "held", JSON.stringify(state));
  assert.equal(stateOf(await s.shown()), "running");
});

test("An older result does not complete a task that is being split", async (t) => {
  const s = await splitWorld(t);
  const reads = { profile: "investigator", taskId: s.task } as const;
  const old = await s.w.launch({
    ...s.w.approved(reads),
    ...{ workflow: undefined },
  });
  await s.look();
  const { prompt } = s.launchOf(old.requestId)!;
  const answer = { answer: "finished", result: "Two causes." };
  const sent = await ask(s.w, answer, keyOf(prompt), endPath);
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  s.w.end(s.w.agent(old.requestId));
  await s.look();
  // The Assistant waits for its place, so no newer agent has the task yet.
  await s.ok("plans", { type: "pause", paused: true });
  await s.refine();
  const value = (await s.w.read()).completions!.at(-1)!;
  assert.equal(value.id, old.requestId);
  const click = { type: "complete", id: value.id, at: seenAt(value) };
  await s.w.post("completions", { ...click, comment: "Done." });
  await s.look();
  const { completions } = await s.w.read();
  const { hold } = completions!.find((c) => c.id === value.id)!;
  assert.equal(hold?.note, "This task is being split.");
});

test("When the check misses something, the owner decides and no agent starts", async (t) => {
  const s = await ending(t);
  await s.runs(two);
  await s.merges(1);
  await s.merges(2);
  await s.look();
  const { length } = s.w.state.started;
  const sent = s.w.state.sent.length;
  await s.judge({ answer: "back", reason: "The guide says nothing yet." });
  const value = await s.end();
  const last = value.events.at(-1)!;
  assert.ok(last.kind === "asked");
  assert.match(last.reason, /The guide says nothing yet/);
  assert.equal(s.w.state.started.length, length);
  assert.equal(s.w.state.sent.length, sent);
  // Nobody can send it to the Architect.
  const answer = await s.w.post("completions", {
    ...{ type: "send", id: value.id, at: seenAt(value), text: "Go on." },
  });
  assert.equal(answer.status, 409);
  assert.deepEqual(s.hub.writes, []);
  const click = { type: "complete", id: value.id, at: seenAt(value) };
  await s.ok("completions", { ...click, comment: "Done." });
  await s.look();
  assert.equal(stateOf(await s.shown()), "over done");
});

test("The owner is asked at the end when a criterion was left out", async (t) => {
  const s = await ending(t);
  await s.proposes();
  await s.clicks({ type: "remove", key: (await s.shown()).parts[2].key });
  await s.clicks({ type: "approve" });
  await s.merges(1);
  await s.merges(2);
  await s.look();
  assert.equal(await s.parts(), "1 done, 2 done");
  const { split } = await s.judge();
  assert.equal(split.leftOut[0].n, 3);
  await s.judge(complete);
  const last = (await s.end()).events.at(-1)!;
  assert.ok(last.kind === "asked", JSON.stringify(last));
  assert.match(last.reason, /You left out some criteria of this task/);
  assert.deepEqual(s.hub.writes, []);
});

test("An agent planned after the Architect waits for the end of the whole task", async (t) => {
  const s = await ending(t);
  await s.refine();
  await s.says(found);
  await s.says(two);
  const { launchId } = (await s.shown()).propose!;
  assert.equal((await s.shown()).propose!.botId, architect);
  const later = { ...s.w.approved({ taskId: "example/app#2" }) };
  await s.w.plan(s.w.agent(launchId), later);
  await s.clicks({ type: "approve" });
  await s.merges(1);
  await s.merges(2);
  await s.look();
  assert.equal(s.launchOf(later.requestId), undefined);
  await s.judge(complete);
  await s.look();
  assert.ok(s.launchOf(later.requestId));
});

test("An agent planned after the Architect needs the owner once the split is stopped", async (t) => {
  const s = await ending(t);
  await s.refine();
  await s.says(found);
  await s.says(two);
  const { launchId } = (await s.shown()).propose!;
  const later = { ...s.w.approved({ taskId: "example/app#2" }) };
  await s.w.plan(s.w.agent(launchId), later);
  await s.clicks({ type: "stop" });
  await s.look();
  assert.equal(s.launchOf(later.requestId), undefined);
  const { plans } = await s.w.read();
  const [{ state }] = plans!.list;
  assert.ok(state.kind === "waiting");
  assert.match(state.note!, /did not finish. It needs you/);
});

test("A task that Ducky never writes to is completed by hand, and no text to publish names it", async (t) => {
  const home = {
    ...onGitHub,
    idOf: (n: number) => "120000000000000" + n,
    tasks: () => ({ tracker: "asana", kind: "project", id: "7" }) as const,
  };
  const s = await splitWorld(t, {
    home: home as never,
    settings: { on: true, review: undefined, openPR: true },
  });
  await s.runs(two);
  // Nor can another agent put one in a branch name or a finding, also before its start.
  const hidden = titlesHere({
    splits: { list: () => [s.stored()] } as never,
    workflows: { runs: () => [] } as never,
  });
  assert.deepEqual(hidden, ["Issue 1", "Part 1", "Part 2"]);
  const { launch, title } = s.stored().parts[0];
  const { local, open } = launch.workflow!;
  for (const step of [local, open]) {
    const text = JSON.stringify(step ?? "");
    assert.doesNotMatch(text, /app\.asana\.com|Fixes|Part of/);
    assert.ok(!text.includes(title), text);
  }
  await s.merges(1);
  await s.merges(2);
  await s.look();
  assert.equal(stateOf(await s.shown()), "ending");
  const end = (await s.w.read()).completions!.find((c) => c.taskId === s.task)!;
  assert.notEqual(end.events.at(-1)!.kind, "completed");
});

test("Without a code service, each part ends with its merge on this computer", async (t) => {
  const s = await splitWorld(t, {
    settings: { on: true, review: undefined },
    home: {
      tasks: () => ({ tracker: "asana", kind: "project", id: "7" }),
      idOf: (n) => "120000000000000" + n,
      reads: {},
      without: { code: "none" },
    },
  });
  await s.runs(two);
  for (const n of [1, 2]) {
    const { launchId } = await s.part(n);
    const work = follow(s.w, launchId);
    await work.writes();
    await work.commits();
    await s.look();
    assert.equal((await s.part(n)).state.kind, "ready", await s.parts());
    memory.merge(s.w.root, "ducky/" + launchId);
    await s.look();
  }
  assert.equal(await s.parts(), "1 done, 2 done");
  const end = (await s.w.read()).completions!.find((c) => c.taskId === s.task)!;
  const [first] = end.events;
  assert.ok(first.kind === "finished");
  assert.equal(first.result, "The 2 sub tasks are done.");
});
