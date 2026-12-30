import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { endPath, judgePath } from "../shared/completions.ts";
import { isAnswered } from "../shared/goals.ts";
import { completion } from "../shared/schema/completions.ts";
import { finished, investigating, judges } from "./completions.fixture.ts";
import { studio } from "./designs.fixture.ts";
import { ask, keyOf } from "./final.fixture.ts";
import { answer, go, looks, setAnswerer } from "./unblock.fixture.ts";
import { NotStarted } from "./orchestrators/index.ts";
import { backUp, restore } from "./storage/backups.ts";
import { type World } from "./workflows.fixture.ts";

const understood = {
  goal: "A reader keeps their place when a page reloads.",
  excluded: "The place is not kept on another device.",
  check: "I reload a long page in the test and read the position.",
};

const said = { answer: "goal", ...understood };

const other = { ...said, goal: "A reader finds the last page again." };

const meant = "Only the position in the list, not in the page.";

const coding = async (...[t, more]: Parameters<typeof investigating>) => {
  const e = await investigating(t, {
    ...more,
    request: { profile: "auto", ...more?.request },
  });
  return Object.assign(e, {
    goal: async () => (await e.read()).goals?.find((g) => g.id === e.id),
    async correct(text = meant, at?: string) {
      const shown = (await e.read()).goals?.find((g) => g.id === e.id);
      return e.post("goals", {
        ...{ id: e.id, text },
        at: at ?? shown?.goals.at(-1)?.at ?? new Date().toISOString(),
      });
    },
    prompts: () => e.state.sent.filter((s) => s.id === e.author),
  });
};

type Coding = Awaited<ReturnType<typeof coding>>;

const run = async (e: World & { id: string }) =>
  (await e.read()).workflows!.runs!.find((w) => w.id === e.id)!;

test("The goal of a bot is on its task, and its work goes on", async (t) => {
  const e = await coding(t);
  assert.equal(await e.goal(), undefined);
  assert.equal((await e.say(said)).status, 200);
  const shown = (await e.goal())!;
  assert.deepEqual(
    shown.goals.map(({ at: _, ...words }) => words),
    [understood],
  );
  assert.deepEqual([shown.open, shown.corrections], [true, []]);
  await e.look();
  assert.equal((await run(e)).state.kind, "waiting");
  // It is no result, so nothing asks the owner to complete the task.
  assert.equal(await e.shown(), undefined);
  assert.deepEqual(await e.news(), []);
  assert.equal(e.prompts().length, 0);
});

test("The same key still says how the task ended", async (t) => {
  const e = await coding(t);
  await e.say(said);
  assert.equal((await e.say(finished)).status, 200);
  assert.equal((await e.goal())!.goals.length, 1);
});

test("A second goal follows the first, and a retry adds none", async (t) => {
  const e = await coding(t);
  await e.say(said);
  await e.say(said);
  assert.equal((await e.goal())!.goals.length, 1);
  assert.equal((await e.say(other)).status, 200);
  assert.deepEqual(
    (await e.goal())!.goals.map((g) => g.goal),
    [understood.goal, other.goal],
  );
});

test("Ducky refuses a goal that it cannot read, and says how to write it", async (t) => {
  const e = await coding(t);
  for (const wrong of [
    { ...said, goal: "a".repeat(201) },
    { ...said, excluded: " " },
    { ...said, check: undefined },
    { ...said, approve: true },
  ]) {
    const { body, status } = await e.say(wrong);
    assert.equal(status, 400);
    assert.match(JSON.stringify(body.how), /200 characters/);
  }
  assert.equal(await e.goal(), undefined);
  assert.equal((await e.say({ ...said, goal: "a".repeat(200) })).status, 200);
});

test("A bot that writes no code of a task sends no goal", async (t) => {
  const e = await investigating(t);
  assert.equal((await e.say(said)).status, 409);
  assert.deepEqual((await e.read()).goals ?? [], []);
  // Its key still works for its own answer.
  assert.equal((await e.say(finished)).status, 200);
});

test("The key of a bot that ended changes no goal", async (t) => {
  const e = await coding(t);
  await e.say(said);
  e.end(e.author);
  assert.equal((await e.say(other)).status, 401);
  assert.equal((await e.goal())!.goals.length, 1);
});

test("A correction waits for a busy bot, reaches it once, and gets a new goal", async (t) => {
  const e = await coding(t);
  const first = keyOf(e.given());
  await e.say(said);
  assert.equal((await e.correct()).status, 200);
  // A lost response is sent again.
  assert.equal((await e.correct()).status, 200);
  assert.equal((await e.correct("Something else.")).status, 409);
  await e.look();
  assert.equal(e.prompts().length, 0);
  let shown = (await e.goal())!;
  assert.equal(shown.corrections.length, 1);
  assert.match(shown.corrections[0].waits!, /still works/);
  assert.equal(shown.open, false);
  e.end(e.author);
  await e.look();
  assert.equal(e.prompts().length, 1);
  assert.ok(e.given().includes("> " + meant));
  assert.match(e.given(), /"answer":"goal"/);
  // Its workflow did not take the end of the turn for the end of the code.
  const { state } = await run(e);
  assert.ok(state.kind === "waiting" && state.step === "code", state.kind);
  assert.equal(await e.shown(), undefined);
  // The old key is over.
  assert.equal((await ask(e, other, first, endPath)).status, 401);
  assert.equal((await e.say(other)).status, 200);
  shown = (await e.goal())!;
  assert.equal(shown.goals.at(-1)!.goal, other.goal);
  assert.deepEqual(
    shown.corrections.map(({ at: _, given, ...c }) => [!!given, c]),
    [[true, { text: meant }]],
  );
  await e.look();
  assert.equal(e.prompts().length, 1);
});

test("The words of the owner answer the goal that they read", async (t) => {
  const e = await coding(t);
  await e.say(said);
  const { at } = (await e.goal())!.goals[0];
  e.pass(1);
  await e.say(other);
  const { body, status } = await e.correct(meant, at);
  assert.equal(status, 409);
  assert.match(JSON.stringify(body), /changed its goal/);
  assert.equal((await e.goal())!.corrections.length, 0);
});

test("A task without a goal takes no correction", async (t) => {
  const e = await coding(t);
  assert.equal((await e.correct()).status, 404);
  assert.equal((await e.post("goals", { id: e.id })).status, 400);
});

test("A bot that is gone leaves the correction to the owner", async (t) => {
  const e = await coding(t);
  await e.say(said);
  await e.correct();
  e.state.agents = e.state.agents.filter((a) => a.id !== e.author);
  e.pass(5);
  await e.look();
  const [{ failed }] = (await e.goal())!.corrections;
  assert.match(failed!, /did not get your correction/);
  const { state } = await run(e);
  assert.equal(state.kind, "stopped");
  assert.match(JSON.stringify(state), /did not get your correction/);
});

test("Neither the review nor the final check gets the goal", async (t) => {
  const e = await coding(t);
  await e.say(said);
  await e.ends(finished);
  await e.look();
  const others = [...e.state.started, ...e.state.sent, ...e.state.asked].filter(
    (s) => !("requestId" in s) || s.requestId !== e.id,
  );
  assert.ok(others.length);
  for (const { prompt } of others)
    for (const words of Object.values(understood))
      assert.ok(!prompt.includes(words));
});

test("An older release opens a record that has a goal and a correction", async (t) => {
  const e = await coding(t);
  await e.say(said);
  await e.correct();
  const older = completion.omit({ goals: true });
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(e.dbPath, { readOnly: true });
  const rows = db.prepare("SELECT record FROM completions").all();
  db.close();
  const records = rows.map((r) => older.parse(JSON.parse(String(r.record))));
  assert.deepEqual(
    records.map((r) => r.id),
    [e.id],
  );
});

test("A bot can only be corrected while its task is at its code", async (t) => {
  for (const leave of [
    async (e: Coding) => void (await e.say(finished)),
    async (e: Coding) =>
      void (await e.post("workflows", { type: "stop", id: e.id })),
    async (e: Coding) => {
      e.write(e.request);
      e.openPull(e.request);
      e.end(e.author);
      e.pass(5);
      await e.look();
    },
  ]) {
    const e = await coding(t);
    await e.say(said);
    await leave(e);
    assert.equal((await e.goal())!.open, false, leave.toString());
    const { body, status } = await e.correct();
    assert.equal(status, 409);
    assert.match(JSON.stringify(body), /not at its code any more/);
    assert.equal((await e.goal())!.corrections.length, 0);
    t.mock.timers.reset();
  }
});

test("The code that follows a correction goes on with its workflow", async (t) => {
  const e = await coding(t);
  await e.say(said);
  await e.correct();
  // Its code is ready, but the workflow waits until the bot has the words.
  e.write(e.request);
  e.end(e.author);
  e.pass(5);
  await e.look();
  assert.equal(await e.at(), "waiting code");
  assert.equal(e.prompts().length, 1);
  const key = keyOf(e.given());
  e.end(e.author);
  e.pass(5);
  await e.look();
  assert.notEqual(await e.at(), "waiting code");
  assert.equal(await e.shown(), undefined);
  // The end of the code is no end of the task any more, but a goal can still change.
  e.set(e.author, { status: "running" });
  assert.equal((await e.say(finished, key)).status, 409);
  assert.equal((await e.say(other, key)).status, 200);
});

test("A workflow that the owner stops takes its correction with it", async (t) => {
  const e = await coding(t);
  await e.say(said);
  await e.correct();
  e.pass(1);
  await e.post("workflows", { type: "stop", id: e.id });
  e.end(e.author);
  await e.look();
  assert.equal(e.prompts().length, 0);
  assert.equal(
    (await e.goal())!.corrections[0].failed,
    "You stopped its workflow.",
  );
  assert.equal(await e.shown(), undefined);
});

test("After a restore, a correction waits for the owner", async (t) => {
  const e = await coding(t);
  await e.say(said);
  await e.correct();
  backUp(e.dbPath, "copy.sqlite");
  await e.restart(() => restore(e.dbPath, "copy.sqlite"));
  await e.post("plans", { type: "pause", paused: false });
  e.end(e.author);
  await e.look();
  assert.equal(e.prompts().length, 0);
  assert.match(await e.says(), /needs you · Ducky was restored from a copy/);
  assert.equal((await e.click("resume")).status, 200);
  await e.look();
  assert.equal(e.prompts().length, 1);
});

test("A correction that fails after a restore does not say that it waits", async (t) => {
  const e = await coding(t);
  await e.say(said);
  await e.correct();
  backUp(e.dbPath, "copy.sqlite");
  await e.restart(() => restore(e.dbPath, "copy.sqlite"));
  await e.post("plans", { type: "pause", paused: false });
  assert.equal((await e.click("resume")).status, 200);
  e.state.agents = e.state.agents.filter((a) => a.id !== e.author);
  e.pass(5);
  await e.look();
  const [{ failed, waits }] = (await e.goal())!.corrections;
  assert.match(failed!, /did not get your correction/);
  assert.equal(waits, undefined);
});

test("A record keeps the last goals", async (t) => {
  const e = await coding(t);
  for (let i = 1; i <= 22; i++) await e.say({ ...said, goal: `Goal ${i}.` });
  const { goals } = (await e.goal())!;
  assert.deepEqual([goals.length, goals.at(-1)!.goal], [20, "Goal 22."]);
});

test("The builder of an approved design sends no goal", async (t) => {
  const s = await studio(t, { settings: { openPR: true } });
  const { build } = await s.start();
  s.write("# Plan\n\nKeep it small.\n");
  s.rest();
  assert.equal((await s.approve()).status, 200);
  const { prompt } = s.builds()[0];
  assert.doesNotMatch(prompt, /"answer":"goal"/);
  assert.equal((await ask(s, said, keyOf(prompt), endPath)).status, 409);
  assert.ok(!(await s.read()).goals?.some((g) => g.id === build.requestId));
});

test("A correction that its tool refuses leaves the task to the owner", async (t) => {
  const e = await coding(t);
  await e.say(said);
  await e.correct();
  e.state.answer = () => Promise.reject(new NotStarted("The tool refused it."));
  e.end(e.author);
  await e.look();
  const [{ failed }] = (await e.goal())!.corrections;
  assert.match(failed!, /did not get your correction/);
  assert.equal((await run(e)).state.kind, "stopped");
  assert.equal(await e.shown(), undefined);
});

test("A project that left Ducky keeps its goals for itself", async (t) => {
  const e = await coding(t);
  await e.say(said);
  const { at } = (await e.goal())!.goals[0];
  assert.equal(
    (await e.post("projects/remove", { sourceId: e.project.sourceId })).status,
    200,
  );
  assert.equal(await e.goal(), undefined);
  assert.equal((await e.correct(meant, at)).status, 404);
});

test("A correction that nobody can confirm stops the workflow, and says so", async (t) => {
  const e = await coding(t);
  await e.say(said);
  await e.correct();
  e.state.answer = () => Promise.reject(new Error("private"));
  e.end(e.author);
  e.write(e.request);
  await e.look();
  e.state.answer = undefined;
  e.pass(30);
  await e.look();
  const [{ failed }] = (await e.goal())!.corrections;
  assert.match(failed!, /cannot confirm that the bot got your correction/);
  const { state } = await run(e);
  assert.ok(state.kind === "stopped" && state.step === "code", state.kind);
});

for (const [name, given] of [
  ["waits", false],
  ["reached the bot", true],
] as const)
  test(`A question inside a turn gets its answer after a correction that ${name}`, async (t) => {
    const e = await coding(t);
    await setAnswerer(e, "lead");
    await e.say(said);
    await e.correct();
    if (given) {
      e.end(e.author);
      await e.look();
    }
    e.asks(e.author, ["Which colour?"]);
    await e.look();
    assert.equal(looks(e).length, 1);
    await answer(e, go);
    await e.look();
    assert.equal(e.state.replies.length, 1);
    if (given) return;
    // The words still follow, once the turn ended.
    assert.equal(e.prompts().length, 0);
    e.end(e.author);
    await e.look();
    assert.equal(e.prompts().length, 1);
  });

test("Without a workflow, a corrected bot still says how the task ended", async (t) => {
  const e = await coding(t);
  e.sql("DELETE FROM workflowRuns");
  await e.say(said);
  assert.equal((await e.correct()).status, 200);
  e.end(e.author);
  await e.look();
  const key = keyOf(e.given());
  assert.equal(e.prompts().length, 1);
  assert.equal((await e.goal())!.open, true);
  e.end(e.author);
  e.pass(5);
  await e.look();
  // It ended, so nothing says that it still writes the code.
  assert.equal((await e.goal())!.open, false);
  assert.equal((await e.correct("Not this.")).status, 409);
  e.set(e.author, { status: "running" });
  assert.equal((await e.say(finished, key)).status, 200);
  await e.look();
  assert.ok(await e.shown());
});

test("The check of a result does not read a correction of the goal", async (t) => {
  const e = await coding(t);
  await e.say(said);
  await e.correct();
  e.end(e.author);
  await e.look();
  await e.ends(finished);
  await e.look();
  const { body, status } = await ask(
    ...([e, undefined, keyOf(judges(e)[0].prompt), judgePath] as const),
  );
  assert.equal(status, 200);
  for (const words of [meant, ...Object.values(understood)])
    assert.ok(!JSON.stringify(body).includes(words));
});

test("A goal that comes before the words of the owner does not answer them", async (t) => {
  const e = await coding(t);
  await e.say(said);
  await e.correct();
  e.pass(1);
  assert.equal((await e.say(other)).status, 200);
  const { corrections, goals, open } = (await e.goal())!;
  assert.deepEqual([goals.length, open], [2, false]);
  assert.ok(corrections[0].waits);
  // Also once the bot has them, until it says its goal again.
  e.pass(1);
  e.end(e.author);
  await e.look();
  const later = (await e.goal())!;
  assert.equal(isAnswered(later), false);
  e.pass(1);
  assert.equal((await e.say(other)).status, 200);
  assert.equal(isAnswered((await e.goal())!), true);
});

const corrected = async (e: Coding) => {
  await e.say(said);
  e.pass(1);
  assert.equal((await e.correct()).status, 200);
  e.pass(1);
  e.end(e.author);
  await e.look();
  assert.equal(e.prompts().length, 1);
  e.pass(1);
};

test("The same goal after a correction is the answer of the bot, once", async (t) => {
  const e = await coding(t);
  await corrected(e);
  assert.equal(isAnswered((await e.goal())!), false);
  await e.say(said);
  await e.say(said);
  const shown = (await e.goal())!;
  assert.equal(shown.goals.length, 2);
  assert.equal(isAnswered(shown), true);
});

test("The same words about a newer goal are another correction", async (t) => {
  const e = await coding(t);
  await corrected(e);
  await e.say(other);
  e.pass(1);
  assert.equal((await e.correct()).status, 200);
  assert.equal((await e.goal())!.corrections.length, 2);
  e.end(e.author);
  await e.look();
  assert.equal(e.prompts().length, 2);
});
