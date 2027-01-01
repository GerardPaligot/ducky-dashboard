import "../testing/setup.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { ownPath } from "../shared/own-bots.ts";
import { type OwnTrial } from "../shared/schema/own-bots.ts";
import { ask, keyOf } from "./final.fixture.ts";
import {
  jobOf,
  ownWorld,
  reader,
  writer,
  type OwnWorld,
} from "./own-bots.fixture.ts";
import { leadBot, task } from "./roadmaps.fixture.ts";

const kinds = (o: OwnWorld) => o.questions().map((q) => q.state.kind);

test("No model is asked without an event, and none without a sentence", async (t) => {
  const o = await ownWorld(t, { jobs: { [reader]: jobOf() } });
  await o.look();
  o.w.pass(60);
  await o.look();
  assert.equal(o.choosers().length, 0);
  assert.deepEqual(o.questions(), []);
  // The same bot, which starts only by click now.
  await o.save(reader, jobOf({ when: undefined }));
  o.newTask();
  await o.look();
  o.w.pass(60);
  await o.look();
  assert.equal(o.events().length, 1);
  assert.equal(o.choosers().length, 0);
  // A sentence of now never gets the events of before.
  await o.save(reader, jobOf());
  await o.look();
  assert.equal(o.choosers().length, 0);
  o.newTask();
  await o.look();
  assert.equal(o.choosers().length, 1);
  assert.deepEqual(o.questions()[0].events, [2]);
});

test("One question has several events and several bots, and says what each one can start on", async (t) => {
  const o = await ownWorld(t, {
    jobs: {
      [reader]: jobOf(),
      [writer]: jobOf({ on: "project", writes: true, when: "Work comes in." }),
    },
  });
  const [one, two] = [o.newTask(), o.newTask()];
  await o.look();
  assert.equal(o.choosers().length, 1);
  const { bots, events } = o.facts();
  assert.deepEqual(
    events.map((e) => [e.kind, e.task]),
    [
      ["task-new", one],
      ["task-new", two],
    ],
  );
  assert.deepEqual(
    bots.map((b) => [b.name, b.subjects]),
    [
      ["Reader", ["task:" + one, "task:" + two]],
      ["Writer", ["project"]],
    ],
  );
  await o.answer();
  await o.look();
  assert.deepEqual(
    o.starts().map((s) => [s.botId, s.on]),
    [
      [reader, "task:" + one],
      [reader, "task:" + two],
      [writer, "project"],
    ],
  );
});

test("A project gets one question in 10 minutes at most, and nothing is lost meanwhile", async (t) => {
  const o = await ownWorld(t);
  o.newTask();
  await o.look();
  await o.answer([reader]);
  const later = o.newTask();
  await o.look();
  assert.equal(o.choosers().length, 1);
  o.w.pass(10);
  await o.look();
  assert.equal(o.choosers().length, 2);
  assert.deepEqual(
    o.facts().events.map((e) => e.task),
    [later],
  );
});

test("While planned starts are paused, Ducky keeps the events and asks later", async (t) => {
  const o = await ownWorld(t);
  await o.ok("plans", { type: "pause", paused: true });
  o.newTask();
  await o.look();
  assert.deepEqual(o.questions(), []);
  await o.ok("plans", { type: "pause", paused: false });
  await o.look();
  assert.equal(o.choosers().length, 1);
});

test("An event older than a day starts nothing", async (t) => {
  const o = await ownWorld(t);
  await o.ok("plans", { type: "pause", paused: true });
  o.newTask();
  await o.look();
  o.w.pass(24 * 60 + 1);
  await o.ok("plans", { type: "pause", paused: false });
  await o.look();
  assert.deepEqual(o.questions(), []);
});

test("A paused bot is in no question", async (t) => {
  const o = await ownWorld(t);
  assert.equal(
    (await o.own({ type: "pause", bot: reader, paused: true })).status,
    200,
  );
  o.newTask();
  await o.look();
  assert.deepEqual(o.questions(), []);
  await o.own({ type: "pause", bot: reader, paused: false });
  await o.look();
  // What happened during the pause is over.
  assert.deepEqual(o.questions(), []);
});

test("Without a Chief of Staff, nobody reads the sentence", async (t) => {
  const o = await ownWorld(t);
  await o.ok("bots", { type: "delete", id: leadBot });
  o.newTask();
  await o.look();
  assert.deepEqual(o.questions(), []);
  const { body, status } = await o.own({
    ...{ type: "try", projectId: o.w.project.id, name: "New" },
    ...{ when: "A new task comes in.", on: "task", writes: false },
  });
  assert.equal(status, 409, JSON.stringify(body));
});

test("A question waits for a place like every start without a click", async (t) => {
  const o = await ownWorld(t);
  await o.w.limit({ type: "mac", running: 1 });
  o.newTask();
  await o.look();
  await o.answer();
  // The bot has the only place now.
  const start = await o.last();
  assert.equal(start.state.kind, "working");
  o.newTask();
  o.w.pass(10);
  await o.look();
  assert.deepEqual(kinds(o), ["answered", "waiting"]);
  assert.equal(o.choosers().length, 1);
  o.w.end(o.w.agent(start.id));
  await o.look();
  assert.deepEqual(kinds(o), ["answered", "working"]);
});

test("A question that waits goes when its only bot is paused", async (t) => {
  const o = await ownWorld(t);
  await o.w.limit({ type: "mac", running: 1 });
  o.newTask();
  await o.look();
  await o.answer();
  const start = await o.last();
  o.newTask();
  o.w.pass(10);
  await o.look();
  assert.deepEqual(kinds(o), ["answered", "waiting"]);
  await o.own({ type: "pause", bot: reader, paused: true });
  o.w.end(o.w.agent(start.id));
  await o.look();
  assert.deepEqual(kinds(o), ["answered"]);
  assert.equal(o.choosers().length, 1);
});

test("Ducky says each problem of an answer, and takes the corrected one", async (t) => {
  const o = await ownWorld(t);
  const id = o.newTask();
  await o.look();
  const yes = { bot: reader, on: "task:" + id, events: [1], why: "It fits." };
  const no = { bot: reader, why: "It does not fit." };
  const cases: [object, RegExp][] = [
    [{ starts: [], no: [] }, /not in starts and not in no/],
    [{ starts: [yes], no: [no] }, /in starts and in no/],
    [{ starts: [yes, yes], no: [] }, /twice on the same subject/],
    [{ starts: [], no: [no, no] }, /more than once in no/],
    [
      { starts: [], no: [no, { bot: writer, why: "Other." }] },
      new RegExp(`${writer} is not in the question`),
    ],
    [
      { starts: [{ ...yes, on: "task:" + task(1) }], no: [] },
      /not in the subjects/,
    ],
    [{ starts: [{ ...yes, events: [9] }], no: [] }, /event 9 is not in/],
    [
      {
        starts: Array.from({ length: 6 }, (_, n) => ({ ...yes, on: "x" + n })),
        no: [],
      },
      /more than 5 starts/,
    ],
    [{ starts: [{ ...yes, why: "x".repeat(301) }], no: [] }, /cannot read/],
    [{ starts: [{ ...yes, writes: true }], no: [] }, /cannot read/],
  ];
  for (const [body, expected] of cases) {
    const answer = await o.tell(body);
    assert.equal(answer.status, 400, JSON.stringify([body, answer.body]));
    assert.match(answer.body.error, expected);
  }
  assert.deepEqual(o.starts(), []);
  assert.equal((await o.tell({ starts: [yes], no: [] })).status, 200);
  // A second try after a lost response, and then another opinion.
  assert.equal((await o.tell({ starts: [yes], no: [] })).status, 200);
  assert.equal((await o.tell({ starts: [], no: [no] })).status, 409);
  assert.equal(o.starts().length, 1);
  o.w.pass(5);
  assert.equal((await o.tell({ starts: [yes], no: [] })).status, 401);
});

test("An event that is about something else cannot be the reason", async (t) => {
  const o = await ownWorld(t);
  const [one, two] = [o.newTask(), o.newTask()];
  await o.look();
  const { body, status } = await o.tell({
    starts: [{ bot: reader, on: "task:" + one, events: [2], why: "Both." }],
    no: [],
  });
  assert.equal(status, 400);
  assert.match(body.error, /event 2 is not about/);
  assert.ok(two);
});

test("An answer that is late is refused, and Ducky asks once more, then shows it", async (t) => {
  const o = await ownWorld(t);
  const id = o.newTask();
  await o.look();
  const yes = {
    starts: [{ bot: reader, on: "task:" + id, events: [1], why: "It fits." }],
    no: [],
  };
  o.w.pass(5);
  assert.equal((await o.tell(yes)).status, 401);
  await o.look();
  assert.deepEqual(kinds(o), ["failed", "working"]);
  assert.equal(o.questions()[1].again, o.questions()[0].id);
  assert.deepEqual(o.facts(0).events, o.facts(1).events);
  assert.deepEqual((await o.shown()).failed, []);
  // The second one ends without an answer.
  o.w.end(o.w.agent(o.choosers()[1].requestId));
  o.w.pass(3);
  await o.look();
  assert.deepEqual(kinds(o), ["failed", "failed"]);
  const [failed] = (await o.shown()).failed;
  assert.match(failed.reason, /ended without an answer/);
  o.w.pass(60);
  await o.look();
  assert.equal(o.choosers().length, 2);
  // The next answer ends the message.
  o.newTask();
  await o.look();
  assert.equal((await o.shown()).failed.length, 1);
  await o.answer();
  assert.deepEqual((await o.shown()).failed, []);
});

test("After its answer, the agent of a question needs nothing from the owner", async (t) => {
  const o = await ownWorld(t);
  o.newTask();
  await o.look();
  const { requestId } = o.choosers()[0];
  await o.answer([reader]);
  const { agents } = await o.w.read();
  const agent = agents.find((a) => a.launchId === requestId);
  assert.equal(agent!.progress!.kind, "finished");
});

test("The agent of a question that ended cannot answer any more", async (t) => {
  const o = await ownWorld(t);
  o.newTask();
  await o.look();
  o.w.end(o.w.agent(o.choosers()[0].requestId));
  const { status } = await o.tell({
    starts: [],
    no: [{ bot: reader, why: "It does not fit." }],
  });
  assert.equal(status, 401);
});

test("A restart during a question changes nothing", async (t) => {
  const o = await ownWorld(t);
  o.newTask();
  await o.look();
  await o.w.restart();
  await o.look();
  assert.equal(o.choosers().length, 1);
  const { bot, on } = { bot: reader, on: o.facts().bots[0].subjects[0] };
  const answer = await ask(
    ...([
      o.w,
      { starts: [{ bot, on, events: [1], why: "It fits." }], no: [] },
      keyOf(o.choosers()[0].prompt),
      ownPath,
    ] as const),
  );
  assert.equal(answer.status, 200);
  assert.equal((await o.last()).state.kind, "working");
});

test("Trying a sentence asks about the last days, and starts nothing", async (t) => {
  const o = await ownWorld(t, {
    jobs: { [reader]: jobOf({ when: undefined }) },
  });
  const sentence = {
    ...{ type: "try" as const, projectId: o.w.project.id, name: "New" },
    ...{ when: "A new task comes in.", on: "task" as const, writes: true },
  };
  assert.deepEqual((await o.own(sentence)).body, {
    note: "Nothing happened in the last 7 days.",
  });
  assert.equal(o.choosers().length, 0);
  o.newTask();
  await o.look();
  o.w.pass(3 * 24 * 60);
  const { body, status } = await o.own(sentence);
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(o.choosers().length, 1);
  assert.equal((await o.own(sentence)).status, 409);
  await o.answer();
  const trial = (await o.w.get("own-bots/try?id=" + body.id)).body as OwnTrial;
  assert.equal(trial.state.kind, "answered");
  assert.equal(trial.answer!.starts.length, 1);
  assert.equal(trial.events[0].title, "Issue 7");
  await o.look();
  assert.deepEqual(o.starts(), []);
  assert.deepEqual(o.launched(), []);
  assert.deepEqual((await o.shown()).waiting, []);
});

test("Two clicks on a trial at the same time ask once", async (t) => {
  const o = await ownWorld(t, {
    jobs: { [reader]: jobOf({ when: undefined }) },
  });
  o.newTask();
  await o.look();
  const click = () =>
    o.own({
      ...{ type: "try", projectId: o.w.project.id, name: "New" },
      ...{ when: "A new task comes in.", on: "task", writes: false },
    });
  const answers = await Promise.all([click(), click()]);
  assert.deepEqual(answers.map((a) => a.status).sort(), [200, 409]);
  assert.equal(o.choosers().length, 1);
});

test("A trial does not hold up the questions of the project", async (t) => {
  const o = await ownWorld(t);
  o.newTask();
  await o.look();
  await o.answer([reader]);
  o.newTask();
  o.w.pass(10);
  await o.own({
    ...{ type: "try", projectId: o.w.project.id, name: "New" },
    ...{ when: "A new task comes in.", on: "task", writes: false },
  });
  await o.look();
  assert.equal(o.choosers().length, 3);
});

test("A project that is there before the update asks nothing about its old work", async (t) => {
  const o = await ownWorld(t);
  await o.w.restart(() => {
    for (const table of ["eventStates", "projectEvents", "ownCursors"])
      o.w.sql(`DELETE FROM ${table}`);
  });
  await o.look();
  o.w.pass(60);
  await o.look();
  assert.deepEqual(o.events(), []);
  assert.equal(o.choosers().length, 0);
});

test("The worktree of a question goes once its agent is at rest", async (t) => {
  const o = await ownWorld(t);
  const removed: string[] = [];
  for (const tool of o.w.services.orchestrators) {
    tool.worktrees = async () => o.w.state.workspaces.map((w) => w.path);
    tool.removeWorktree = async (path) => void removed.push(path);
  }
  o.newTask();
  await o.look();
  await o.tell({ starts: [], no: [{ bot: reader, why: "No." }] });
  await o.look();
  assert.deepEqual(removed, []);
  o.w.end(o.w.agent(o.choosers()[0].requestId));
  o.w.pass(3);
  await o.look();
  assert.equal(removed.length, 1);
  assert.equal(o.questions()[0].cleared, true);
});

test("A sentence that the owner takes away during a question starts nothing", async (t) => {
  const o = await ownWorld(t);
  o.newTask();
  await o.look();
  await o.save(reader, jobOf({ when: undefined }));
  await o.answer();
  await o.look();
  assert.deepEqual(o.starts(), []);
  assert.match(o.questions()[0].answer!.no[0].why, /starts only by click/);
});

test("A question that waits asks about the bot as it is at its start", async (t) => {
  const o = await ownWorld(t);
  await o.w.limit({ type: "mac", running: 1 });
  o.newTask();
  await o.look();
  await o.answer();
  const start = await o.last();
  o.newTask();
  o.w.pass(10);
  await o.look();
  assert.deepEqual(kinds(o), ["answered", "waiting"]);
  await o.save(reader, jobOf({ when: "Only when CI fails.", on: "project" }));
  o.w.end(o.w.agent(start.id));
  await o.look();
  assert.deepEqual(
    o.facts().bots.map((b) => [b.when, b.subjects]),
    [["Only when CI fails.", ["project"]]],
  );
});

test("While the code of the project is paused, nobody is asked", async (t) => {
  const o = await ownWorld(t);
  const pause = (paused: boolean) =>
    o.ok("projects/pause", { projectId: o.w.project.id, role: "code", paused });
  // Before a question.
  await pause(true);
  o.newTask();
  await o.look();
  assert.deepEqual(o.questions(), []);
  await pause(false);
  await o.look();
  assert.equal(o.choosers().length, 1);
  await o.answer();
  const start = await o.last();
  // While one waits for its place.
  await o.w.limit({ type: "mac", running: 1 });
  o.newTask();
  o.w.pass(10);
  await o.look();
  assert.deepEqual(kinds(o), ["answered", "waiting"]);
  await pause(true);
  o.w.end(o.w.agent(start.id));
  await o.look();
  const { state } = o.questions()[1];
  assert.ok(state.kind === "waiting");
  assert.match(state.note!, /paused/);
  // It waits for the owner, and not for a place.
  assert.equal(state.queue?.by, undefined);
  await pause(false);
  await o.look();
  assert.deepEqual(kinds(o), ["answered", "working"]);
});
