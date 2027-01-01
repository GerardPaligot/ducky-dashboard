import "../testing/setup.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { openBlock } from "../shared/blocked.ts";
import { cannotWork } from "../shared/designs.ts";
import {
  approval,
  approving,
  kindOf,
  plan,
  studio,
} from "./designs.fixture.ts";
import { keyOf, setMerger } from "./final.fixture.ts";
import { goes, minutesTo, sleeps } from "./later.fixture.ts";
import { outsideIn } from "./outside.fixture.ts";
import { pair, reminders, until, wanted } from "./reminders.fixture.ts";
import { leadBot } from "./roadmaps.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { backUp, restore } from "./storage/backups.ts";
import {
  answer,
  ask,
  asMyTeam,
  go,
  looks,
  planned,
  setAnswerer,
  type Planned,
} from "./unblock.fixture.ts";
import { teamId } from "../shared/schema/team.ts";
import { lead } from "./workflows.fixture.ts";

const sent = ({ w, author }: Planned) =>
  w.state.sent.filter((s) => s.id === author).map((s) => s.prompt);

const bodies = ({ w }: Planned) => reminders(w).map(({ body }) => body);

const at = async (l: Planned) => (await l.at())[0];

// An agent that ended with a question, which the owner answers first.
async function waiting(t: TestContext) {
  const l = await planned(t, { by: "later" });
  pair(l.w, wanted);
  until(l.w, 9);
  l.stops();
  await l.look();
  reminders(l.w);
  assert.equal(await at(l), "asks", JSON.stringify(await l.at()));
  return l;
}

test("The Chief of Staff looks at a blocked agent after 4 hours, and not before", async (t) => {
  const l = await waiting(t);
  const { w } = l;
  const { events, later } = (await l.block())!;
  assert.equal(minutesTo(later!.until), 240);
  assert.deepEqual(
    events.map((e) => "reason" in e && e.reason),
    ["You answer first. After 4 hours, the Chief of Staff does."],
  );
  await goes(w, 18);
  assert.match(
    bodies(l).join(),
    /^Agent that waits for you, 1\d minutes\. The Chief of Staff decides at 13:0\d\.$/,
  );
  await goes(w, 220);
  assert.equal(looks(w).length, 0);
  await goes(w, 4);
  await l.look();
  assert.equal(looks(w).length, 1);
  assert.equal(await at(l), "looking");
  const taken = (await l.block())!;
  assert.ok(taken.later!.passed);
  assert.deepEqual(taken.events, []);
  assert.deepEqual(bodies(l), []);
  await answer(w);
  await l.look();
  assert.match(sent(l)[0], /^The Chief of Staff of this project answers/);
  // The next question of the agent is the owner's first again.
  l.stops("And now?");
  await l.look();
  assert.equal(await at(l), "asks");
  assert.equal(minutesTo((await l.block())!.later!.until), 240);
  assert.equal(looks(w).length, 1);
});

test("The owner can answer before the time, and nobody looks then", async (t) => {
  const l = await waiting(t);
  await goes(l.w, 100);
  assert.equal(await l.reply(), 200);
  assert.equal((await l.block())!.later, undefined);
  await l.look();
  assert.match(sent(l)[0], /^The owner answers/);
  await goes(l.w, 160);
  assert.equal(looks(l.w).length, 0);
  assert.equal(sent(l).length, 1);
});

test("The owner can still answer while the Chief of Staff looks, and its answer is then refused", async (t) => {
  const l = await waiting(t);
  const { w } = l;
  await goes(w, 242);
  await l.look();
  const key = keyOf(looks(w)[0].prompt);
  assert.equal(await l.reply("Leave them."), 200);
  assert.equal((await ask(w, { answers: [go] }, key)).status, 401);
  await l.look();
  assert.equal(sent(l).length, 1);
  assert.match(sent(l)[0], /^The owner answers[^]*> Leave them\./);
});

test("Without this choice, the owner cannot take a look away", async (t) => {
  const l = await planned(t);
  l.stops();
  await l.look();
  assert.equal(await at(l), "looking");
  assert.equal(await l.reply(), 409);
});

test("A sleep or a restart gives the owner 15 minutes", async (t) => {
  const l = await waiting(t);
  const { w } = l;
  await sleeps(w, 600);
  assert.equal(minutesTo((await l.block())!.later!.until), 15);
  await goes(w, 9);
  await w.restart();
  await w.observe();
  assert.equal(minutesTo((await l.block())!.later!.until), 15);
  await goes(w, 14);
  assert.equal(looks(w).length, 0);
  await goes(w, 2);
  await l.look();
  assert.equal(looks(w).length, 1);
});

test("When the Chief of Staff fails, the owner has a new wait with two reminders", async (t) => {
  const l = await waiting(t);
  const { w } = l;
  await goes(w, 20);
  assert.equal(bodies(l).length, 1);
  await goes(w, 222);
  await l.look();
  w.end(w.agent(looks(w)[0].requestId));
  await l.look();
  assert.equal(await at(l), "asks");
  assert.match((await l.at())[2]!, /gave no answer/);
  assert.deepEqual(bodies(l), []);
  await goes(w, 18);
  assert.match(bodies(l).join(), /^Agent that waits for you, 1\d minutes$/);
  await goes(w, 225);
  assert.deepEqual(bodies(l), ["Agent that waits for you, 4 hours"]);
  assert.equal(looks(w).length, 1);
});

test("When it cannot even look, the owner is asked in the same check, as for something new", async (t) => {
  const l = await waiting(t);
  const { w } = l;
  const before = (await l.block())!.events[0].at;
  await goes(w, 200);
  bodies(l);
  // Its tool has no such account any more.
  w.state.queue = async () => {
    throw Error("private");
  };
  await goes(w, 130);
  const block = (await l.block())!;
  assert.equal(await at(l), "asks");
  assert.deepEqual(
    block.events.map((e) => e.kind),
    ["asked"],
  );
  assert.notEqual(block.events[0].at, before);
  assert.ok(block.later!.passed);
  assert.equal(looks(w).length, 0);
});

test("A question inside a turn waits for the owner first too", async (t) => {
  const l = await planned(t, { by: "later" });
  const { w } = l;
  await l.look();
  w.asks(l.author, ["Which colour?"]);
  await l.look();
  assert.equal(await at(l), "asks");
  assert.deepEqual((await l.block())!.asked!.questions, ["Which colour?"]);
  await goes(w, 235);
  assert.equal(looks(w).length, 0);
  await goes(w, 9);
  await l.look();
  assert.equal(looks(w).length, 1);
  await answer(w);
  await l.look();
  assert.match(
    w.state.replies[0].answers[0],
    /^The Chief of Staff of this project answers your question:/,
  );
});

test("The owner answers such a question on the page", async (t) => {
  const l = await planned(t, { by: "later" });
  const { w } = l;
  await l.look();
  w.asks(l.author, ["Which colour?", "Which photos?"]);
  await l.look();
  assert.equal(await l.reply("Red, and all of them."), 200);
  await l.look();
  const [{ answers }] = w.state.replies;
  assert.equal(answers.length, 2);
  for (const text of answers)
    assert.match(text, /^The owner answers your question:\n> Red, and all/);
  assert.equal(looks(w).length, 0);
});

test("The question of an Architect waits for the owner first too", async (t) => {
  const s = await studio(t, {
    settings: { openPR: true, final: lead, review: undefined },
  });
  await setAnswerer(s, "later");
  await s.start();
  await s.observe();
  s.state.answers[s.agent(s.ids.design)] = "Which list must it change?";
  s.rest();
  s.pass(3);
  await s.observe();
  await s.observe();
  assert.equal(await kindOf(s), "missing");
  const block = async () => (await s.shown())[0].blocks!.at(-1)!;
  assert.equal(minutesTo((await block()).later!.until), 240);
  await goes(s, 235);
  assert.equal(looks(s).length, 0);
  await goes(s, 9);
  await s.observe();
  assert.equal(looks(s).length, 1);
  assert.ok((await block()).later!.passed);
});

test("A permission never goes to the Chief of Staff", async (t) => {
  const l = await planned(t, { by: "later" });
  await l.look();
  l.w.set(l.author, { status: "waiting" });
  await goes(l.w, 300);
  assert.equal(looks(l.w).length, 0);
  assert.equal(await l.block(), undefined);
});

test("A design that cannot work never goes to the Chief of Staff", async (t) => {
  const s = await approving(t);
  await setAnswerer(s, "later");
  await s.reading(plan());
  await s.answer(approval);
  await s.look();
  // Nobody can change the design any more.
  s.state.agents = s.state.agents.filter((a) => a.id !== s.agent(s.ids.design));
  s.stops(cannotWork + " the table has no such column.");
  s.pass(3);
  await s.look();
  await s.look();
  await goes(s, 300);
  const run = await s.run(s.ids.build);
  const { block, state } = openBlock(run)!;
  assert.deepEqual([block.design, state.kind], [true, "asks"]);
  assert.equal(block.later, undefined);
  assert.equal(looks(s).length, 0);
});

test("Ducky still starts an agent that failed again, before anybody is asked", async (t) => {
  const l = await planned(t, { by: "later", settings: { final: lead } });
  await setMerger(l.w, "lead");
  l.w.state.answers[l.author] = "Out of memory.";
  l.w.end(l.author, { status: "failed" });
  await l.look();
  assert.match(sent(l)[0], /^Ducky starts you again/);
  assert.equal((await l.block())!.later, undefined);
  l.w.end(l.author, { status: "failed" });
  await l.look();
  assert.equal(await at(l), "asks");
  assert.ok((await l.block())!.later);
});

test("Each other choice ends the wait, also the one of the team", async (t) => {
  const l = await waiting(t);
  const { w } = l;
  await goes(w, 100);
  await setAnswerer(w, "you");
  await goes(w, 200);
  assert.equal((await l.block())!.later, undefined);
  assert.equal(looks(w).length, 0);
  assert.equal(await at(l), "asks");
});

test("Once the Chief of Staff answers, it looks at once", async (t) => {
  const l = await waiting(t);
  const { w } = l;
  await asMyTeam(w);
  await setAnswerer(w, "later", teamId);
  await goes(w, 100);
  assert.ok((await l.block())!.later);
  await setAnswerer(w, "lead", teamId);
  await l.look();
  assert.equal(looks(w).length, 1);
  // The owner gave it away, so nobody missed an answer.
  assert.equal((await l.block())!.later, undefined);
});

for (const [name, change] of [
  [
    "its workflow",
    (l: Planned) =>
      l.w.post("workflows", {
        ...{ type: "save", workflow: { ...l.w.workflow, on: false } },
      }),
  ],
  [
    "a Chief of Staff",
    (l: Planned) => l.w.post("bots", { type: "delete", id: leadBot }),
  ],
] as const)
  test(`Without ${name}, the question stays with the owner`, async (t) => {
    const l = await waiting(t);
    await goes(l.w, 100);
    assert.equal((await change(l)).status, 200);
    await goes(l.w, 200);
    assert.equal((await l.block())!.later, undefined);
    assert.equal(looks(l.w).length, 0);
  });

test("The agent of a task from outside stays with the owner", async (t) => {
  const l = await waiting(t);
  await goes(l.w, 230);
  outsideIn(l.w);
  await goes(l.w, 260);
  assert.equal((await l.block())!.later, undefined);
  assert.equal(looks(l.w).length, 0);
  assert.equal(await at(l), "asks");
});

test("When nobody can read who wrote the task, the Chief of Staff looks once somebody can", async (t) => {
  const l = await waiting(t);
  await goes(l.w, 230);
  const texts = outsideIn(l.w);
  texts.all = Error("private");
  await goes(l.w, 20);
  assert.equal(looks(l.w).length, 0);
  assert.equal(await at(l), "asks");
  texts.all = "inside";
  await goes(l.w, 1);
  await l.look();
  assert.equal(looks(l.w).length, 1);
});

test("Ducky rarely asks again who wrote the task of a stopped agent", async (t) => {
  const l = await planned(t, { by: "later" });
  const texts = outsideIn(l.w);
  l.stops();
  await l.look();
  await goes(l.w, 1);
  const { reads } = texts;
  for (let n = 0; n < 10; n++) await goes(l.w, 1);
  assert.equal(texts.reads, reads);
  assert.equal((await l.block())?.later, undefined);
});

for (const by of ["later", "lead"] as const)
  test(`After a restore with "${by}", the time of a question is over without anybody`, async (t) => {
    const l = await waiting(t);
    const { w } = l;
    const copy = "before-0.1.0.sqlite";
    backUp(w.dbPath, copy);
    await w.restart(() => void restore(w.dbPath, copy));
    // A restore gives the choice back to the owner.
    await setAnswerer(w, by);
    await w.post("plans", { type: "pause", paused: false });
    await w.observe();
    assert.equal(openBlock(await w.run())?.block.later, undefined);
    await goes(w, 300);
    assert.equal(looks(w).length, 0);
    assert.deepEqual(sent(l), []);
    assert.equal(await at(l), "asks");
  });

test("The work of the owner goes on during the wait", async (t) => {
  const l = await waiting(t);
  const { w } = l;
  memory.commit(join(w.trees, l.id), "Work of the owner");
  await l.look();
  assert.equal(await at(l), undefined);
  await goes(w, 260);
  assert.equal(looks(w).length, 0);
});
