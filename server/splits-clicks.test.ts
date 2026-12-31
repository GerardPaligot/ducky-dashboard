import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { goalLimit } from "../shared/schema/splits.ts";
import {
  architect,
  found,
  part,
  proposal,
  splitWorld,
  stateOf,
  type SplitWorld,
} from "./splits.fixture.ts";

const refused = async (
  answer: ReturnType<SplitWorld["click"]>,
  reason: RegExp,
) => {
  const { body, status } = await answer;
  assert.ok(status >= 400 && status < 500, JSON.stringify(body));
  assert.match(body.error, reason);
};

const old = /This split changed/;

const editOf = (n: number, key: string, more = {}) => ({
  ...{ type: "edit" as const, key, design: false },
  ...{ ...part(n), title: "New title", ...more },
});

test("A click on an older version of the split changes nothing", async (t) => {
  const s = await splitWorld(t);
  await s.proposes();
  const { id, version } = await s.shown();
  await s.clicks({ type: "goal", goal: "Another goal." });
  for (const request of [
    { type: "goal", goal: "An older one." },
    { type: "stop" },
  ])
    await refused(s.post({ ...request, id, version }), old);
  const now = await s.shown();
  assert.equal(now.goal, "Another goal.");
  assert.equal(now.state.kind, "proposed");
});

test("An approval whose answer was lost still counts after another change", async (t) => {
  const s = await splitWorld(t);
  await s.proposes();
  const { id, version } = await s.shown();
  await s.clicks({ type: "approve" });
  await s.clicks(editOf(3, (await s.part(3)).key));
  const again = await s.post({ type: "approve", id, version });
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.deepEqual(s.startedParts(), ["Part 1"]);
});

test("Only a part without an agent changes, also around one that is left out", async (t) => {
  const s = await splitWorld(t);
  await s.runs(
    proposal(
      part(1),
      part(2),
      part(3),
      part(4, { criteria: part(3).criteria }),
    ),
  );
  const [first, second, third, fourth] = (await s.shown()).parts;
  const started = /already started, so its text stays/;
  await refused(s.click(editOf(1, first.key)), started);
  await refused(s.click({ type: "move", key: second.key, to: "up" }), started);
  await refused(s.click({ type: "merge", key: first.key }), started);
  assert.equal((await s.solve("leave", third.launchId)).status, 200);
  await s.look();
  // The one before it that somebody does is the second.
  await s.clicks({ type: "move", key: fourth.key, to: "up" });
  assert.deepEqual(
    (await s.shown()).parts
      .filter((p) => p.state.kind !== "left")
      .map((p) => p.title),
    ["Part 1", "Part 4", "Part 2"],
  );
  await s.merges(1);
  assert.deepEqual(s.startedParts(), ["Part 1", "Part 4"]);
});

test("Two parts that are too long together stay two", async (t) => {
  const s = await splitWorld(t);
  const long = "g".repeat(goalLimit);
  const title = "t".repeat(150);
  const points = ["One.", "Two.", "Three."];
  await s.proposes(
    proposal(
      part(1, { goal: long }),
      part(2, { title }),
      part(3, { title, notIncluded: points }),
      part(1, { notIncluded: ["Four.", "Five.", "Six."] }),
    ),
  );
  const [first, second, third] = (await s.shown()).parts;
  const merge = (key: string) => s.click({ type: "merge", key });
  await refused(merge(first.key), /the goals of these two are \d+ characters/);
  await refused(merge(second.key), /the titles of these two are \d+ char/);
  await refused(merge(third.key), /more than 5 points that are not included/);
  assert.equal((await s.shown()).parts.length, 4);
});

test("A part gets a design only in a project whose Architect writes one", async (t) => {
  const s = await splitWorld(t);
  await s.proposes();
  const { key } = await s.part(1);
  const click = editOf(1, key, { design: true });
  await refused(s.click(click), /No Architect writes a design/);
  assert.equal((await s.part(1)).design, undefined);
});

test("Nobody stops a split whose parts are over", async (t) => {
  const s = await splitWorld(t);
  await s.runs();
  for (const n of [1, 2, 3]) await s.merges(n);
  assert.equal(stateOf(await s.shown()), "ending");
  await refused(s.click({ type: "stop" }), /Its sub tasks are over/);
  // Its result still belongs to this split.
  const again = { type: "start", launch: s.form() };
  await refused(s.post(again), /already has a split/);
  assert.equal(stateOf(await s.shown()), "ending");
});

test("A split ends with its project, and the page does not show it", async (t) => {
  const s = await splitWorld(t);
  await s.runs();
  const { sourceId } = s.w.project;
  const { body, status } = await s.w.post("projects/remove", { sourceId });
  assert.equal(status, 200, JSON.stringify(body));
  await s.look();
  assert.deepEqual((await s.w.read()).splits, []);
  const { state } = s.stored();
  assert.ok(state.kind === "over");
  assert.equal(state.how, "stopped");
});

test("A stop that comes while Ducky looks at an agent wins", async (t) => {
  const s = await splitWorld(t);
  await s.refine();
  const id = await s.current();
  const agentId = s.w.agent(id);
  s.w.end(agentId);
  s.w.pass(5);
  // Ducky asks the tool how the agent ended, and the owner stops the split meanwhile.
  const { id: split, version } = await s.shown();
  let sent: Promise<unknown> | undefined;
  Object.defineProperty(s.w.state, "completed", {
    get: () =>
      (sent ??= s.post({ type: "stop", id: split, version })).then(() => true),
  });
  await s.look();
  assert.ok(sent);
  assert.equal(stateOf(await s.shown()), "over stopped");
});

test("Each click counts only in the state that the page showed", async (t) => {
  const s = await splitWorld(t);
  await s.runs();
  const clicks: Parameters<SplitWorld["click"]>[0][] = [
    { type: "approve" },
    { type: "whole" },
    { type: "goal", goal: "Another goal." },
    { type: "again", text: "Once more." },
    { type: "remove", key: (await s.part(3)).key },
    { type: "answer", answers: ["All of them"] },
    // Its task did not change.
    { type: "goOn", digest: s.stored().digest },
  ];
  const before = await s.shown();
  for (const click of clicks) await refused(s.click(click), old);
  assert.deepEqual(await s.shown(), before);
});

test("An approval checks once more what it starts", async (t) => {
  const s = await splitWorld(t, {
    settings: { on: true, review: undefined },
  });
  const design = (bot?: string) =>
    s.ok("workflows", {
      ...{ type: "save", workflow: { ...s.w.workflow, design: bot } },
    });
  await design(architect);
  await s.proposes();
  const { key } = await s.part(2);
  await s.clicks({ type: "edit", key, ...part(2), design: true });
  await design();
  await refused(s.click({ type: "approve" }), /“Part 2”: No Architect writes/);
  await s.clicks({ type: "edit", key, ...part(2), design: false });
  s.w.sql("UPDATE splits SET record=json_remove(record, '$.goal')");
  await refused(s.click({ type: "approve" }), /goal of the whole task is miss/);
  assert.deepEqual(s.startedParts(), []);
});

test("Each agent can only give the answer that the split waits for", async (t) => {
  const s = await splitWorld(t);
  await s.refine();
  const first = await s.current();
  const problem = async (id: string, answer: object) => {
    const { body, status } = await s.ask(id, answer);
    assert.equal(status, 400, JSON.stringify(body));
    return body.problems.join();
  };
  const whole = { answer: "whole", reason: "It is one change." };
  assert.match(await problem(first, whole), /is “found”, and not “whole”/);
  assert.match(await problem(first, proposal()), /and not “split”/);
  const more = { ...found, criteria: ["Another."] };
  assert.match(await problem(first, more), /because Ducky has them/);
  await s.says(found);
  const second = await s.current();
  assert.match(await problem(second, found), /and not “found”/);
  await s.says(proposal());
  await s.clicks({ type: "approve" });
  // The owner decided, so the same answer is not one that was lost.
  assert.equal((await s.ask(second, proposal())).status, 401);
});

test("A start whose answer was lost still counts after the task changed", async (t) => {
  const s = await splitWorld(t);
  const launch = await s.refine();
  s.tasks.get(s.task)!.completed = true;
  const { status } = await s.post({ type: "start", launch });
  assert.equal(status, 200);
  assert.equal((await s.w.read()).splits!.length, 1);
});

test("A start is refused when Ducky cannot check what it needs", async (t) => {
  const s = await splitWorld(t);
  const post = (more = {}) => s.post({ type: "start", launch: s.form(more) });
  await refused(post({ account: undefined }), /Choose an account/);
  const { state } = s.w;
  state.down = ["paseo"];
  const silent = await post();
  assert.equal(silent.status, 502, JSON.stringify(silent.body));
  state.down = [];
  const { readProjectSources } = s.w.services;
  s.w.services.readProjectSources = () => Promise.reject(Error("private"));
  const unread = await post();
  assert.equal(unread.status, 502, JSON.stringify(unread.body));
  assert.match(unread.body.error, /^Ducky cannot check .+ Try again\.$/);
  s.w.services.readProjectSources = readProjectSources;
  // Somebody opened a pull request for it.
  s.w.services.readProjectSources = async (...given) => {
    const found = await readProjectSources(...given);
    const url = "https://github.com/example/app/pull/9";
    const pr = { number: 9, title: "Mine", url, taskIds: [s.task] };
    return { ...found, prs: [pr as never] };
  };
  await refused(post(), /#9 is open for this task/);
  s.w.services.readProjectSources = readProjectSources;
  // What the start of an agent refuses, this one refuses too.
  state.accounts = false;
  await refused(post(), /account/);
  state.accounts = true;
  // Another agent on this task is planned already.
  await s.w.plan(s.w.agent("other"), s.form());
  await refused(post(), /already planned for this task/);
  assert.deepEqual((await s.w.read()).splits, []);
});

test("A part does not get parts of its own", async (t) => {
  const s = await splitWorld(t);
  await s.runs();
  const { taskId } = await s.part(3);
  const launch = s.form({ taskId });
  await refused(s.post({ type: "start", launch }), /already has sub tasks/);
});
