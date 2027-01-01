import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { choicesFor } from "../shared/completions.ts";
import { decisionLabels, ideaJob } from "../shared/evaluations.ts";
import { type LaunchRequest } from "../shared/schema/launch.ts";
import { workId } from "../services/none/index.ts";
import {
  asking,
  finished,
  investigating,
  judges,
  type Ends,
} from "./completions.fixture.ts";
import { garden, principlesText } from "./compass.fixture.ts";
import { ask, keyOf } from "./final.fixture.ts";
import { against, evaluated, evaluating } from "./ideas.fixture.ts";
import { after, leadWorld, step, task } from "./roadmaps.fixture.ts";
import { sourcesOf } from "./sources/sources.fixture.ts";
import { backUp, restore } from "./storage/backups.ts";
import { formatOf, ideas } from "./storage/format.ts";
import { onGitHub, taskId, uuid, world } from "./workflows.fixture.ts";

const reason = evaluated().reason;

const fits = {
  do: {},
  smaller: { test: { state: "between", note: "Half of the lists." } },
  dont: against,
  later: { test: { state: "none", note: "Two runs are too few." } },
};

// The owner starts another agent on the task, and Ducky looks.
async function begins(e: Ends, more: Partial<LaunchRequest> = {}) {
  e.pass(1);
  const next = { ...e.approved({ bot: undefined, ...more }) };
  await e.launch({ ...next, workflow: undefined });
  await e.look();
  return e.state.started.find((s) => s.requestId === next.requestId)!.prompt;
}

const lastOf = async (e: Ends) => (await e.shown())!.events.at(-1)!;

for (const [decision, more] of Object.entries(fits))
  test(`The answer “${decision}” needs the owner, and nothing checks it or closes the task`, async (t) => {
    const e = await evaluating(t);
    await e.ends(evaluated({ decision, ...more }));
    e.pass(10);
    await e.look();
    const label = decisionLabels[decision as keyof typeof decisionLabels];
    assert.equal(await e.says(), `${label} · needs you · ${reason}`);
    assert.equal(judges(e).length, 0);
    assert.deepEqual(e.hub.writes, []);
    assert.equal(e.hub.open, true);
    assert.ok((await e.news()).includes("result-ready"));
  });

test("Only a click of the owner closes the task, with the answer in the field", async (t) => {
  const e = await evaluating(t);
  await e.ends(evaluated(against));
  await e.look();
  const { comment } = (await e.shown())!;
  assert.match(comment!, /^Don't: The list.*\n\nPrinciples: Fits\. Offline/);
  assert.match(comment!, /\n\nTest: No\. 40 ms/);
  assert.equal((await e.click("send", { text: "Go on." })).status, 409);
  assert.equal((await e.click("complete", { comment })).status, 200);
  await e.look();
  assert.deepEqual(e.hub.writes, [`comment ${taskId}`, `close ${taskId}`]);
  const last = await lastOf(e);
  assert.ok(last.kind === "completed" && last.by === "you");
});

test("The field still has the answer when the task could not be closed", async (t) => {
  const e = await evaluating(t);
  await e.ends(evaluated(against));
  await e.look();
  Object.assign(e.hub, { reopened: true });
  e.hub.closing = () => {
    throw Error("private");
  };
  await e.click("complete", { comment: "No." });
  await e.look();
  assert.equal((await lastOf(e)).kind, "asked");
  const shown = (await e.shown())!;
  assert.match(shown.comment!, /^Don't: /);
  // The decision and its choices stay, with the reason.
  assert.match(await e.says(), /^Don't · needs you · Somebody opened this/);
  const { complete, leave, send, start } = choicesFor(shown);
  assert.deepEqual([complete, leave, start, send], [true, true, true, false]);
  await begins(e);
  const last = await lastOf(e);
  assert.ok(last.kind === "over" && last.chose === "start");
});

test("The owner can leave the task open, and start the work later", async (t) => {
  const e = await evaluating(t);
  await e.ends(evaluated(against));
  await e.look();
  assert.equal((await e.click("leave")).status, 200);
  await e.look();
  assert.equal(await e.says(), `Don't · ${reason}`);
  assert.equal((await e.click("leave")).status, 409);
  assert.equal(e.hub.open, true);
  await begins(e);
  const last = await lastOf(e);
  assert.ok(last.kind === "over" && last.chose === "start");
  assert.equal(await e.current(), undefined);
});

test("An answer that waits for the owner costs no list of the agents", async (t) => {
  const e = await evaluating(t);
  await e.ends(evaluated());
  await e.look();
  const lists = async () => {
    const before = e.state.calls.inventory;
    await e.observe();
    return e.state.calls.inventory - before;
  };
  const waiting = await lists();
  e.sql("DELETE FROM completions");
  assert.equal(waiting, await lists());
});

test("Whoever begins the work gets the answer, and nobody else", async (t) => {
  const e = await evaluating(t);
  await e.ends(evaluated());
  await e.look();
  const known = /tested if this idea is worth it/;
  assert.doesNotMatch(await begins(e, { profile: "investigator" }), known);
  const last = await lastOf(e);
  assert.ok(last.kind === "over" && !last.chose);
  for (const profile of ["auto", "architect"] as const) {
    const prompt = await begins(e, { profile });
    assert.match(prompt, known);
    assert.match(prompt, /\n> Do it: The list/);
    assert.match(prompt, /\n> Measured: Ten runs/);
    assert.match(prompt, /\n> Run the list with 2000 notes/);
    assert.doesNotMatch(prompt, /about the older text/);
  }
  const other = await begins(e, { taskId: "example/app#2" });
  assert.doesNotMatch(other, known);
});

test("A reviewer of the work does not get the answer", async (t) => {
  const e = await evaluating(t, { settings: { review: [uuid(2)] } });
  e.hub.audience = "public";
  await e.ends(evaluated());
  await e.look();
  e.pass(1);
  const build = e.approved();
  await e.launch(build);
  e.write(build);
  await e.observe();
  // It opened the pull request that it was asked for.
  e.end(e.agent(build.requestId));
  e.openPull(build);
  await e.look();
  const [builder, reviewer] = e.state.started.slice(-2);
  assert.equal(builder.requestId, build.requestId);
  assert.match(builder.prompt, /tested if this idea/);
  assert.doesNotMatch(reviewer.prompt, /tested if this idea/);
});

test("After a change of the task, the answer is about its older text", async (t) => {
  const e = await evaluating(t);
  await e.ends(evaluated());
  await e.look();
  assert.equal((await e.shown())!.digest, "first");
  e.hub.digest = "second";
  await e.look();
  assert.equal((await e.shown())!.digest, "first");
  const path = `projects/${e.project.id}/tasks/${encodeURIComponent(taskId)}`;
  assert.equal((await e.get(path)).body.task.digest, "second");
  assert.match(await begins(e), /about the older text/);
});

test("A start that the owner asked for before the answer is no decision about it", async (t) => {
  const e = await evaluating(t);
  const build = { ...e.approved({ bot: undefined }), workflow: undefined };
  await e.plan(e.author, build);
  await e.ends(evaluated());
  e.pass(3);
  await e.look();
  assert.ok(e.state.started.some((s) => s.requestId === build.requestId));
  const last = await lastOf(e);
  assert.ok(last.kind === "over" && !last.chose);
});

test("An agent that the owner plans after the answer is their decision", async (t) => {
  const e = await evaluating(t);
  await e.ends(evaluated(against));
  await e.look();
  e.pass(1);
  const build = { ...e.approved({ bot: undefined }), workflow: undefined };
  await e.plan("earlier", build);
  e.end("earlier");
  e.pass(3);
  await e.look();
  const started = e.state.started.find((s) => s.requestId === build.requestId);
  assert.match(started!.prompt, /tested if this idea/);
  const last = await lastOf(e);
  assert.ok(last.kind === "over" && last.chose === "start");
});

test("An answer that the pages do not have any more goes to nobody", async (t) => {
  const e = await evaluating(t);
  await e.ends(evaluated());
  await e.look();
  assert.match(await begins(e), /tested if this idea/);
  assert.match(await begins(e), /tested if this idea/);
  const old = new Date(Date.now() - 91 * 24 * 60 * 60_000).toISOString();
  e.sql(
    `UPDATE completions SET record=json_set(record, '$.events[#-1].at', '${old}') WHERE id='${e.id}'`,
  );
  assert.equal(await e.shown(), undefined);
  assert.doesNotMatch(await begins(e), /tested if this idea/);
});

test("A click before the answer is no decision about it either", async (t) => {
  const e = await evaluating(t);
  await begins(e);
  await e.ends(evaluated());
  await e.look();
  const last = await lastOf(e);
  assert.ok(last.kind === "over" && !last.chose);
});

test("The answer of one project never reaches another one with the same task", async (t) => {
  const e = await evaluating(t);
  await e.ends(evaluated());
  await e.look();
  const { id: projectId } = await e.addProject();
  assert.doesNotMatch(await begins(e, { projectId }), /tested if this idea/);
  assert.match(await begins(e), /tested if this idea/);
});

test("An agent that ends without a decision needs the owner", async (t) => {
  const e = await evaluating(t);
  e.end(e.author);
  e.pass(5);
  await e.look();
  assert.match(
    await e.says(),
    /^Needs your answer · needs you · Its agent ended without a decision/,
  );
  assert.equal(judges(e).length, 0);
  assert.equal(e.hub.open, true);
});

test("The agent of an idea can ask, then decide with the answer of the owner", async (t) => {
  const e = await evaluating(t);
  await e.ends(asking);
  await e.look();
  await e.click("send", { text: "Yes." });
  await e.look();
  assert.match(e.given(), /"answer":"evaluated"/);
  assert.doesNotMatch(e.given(), /"answer":"finished"/);
  await e.ends(evaluated());
  assert.match(await e.says(), /^Do it · needs you/);
});

const wrongs: [name: string, more: object, problem: RegExp][] = [
  ["a decision without a test", { test: fits.later.test }, /is `later`/],
  [
    "a refusal after an unclear test",
    { ...against, test: fits.smaller.test },
    /cannot give `dont`/,
  ],
  [
    "a guess alone",
    { proofs: [{ how: "guessed", what: "It feels slow." }] },
    /guess alone/,
  ],
  ["no proof", { proofs: [] }, /./],
  ["a long text", { details: "a".repeat(4001) }, /./],
  ["two lines in a reason", { reason: "One.\nTwo." }, /./],
  ["an unknown field", { close: true }, /./],
];

test("Ducky refuses an answer that does not hold, and says how to write it", async (t) => {
  const e = await evaluating(t);
  for (const [name, more, problem] of wrongs) {
    const { body, status } = await e.say(evaluated(more));
    assert.equal(status, 400, name);
    assert.match(
      body.problems.map((p: { problem: string }) => p.problem).join(),
      problem,
      name,
    );
    assert.ok(body.how.evaluated && !body.how.finished, name);
    assert.ok(!body.how.goal, name);
  }
  const guess = { proofs: [{ how: "guessed", what: "It feels slow." }] };
  assert.equal(
    (await e.say(evaluated({ ...fits.later, decision: "later", ...guess })))
      .status,
    200,
  );
});

test("The agent of an idea sends its decision once, and no result", async (t) => {
  const e = await evaluating(t);
  const wrong = await e.say(finished);
  assert.equal(wrong.status, 400);
  assert.match(wrong.body.error, /send `evaluated`/);
  assert.ok(wrong.body.how.evaluated);
  // It writes no code, so nobody asks for its goal.
  const goal = {
    goal: "A shorter list.",
    excluded: "Colours.",
    check: "Look.",
  };
  assert.equal((await e.say({ answer: "goal", ...goal })).status, 409);
  assert.equal((await e.say(evaluated())).status, 200);
  // A lost response is sent again, and another answer is not one.
  assert.equal((await e.say(evaluated())).status, 200);
  assert.equal((await e.say(evaluated(against))).status, 409);
  assert.equal((await e.say(asking)).status, 409);
});

test("An agent that evaluates nothing cannot send an evaluation", async (t) => {
  const other = await investigating(t);
  const refused = await other.say(evaluated());
  assert.equal(refused.status, 400);
  assert.ok(refused.body.how.finished && !refused.body.how.evaluated);
  assert.equal((await other.say(finished)).status, 200);
  await other.look();
  assert.equal((await other.shown())!.digest, undefined);
});

test("The principles of the project reach the agent of an idea, when it has some", async (t) => {
  const g = await garden(t);
  const start = async () => {
    await g.launch({
      ...g.approved({ profile: ideaJob, bot: undefined }),
      workflow: undefined,
    });
    return g.state.started.at(-1)!.prompt;
  };
  const without = await start();
  assert.match(without, /Without a file there, say that Ducky found none/);
  assert.doesNotMatch(without, /git show '/);
  g.files({ "docs/principles.md": principlesText });
  assert.match(await start(), /git show '\w+:docs\/principles\.md'/);
});

test("The lists have only the start of a long evaluation that ended", async (t) => {
  const e = await evaluating(t);
  const details = "A long text. ".repeat(100).trim();
  await e.ends(evaluated({ details }));
  await e.look();
  await begins(e);
  const { cut, events } = (await e.shown())!;
  assert.equal(cut, true);
  assert.ok(events[0].kind === "evaluated" && events[0].details.length <= 200);
  const whole = await e.get("completions?id=" + e.id);
  assert.equal(whole.body.events[0].details, details);
});

// A project with a task list, which reads what the owner wrote as the real one does.
async function writing(t: Parameters<typeof world>[0]) {
  const lists = sourcesOf(async () => {
    throw Error("private");
  });
  const { followWritten, readTaskDetail, readTaskState, writtenTasks } = lists;
  const w = await world(t, {}, "paseo", {
    ...onGitHub,
    reads: { followWritten, readTaskDetail, readTaskState, writtenTasks },
  });
  const id = workId(uuid(70));
  const work = { id, title: "Cache the list", text: "Keep it in memory." };
  const launch = async (more: Partial<LaunchRequest>) => {
    w.pass(1);
    // The form knows the text, and the list of the project does not have it.
    w.tasks.push({ ...work, url: "" });
    const request = {
      ...w.approved({ taskId: id, bot: undefined, ...more }),
      workflow: undefined,
    };
    w.tasks.pop();
    await w.launch(request);
    return { ...request, given: w.state.started.at(-1)!.prompt };
  };
  const save = (more: object = {}) =>
    w.post("written", { ...work, projectId: w.project.id, ...more });
  return { w, id, launch, save };
}

test("The owner can evaluate a text of their own in a project with a task list", async (t) => {
  const { w, id, launch, save } = await writing(t);
  assert.equal((await save()).status, 409);
  const saved = await save({ idea: true });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal((await save({ idea: true })).status, 200);

  const { given, requestId } = await launch({ profile: ideaJob });
  assert.match(given, /\n> Cache the list\n> \n> Keep it in memory\./);
  const sent = await ask(w, evaluated(against), keyOf(given), "/api/end");
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  w.end(w.agent(requestId));
  await w.observe();
  const shown = async () =>
    (await w.read()).completions!.find((c) => c.id === requestId)!;
  const path = `projects/${w.project.id}/tasks/${encodeURIComponent(id)}`;
  const { body } = await w.get(path);
  assert.equal(body.task.title, "Cache the list");
  assert.equal(body.task.digest, (await shown()).digest);

  // It can become work, with the same text.
  const build = await launch({});
  assert.match(build.given, /\n> Don't: /);
  assert.match(build.given, /\n> Keep it in memory\./);
});

test("Done ends a text that the owner evaluated, and it counts as their decision", async (t) => {
  const { w, id, launch, save } = await writing(t);
  await save({ idea: true });
  const { given, requestId } = await launch({ profile: ideaJob });
  await ask(w, evaluated(against), keyOf(given), "/api/end");
  w.end(w.agent(requestId));
  await w.observe();
  assert.equal((await w.post("written/done", { id })).status, 200);
  w.pass(10);
  for (let i = 0; i < 3; i++) await w.observe();
  const { events } = (await w.read()).completions!.find(
    (c) => c.id === requestId,
  )!;
  const last = events.at(-1)!;
  assert.ok(last.kind === "completed" && last.by === "you");
});

// A plan that evaluates the idea of the first task, then builds it.
async function planning(t: Parameters<typeof leadWorld>[0]) {
  const l = await leadWorld(t);
  const challenger = {
    ...{ ...l.w.bots[0], id: uuid(60), name: "Sage", kind: "challenger" },
  };
  await l.ok("bots", { type: "save", bots: [challenger] });
  await l.run([
    step(1, { botId: challenger.id, use: ideaJob }),
    step(2, { taskId: task(1), after: after(["step-1", "finished"]) }),
  ]);
  return l;
}

test("In a plan, “Do it” lets the next step build the idea with the answer", async (t) => {
  const l = await planning(t);
  assert.equal(await l.states(), "1 working, 2 waiting");
  await l.say(1, evaluated());
  await l.look();
  l.w.pass(3);
  await l.look();
  assert.equal(await l.states(), "1 done, 2 working");
  assert.match(l.w.state.started.at(-1)!.prompt, /\n> Do it: /);
});

test("In a plan, any other answer waits for the owner, also after they leave it open", async (t) => {
  const l = await planning(t);
  const { launchId } = await l.step(1);
  await l.say(1, evaluated(against));
  l.w.pass(3);
  await l.look();
  const held = async () => {
    const { state } = await l.step(1);
    assert.ok(state.kind === "held", state.kind);
    assert.equal(state.reason, `Don't: ${reason}`);
    assert.equal((await l.step(2)).state.kind, "waiting");
  };
  await held();
  const { body } = await l.ask("GET");
  const { result } = body.tasks.find((x: { id: string }) => x.id === task(1));
  assert.deepEqual(result, ["Don't", reason]);
  const shown = (await l.w.read()).completions!.find((c) => c.id === launchId)!;
  const at = shown.events.at(-1)!.at;
  await l.ok("completions", { type: "leave", id: launchId, at });
  l.w.pass(3);
  await l.look();
  await held();
  // The owner starts the work.
  await l.busy(1);
  l.w.pass(10);
  await l.look();
  assert.equal((await l.step(1)).state.kind, "done");
});

test("A click to close the task never starts the step that would build it", async (t) => {
  const l = await planning(t);
  const { launchId } = await l.step(1);
  await l.say(1, evaluated(against));
  l.w.pass(3);
  await l.look();
  const shown = (await l.w.read()).completions!.find((c) => c.id === launchId)!;
  const at = shown.events.at(-1)!.at;
  await l.ok("completions", {
    ...{ type: "complete", id: launchId, at, comment: "" },
  });
  l.w.pass(3);
  await l.look();
  assert.equal(await l.states(), "1 held, 2 waiting");
});

for (const [name, first, reason] of [
  ["an answer against the idea", evaluated(against), /^Don't: /],
  ["a question", asking, /did not finish/],
] as const)
  test(`In a plan, an agent that builds nothing does not settle ${name}`, async (t) => {
    const l = await planning(t);
    await l.say(1, first);
    await l.look();
    l.w.pass(1);
    const other = { profile: "investigator", bot: undefined } as const;
    await l.w.launch({ ...l.w.approved(other), workflow: undefined });
    l.w.pass(3);
    await l.look();
    const { launchId, state } = await l.step(1);
    const { completions } = await l.w.read();
    const { events } = completions!.find((c) => c.id === launchId)!;
    assert.equal(events.at(-1)!.kind, "over");
    assert.ok(state.kind === "held", state.kind);
    assert.match(state.reason, reason);
  });

test("In a plan, a closed task ends the step of its evaluation", async (t) => {
  const l = await planning(t);
  await l.say(1, evaluated(against));
  await l.look();
  l.w.services.readTaskState = async () => ({ title: "", state: "complete" });
  l.w.state.closed.push(task(1));
  l.w.pass(6);
  await l.look();
  assert.equal((await l.step(1)).state.kind, "done");
});

test("In a plan, an agent with a question waits for the owner", async (t) => {
  const l = await planning(t);
  await l.say(1, asking);
  await l.look();
  const { state } = await l.step(1);
  assert.ok(state.kind === "held" && state.reason === asking.question);
});

test("In a plan, an agent without a decision waits for the owner", async (t) => {
  const l = await planning(t);
  l.w.end(l.w.agent((await l.step(1)).launchId));
  l.w.pass(5);
  await l.look();
  const { state } = await l.step(1);
  assert.ok(state.kind === "held", state.kind);
  assert.match(state.reason, /without a decision/);
});

const copy = "copy.sqlite";

test("After a restore, the owner decides once they resume it", async (t) => {
  const e = await evaluating(t);
  await e.ends(evaluated());
  await e.look();
  backUp(e.dbPath, copy);
  await e.restart(() => restore(e.dbPath, copy));
  await e.post("plans", { type: "pause", paused: false });
  assert.match(await e.says(), /needs you · Ducky was restored from a copy/);
  assert.equal((await e.click("leave")).status, 409);
  assert.equal((await e.click("resume")).status, 200);
  assert.equal(await e.says(), `Do it · needs you · ${reason}`);
});

test("An older release never opens an evaluation, and gets nothing about one", async (t) => {
  const e = await evaluating(t);
  const read = <Value>(ask: (db: DatabaseSync) => Value) => {
    const db = new DatabaseSync(e.dbPath);
    const value = ask(db);
    db.close();
    return value;
  };
  assert.equal(read(formatOf), ideas);
  const older = new DatabaseSync(backUp(e.dbPath, copy));
  older.exec(`PRAGMA user_version = ${ideas - 1}; DELETE FROM completions;
    DELETE FROM assignments`);
  older.close();
  await e.ends(evaluated());
  await e.restart(() => restore(e.dbPath, copy));
  assert.equal(read(formatOf), ideas - 1);
  assert.deepEqual(
    read((db) => db.prepare("SELECT * FROM completions").all()),
    [],
  );
});

test("A result of another agent still reaches an older release", async (t) => {
  const e = await investigating(t);
  const older = new DatabaseSync(backUp(e.dbPath, copy));
  older.exec(`PRAGMA user_version = ${ideas - 1}; DELETE FROM completions`);
  older.close();
  await e.ends(finished);
  await e.restart(() => restore(e.dbPath, copy));
  assert.match(await e.says(), /restored from a copy/);
});
