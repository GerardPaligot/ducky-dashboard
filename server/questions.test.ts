import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { kindOf, refused, studio, type Studio } from "./designs.fixture.ts";
import { backUp, restore } from "./storage/backups.ts";
import {
  answer,
  ask,
  asks,
  go,
  looking,
  looks,
  planned,
  asMyTeam,
  setAnswerer,
  type Planned,
} from "./unblock.fixture.ts";
import { teamId } from "../shared/schema/team.ts";
import { setMerger } from "./final.fixture.ts";
import { lead } from "./workflows.fixture.ts";

// The Architect of a task that ended its turn with a question, and wrote no design.
async function designing(
  t: TestContext,
  {
    by = "lead",
    tool,
  }: {
    by?: "you" | "lead";
    tool?: OrchestratorId;
  } = {},
) {
  const s = await studio(t, {
    tool,
    settings: { openPR: true, final: lead, review: undefined },
  });
  if (by === "lead") await setAnswerer(s, by);
  await s.start();
  const look = async () => {
    // The conversation of the task starts first, then it gets the question.
    await s.observe();
    await s.observe();
  };
  await look();
  const architect = s.agent(s.ids.design);
  return Object.assign(s, {
    ...{ architect, look },
    async stops(text = "Which list must it change?") {
      s.state.answers[architect] = text;
      s.rest();
      // GitHub needs no time for a design, but its tool can write its words late.
      s.pass(3);
      await look();
    },
    toArchitect: () =>
      s.state.sent.filter((m) => m.id === architect).map((m) => m.prompt),
    shownState: async () => (await s.detail()).design.state,
    async reply(...answers: string[]) {
      const [{ blocks }] = await s.shown();
      const block = blocks!.at(-1)!.id;
      return s.post("workflows", {
        ...{ type: "answer", id: s.ids.build, block, answers },
      });
    },
  });
}

const asked = async (...given: Parameters<typeof designing>) => {
  const s = await designing(...given);
  await s.stops();
  return s;
};

const newsOf = async (s: Studio, kind: string) =>
  (await s.news()).filter((k) => k === kind).length;

for (const tool of ["paseo", "orca"] as const)
  test(`The Chief of Staff answers the Architect in ${tool}, who goes on with the design`, async (t) => {
    const s = await asked(t, { tool });
    assert.equal(looks(s).length, 1);
    assert.deepEqual(await s.shownState(), { kind: "working", looked: true });
    // What it reads names the work and the words of the Architect.
    const { body } = await ask(s);
    assert.equal(body.blockedStep.name, "Write the design");
    assert.equal(body.agentSaid, "Which list must it change?");
    assert.equal(body.worktreeOfTheAgent, s.tree);
    await answer(s);
    await s.look();
    const [message, ...more] = s.toArchitect();
    assert.deepEqual(more, []);
    assert.match(message, /^The Chief of Staff of this project answers/);
    assert.match(message, /\n> Run them again\./);
    assert.match(message, /Go on with the design where you stopped/);
    // It writes again, in the same conversation, and nobody else started.
    assert.deepEqual(await s.shownState(), { kind: "working" });
    assert.equal(s.state.started.length, 1);
    assert.equal(await newsOf(s, "workflow-asks"), 0);
    s.write("# Plan\n\nThe short list.\n");
    s.rest();
    s.pass(3);
    await s.look();
    assert.equal(await kindOf(s), "review");
    s.pass(600);
    await s.look();
    assert.equal(s.builds().length, 0);
    assert.equal(looks(s).length, 1);
    // What happened before the code stays with the design of the task.
    const [{ blocks }] = await s.shown();
    assert.deepEqual(
      blocks!.map((b) => [b.step, b.events.map((e) => e.kind)]),
      [["design", ["sent", "over"]]],
    );
    assert.equal((await s.approve()).status, 200);
    assert.equal(s.builds().length, 1);
  });

test("The question of the Architect reaches the owner only when it is theirs", async (t) => {
  const s = await asked(t);
  await answer(s, go, asks);
  await s.look();
  await s.look();
  assert.deepEqual(s.toArchitect(), []);
  assert.deepEqual(await s.shownState(), {
    ...{ kind: "missing", asks: true, reason: asks.question },
  });
  assert.equal(await newsOf(s, "workflow-asks"), 1);
  assert.equal(await newsOf(s, "design-ready"), 0);
  assert.equal((await s.reply(go.message, "Forget them.")).status, 200);
  // Another page still shows the question.
  assert.equal((await s.reply(go.message, "Keep them.")).status, 409);
  await s.look();
  const [message, ...more] = s.toArchitect();
  assert.deepEqual(more, []);
  assert.match(message, /^The owner answers/);
  assert.match(message, /1\. Can the agent run the tests again\?/);
  assert.match(message, /> Forget them\./);
  assert.equal(await kindOf(s), "working");
  assert.equal(await newsOf(s, "workflow-asks"), 1);
});

test("Without the Chief of Staff, the Architect waits for the owner as before", async (t) => {
  const s = await designing(t, { by: "you" });
  s.rest();
  assert.equal(await kindOf(s), "missing");
  await s.stops();
  assert.equal(looks(s).length, 0);
  assert.equal(await kindOf(s), "missing");
  assert.equal(((await s.shownState()) as { asks?: true }).asks, undefined);
  assert.equal(await newsOf(s, "design-ready"), 1);
  assert.deepEqual(s.toArchitect(), []);
});

test("The design counts as one step, and the third question comes to the owner", async (t) => {
  const s = await asked(t);
  for (const n of [2, 3]) {
    await answer(s);
    await s.look();
    await s.stops(`Question ${n}?`);
  }
  assert.equal(looks(s).length, 3);
  assert.equal((await ask(s)).body.earlierAnswers.length, 2);
  await answer(s);
  await s.look();
  assert.equal(s.toArchitect().length, 2);
  const state = await s.shownState();
  assert.ok(state.kind === "missing" && state.asks);
  assert.match(state.reason, /already answered this agent 2 times/);
  assert.equal(await newsOf(s, "workflow-asks"), 1);
});

test("No answer reaches the Architect once the project says You", async (t) => {
  const s = await asked(t);
  await setAnswerer(s, "you");
  assert.equal((await ask(s, go)).status, 401);
  s.end(s.agent(looks(s)[0].requestId));
  await s.look();
  assert.deepEqual(s.toArchitect(), []);
  assert.equal(await kindOf(s), "missing");
});

test("No answer reaches the Architect once the owner stops the design", async (t) => {
  const s = await asked(t);
  await answer(s);
  assert.equal((await s.send({ type: "stop", id: s.ids.design })).status, 200);
  await s.observe();
  assert.deepEqual(s.toArchitect(), []);
});

test("A design that is approved or stopped starts no look any more", async (t) => {
  const s = await designing(t);
  s.state.answers[s.architect] = "Which list?";
  s.rest();
  s.pass(3);
  assert.equal((await s.send({ type: "stop", id: s.ids.design })).status, 200);
  await s.look();
  assert.equal(looks(s).length, 0);
});

test("A restart never sends the answer to the Architect twice", async (t) => {
  const s = await asked(t);
  await answer(s);
  await s.restart();
  await Promise.all([s.observe(), s.observe()]);
  await s.restart();
  await s.look();
  assert.equal(s.toArchitect().length, 1);
  assert.equal(looks(s).length, 1);
});

test("After a restore, the owner reads what the Architect asked", async (t) => {
  const s = await asked(t);
  await answer(s);
  const copy = "copy.sqlite";
  backUp(s.dbPath, copy);
  await s.look();
  assert.equal(s.toArchitect().length, 1);
  s.rest();
  s.pass(3);
  await s.restart(() => void restore(s.dbPath, copy));
  await s.look();
  assert.equal(s.toArchitect().length, 1);
  assert.equal(looks(s).length, 1);
  const state = await s.shownState();
  assert.ok(state.kind === "missing" && state.asks);
  assert.match(state.reason, /restored from a copy.*Read what it wrote first/);
});

test("Ducky waits until the last words of the Architect are there", async (t) => {
  const s = await designing(t);
  s.state.answers[s.architect] = "I read the";
  s.rest();
  await s.look();
  assert.deepEqual(await s.shownState(), {
    kind: "working",
    note: "Ducky reads the last answer of the designer.",
  });
  await s.stops("Which list?");
  assert.equal((await ask(s)).body.agentSaid, "Which list?");
});

test("An Architect that says nothing leaves the choice to the owner", async (t) => {
  const s = await designing(t);
  await s.stops(" ");
  assert.equal(looks(s).length, 0);
  assert.equal(await kindOf(s), "missing");
  assert.equal(await newsOf(s, "design-ready"), 1);
});

test("Ducky never starts the Architect again by itself", async (t) => {
  const s = await designing(t, { by: "you" });
  await setMerger(s, "lead");
  await s.stops();
  assert.deepEqual(s.toArchitect(), []);
  assert.equal(await kindOf(s), "missing");
});

test("A design that the owner stops while Ducky reads a question keeps none", async (t) => {
  const s = await designing(t);
  let say = (_: string) => {};
  s.state.answers[s.architect] = new Promise((done) => (say = done));
  s.rest();
  s.pass(3);
  const looked = s.look();
  while (!s.state.answered.includes(s.architect))
    await new Promise((done) => setTimeout(done, 5));
  await s.send({ type: "stop", id: s.ids.design });
  say("Which list?");
  await looked;
  assert.equal((await s.detail()).design.blocks, undefined);
  assert.equal(looks(s).length, 0);
});

// An agent of the code that asks inside its turn.
async function inside(t: TestContext, by: "you" | "lead" = "lead") {
  const l = await planned(t, { by });
  const waits = async (...questions: string[]) => {
    l.w.asks(l.author, questions);
    await l.look();
  };
  return Object.assign(l, { waits });
}

const noteOf = async (l: Planned) => (await l.at())[2];

test("The Chief of Staff answers a question inside a turn, where the agent waits", async (t) => {
  const l = await inside(t);
  const { w } = l;
  // The one that waits gives its place to the one that answers.
  await w.limit({ type: "mac", running: 1 });
  await l.waits("Which colour?", "Which size?");
  assert.equal(looks(w).length, 1);
  assert.deepEqual(await l.at(), ["looking", "waiting code", ""]);
  assert.deepEqual((await ask(w)).body.questions, [
    "Which colour?",
    "Which size?",
  ]);
  // Each question of the tool needs its own answer.
  refused(await ask(w, go), 400, /asked 2 questions/);
  const colour = { ...go, question: "Which colour?", message: "Red." };
  await answer(w, colour, { ...go, message: "Small." });
  await l.look();
  assert.equal(w.state.sent.length, 0);
  const [{ asked, answers, id }, ...more] = w.state.replies;
  assert.deepEqual([id, asked, more], [l.author, "ask-1", []]);
  assert.match(answers[0], /^The Chief of Staff .*\n> Red\.\n.*no permission/);
  assert.match(answers[1], /\n> Small\.\n/);
  // It took the answers and works on, so nothing waits any more.
  assert.deepEqual(await l.at(), [undefined, "waiting code", ""]);
  // The owner got nothing, not even that an agent waits.
  assert.deepEqual((await w.news()).slice(-1), ["plan-started"]);
  await w.restart();
  await l.look();
  assert.equal(w.state.replies.length, 1);
});

test("The owner answers their part of a question inside a turn", async (t) => {
  const l = await inside(t);
  const { w } = l;
  await l.waits("Which colour?", "Which photos?");
  await answer(w, go, asks);
  await l.look();
  assert.deepEqual(w.state.replies, []);
  assert.equal((await w.news()).filter((k) => k === "workflow-asks").length, 1);
  assert.equal((await w.news()).includes("agent-waiting"), false);
  assert.equal(await l.reply("Red.", "The old ones."), 200);
  await l.look();
  const [{ answers }] = w.state.replies;
  assert.match(answers[0], /^The owner answers your question:\n> Red\./);
  assert.match(answers[1], /\n> The old ones\./);
});

for (const [name, waiting, says] of [
  [
    "a permission",
    undefined,
    /^The agent waits for a permission\. Answer it in Paseo/,
  ],
  [
    "a question that Ducky cannot answer",
    "unreadable",
    /^The agent has a question\. Answer it in Paseo/,
  ],
  [
    "something that Paseo does not say",
    Error("private"),
    /^Ducky could not read what the agent waits for/,
  ],
] as const)
  test(`Inside a turn, ${name} stays with the owner`, async (t) => {
    const l = await inside(t);
    const { w } = l;
    if (waiting) w.state.asking[l.author] = waiting;
    w.set(l.author, { status: "waiting" });
    await l.look();
    await l.look();
    assert.equal(looks(w).length, 0);
    assert.match((await noteOf(l))!, says);
    assert.deepEqual(w.state.replies, []);
    assert.equal(
      (await w.news()).filter((k) => k === "agent-waiting").length,
      1,
    );
  });

test("Too many questions inside a turn wait for the owner in the tool", async (t) => {
  const l = await inside(t);
  await l.waits(...Array.from({ length: 11 }, (_, i) => `Question ${i}?`));
  assert.equal(looks(l.w).length, 0);
  assert.match((await noteOf(l))!, /has a question\. Answer it in Paseo/);
});

test("Orca cannot tell a question from a permission, so the task says where to answer", async (t) => {
  const s = await designing(t, { tool: "orca" });
  s.set(s.architect, { status: "waiting" });
  await s.look();
  assert.equal(looks(s).length, 0);
  const state = await s.shownState();
  assert.ok(state.kind === "working");
  assert.match(state.note!, /answer or a permission\. Answer it in Orca/);
  assert.equal(await newsOf(s, "agent-waiting"), 1);
});

test("The Architect gets an answer inside its turn too", async (t) => {
  const s = await designing(t);
  s.asks(s.architect, ["Which list?"]);
  await s.look();
  assert.equal(looks(s).length, 1);
  await answer(s);
  await s.look();
  assert.equal(s.state.replies.length, 1);
  assert.deepEqual(await s.shownState(), { kind: "working" });
});

test("With You, a question inside a turn waits in its tool", async (t) => {
  const l = await inside(t, "you");
  await l.waits("Which colour?");
  assert.equal(looks(l.w).length, 0);
  assert.match((await noteOf(l))!, /has a question\. Answer it in Paseo/);
  assert.equal((await l.w.news()).at(-1), "agent-waiting");
});

test("A question that the owner answered in Paseo gets no other answer", async (t) => {
  const l = await inside(t);
  const { w } = l;
  await l.waits("Which colour?");
  await answer(w);
  // The next question has the same words.
  w.asks(l.author, ["Which colour?"], "ask-2");
  await l.look();
  assert.deepEqual(w.state.replies, []);
  assert.equal(looks(w).length, 2);
});

test("An agent that does not take an answer comes to the owner", async (t) => {
  const l = await inside(t);
  const { w } = l;
  w.state.deaf = true;
  await l.waits("Which colour?");
  await answer(w);
  await l.look();
  assert.equal(w.state.replies.length, 1);
  assert.equal((await l.at())[0], "sent");
  w.pass(6);
  await l.look();
  const [state, , reason] = await l.at();
  assert.equal(state, "asks");
  assert.match(reason!, /did not take this answer\. Answer it in Paseo/);
  assert.equal(w.state.replies.length, 1);
  // The owner sends it again.
  w.state.deaf = false;
  assert.equal(await l.reply(), 200);
  await l.look();
  assert.equal(w.state.replies.length, 2);
  assert.equal((await l.at())[0], undefined);
});

test("One message has the answers of the Chief of Staff and of the owner", async (t) => {
  const l = await looking(t);
  const { w } = l;
  const second = {
    ...asks,
    question: "Can it cost money?",
    because: "cost",
  } as const;
  await answer(w, go, asks, second);
  await l.look();
  const [state, , reason] = await l.at();
  assert.equal(state, "asks");
  assert.match(reason!, /^2 questions wait for you/);
  // A page from before the last answer cannot send its texts.
  assert.equal(await l.reply("One.", "Two."), 409);
  assert.equal(await l.reply(go.message, asks.message, "No."), 200);
  await l.look();
  const [{ prompt }, ...more] = w.state.sent;
  assert.deepEqual(more, []);
  for (const text of [
    "1. Can the agent run the tests again?",
    "2. Can the app forget the old photos?",
    "> Keep the old photos.",
    "3. Can it cost money?",
    "> No.",
  ])
    assert.ok(prompt.includes(text), text);
  const sent = (await l.block())!.events[0];
  assert.deepEqual(sent.kind === "sent" && sent.answers, [
    ...[go.message, asks.message, "No."],
  ]);
});

test("When no question is for the owner, the agent gets all the answers at once", async (t) => {
  const l = await looking(t);
  const { w } = l;
  await answer(w, go, { ...go, question: "Which name?", message: "Short." });
  await l.look();
  assert.equal(w.state.sent.length, 1);
  assert.match(w.state.sent[0].prompt, /2\. Which name\?\n> Short\./);
  assert.equal((await w.news()).includes("workflow-asks"), false);
});

test("A change in My team counts at once where the project has no choice of its own", async (t) => {
  const l = await planned(t, { by: "you" });
  const { w } = l;
  await asMyTeam(w);
  l.stops();
  await l.look();
  assert.equal(looks(w).length, 0);
  await setAnswerer(w, "lead", teamId);
  await l.look();
  assert.equal(looks(w).length, 1);
  // No answer goes out after this, also when it is already written.
  await answer(w);
  await setAnswerer(w, "you", teamId);
  await l.look();
  assert.equal(w.state.sent.length, 0);
  assert.equal((await l.at())[0], "asks");
});

test("The choice of a project stays when My team changes, until it does as My team again", async (t) => {
  const l = await planned(t, { by: "you" });
  const { w } = l;
  await asMyTeam(w);
  await setAnswerer(w, "you");
  await setAnswerer(w, "lead", teamId);
  l.stops();
  await l.look();
  assert.equal(looks(w).length, 0);
  await setAnswerer(w, "team");
  await l.look();
  assert.equal(looks(w).length, 1);
  await setAnswerer(w, "lead");
  await setAnswerer(w, "you", teamId);
  await answer(w);
  await l.look();
  assert.equal(w.state.sent.length, 1);
});

test("A project without a Chief of Staff stays with the owner, also when My team says otherwise", async (t) => {
  const l = await planned(t, { by: "you" });
  const { w } = l;
  await asMyTeam(w);
  await setAnswerer(w, "lead", teamId);
  const { bots } = await w.read();
  for (const { id, kind } of bots!)
    if (kind === "chief") await w.post("bots", { type: "delete", id });
  l.stops();
  await l.look();
  assert.equal(looks(w).length, 0);
  const own = { type: "answering", sourceId: w.root, by: "lead" };
  refused(await w.post("workflows", own), 409, /no Chief of Staff/);
});

test("A choice of My team is not saved for a project that the page did not name", async (t) => {
  const l = await planned(t, { by: "you" });
  const { w } = l;
  await asMyTeam(w);
  const lead = { type: "answering", sourceId: teamId, by: "lead" };
  const save = (named?: string[]) => w.post("workflows", { ...lead, named });
  for (const named of [undefined, []])
    refused(await save(named), 409, /would now answer in \w+ too/);
  l.stops();
  await l.look();
  assert.equal(looks(w).length, 0);
  // Nobody answers there while its workflow is off.
  const turn = (on: boolean) =>
    w.post("workflows", { type: "save", workflow: { ...w.workflow, on } });
  assert.equal((await turn(false)).status, 200);
  assert.equal((await save([])).status, 200);
  await setAnswerer(w, "you", teamId);
  assert.equal((await turn(true)).status, 200);
  // Its own choice keeps it as it is, so it needs no name.
  await setAnswerer(w, "you");
  assert.equal((await save([])).status, 200);
  await setAnswerer(w, "team");
  assert.equal((await save([w.root])).status, 200);
});

test("A project without a team is on the owner, whatever a team says", async (t) => {
  const l = await planned(t, { by: "you" });
  const { w } = l;
  const same = { type: "answering", sourceId: w.root, by: "team" };
  refused(await w.post("workflows", same), 409, /follows no team/);
  // Nothing to name, because no project follows.
  const lead = { type: "answering", sourceId: teamId, by: "lead", named: [] };
  assert.equal((await w.post("workflows", lead)).status, 200);
  l.stops();
  await l.look();
  assert.equal(looks(w).length, 0);
});

test("A permission after an answered question is news for the owner", async (t) => {
  const l = await inside(t);
  const { w } = l;
  await l.waits("Which colour?");
  await answer(w);
  await l.look();
  assert.equal(w.state.replies.length, 1);
  await l.look();
  assert.deepEqual(
    (await l.block())!.events.map((e) => e.kind),
    ["sent", "over"],
  );
  // The same turn goes on, and then needs a permission.
  w.set(l.author, { status: "waiting" });
  await l.look();
  assert.match((await noteOf(l))!, /waits for a permission/);
  assert.equal((await w.news()).at(-1), "agent-waiting");
  const [agent] = (await w.read()).agents.filter((a) => a.id === l.author);
  assert.equal(agent.progress!.kind, "answer");
});

test("A question that the owner answered in Paseo is over while the agent still works", async (t) => {
  const l = await inside(t);
  const { w } = l;
  await l.waits("Which photos?");
  await answer(w, asks);
  await l.look();
  assert.equal((await l.at())[0], "asks");
  const [agent] = (await w.read()).agents.filter((a) => a.id === l.author);
  assert.equal(agent.progress!.kind, "followed");
  w.set(l.author, { status: "running" });
  await l.look();
  assert.deepEqual(await l.at(), [undefined, "waiting code", ""]);
  assert.deepEqual(
    (await l.block())!.events.map((e) => ("how" in e ? e.how : e.kind)),
    ["changed"],
  );
  assert.deepEqual(w.state.replies, []);
});

test("The same for a question of the Architect", async (t) => {
  const s = await designing(t);
  s.asks(s.architect, ["Which photos?"]);
  await s.look();
  await answer(s, asks);
  await s.look();
  assert.equal(await kindOf(s), "missing");
  s.set(s.architect, { status: "running" });
  await s.look();
  assert.deepEqual(await s.shownState(), { kind: "working" });
});

test("A question stays open while its tool says nothing", async (t) => {
  const l = await inside(t);
  const { w } = l;
  await l.waits("Which photos?");
  await answer(w, asks);
  await l.look();
  w.state.asking[l.author] = Error("private");
  await l.look();
  assert.equal((await l.at())[0], "asks");
  w.state.down = ["paseo"];
  await l.look();
  assert.equal((await l.at())[0], "asks");
});

test("The answers of the Chief of Staff keep its name in the message of the owner", async (t) => {
  const l = await looking(t);
  await answer(l.w, go, asks, { ...go, question: "Which name?" });
  await l.look();
  assert.equal(await l.reply(go.message, asks.message, "Short."), 200);
  await l.look();
  const [{ prompt }] = l.w.state.sent;
  const marks = prompt
    .split("\n")
    .filter((line) => /^> (\d\.|\(The Chief of Staff)/.test(line));
  // The owner changed the last one, and the second one was theirs.
  assert.deepEqual(marks, [
    "> 1. Can the agent run the tests again?",
    "> (The Chief of Staff answers this one, and not the owner.)",
    "> 2. Can the app forget the old photos?",
    "> 3. Which name?",
  ]);
});

test("An answered design needs a release that knows its questions", async (t) => {
  const s = await designing(t);
  // Only what the question stores counts.
  s.sql("PRAGMA user_version = 22");
  await s.stops();
  assert.equal(s.version(), 23);
});

// The questions to the tools in ten checks: how a turn ended, and the lists of agents.
async function costOf(s: Studio) {
  const before = { ...s.state.calls };
  for (let i = 0; i < 10; i++) {
    s.pass(1);
    await s.observe();
  }
  const { completed, inventory } = s.state.calls;
  return [completed - before.completed, inventory - before.inventory];
}

// Each check has one list for each of the two tools for the page, and one for the approvals,
// which see a file that somebody changes. The questions of a designer add none.
const least = [0, 40];

test("A design that waits for the owner costs no question to its tool", async (t) => {
  const s = await designing(t);
  await s.post("workflows", { type: "approving", sourceId: s.root, by: "you" });
  s.write("# Plan\n\nThe short list.\n");
  s.rest();
  s.pass(3);
  await s.look();
  assert.equal(await kindOf(s), "review");
  assert.deepEqual(await costOf(s), least);
  // Its designer works again, and has a question.
  s.asks(s.architect, ["Which list?"]);
  await s.look();
  await s.look();
  assert.equal(looks(s).length, 1);
});

test("With You, a design without a file costs no question to its tool", async (t) => {
  const s = await designing(t, { by: "you" });
  await s.stops();
  assert.equal(await kindOf(s), "missing");
  assert.deepEqual(await costOf(s), least);
});

test("The answer of the owner still reaches the Architect after a change to You", async (t) => {
  const s = await asked(t);
  await answer(s, asks);
  await s.look();
  await setAnswerer(s, "you");
  await s.look();
  assert.equal((await s.reply("Keep them.")).status, 200);
  await s.look();
  assert.equal(s.toArchitect().length, 1);
});

test("An agent that its tool does not list for a moment did not take the answer", async (t) => {
  const l = await inside(t);
  const { w } = l;
  w.state.deaf = true;
  await l.waits("Which colour?");
  await answer(w);
  await l.look();
  const { agents } = w.state;
  w.state.agents = agents.filter((a) => a.id !== l.author);
  await l.look();
  assert.equal((await l.at())[0], "sent");
  w.state.agents = agents;
  await l.look();
  assert.equal((await l.at())[0], "sent");
});

test("Inside a turn too, each answer names who gave it", async (t) => {
  const l = await inside(t);
  await l.waits("Which colour?", "Which photos?");
  await answer(l.w, go, asks);
  await l.look();
  assert.equal(await l.reply(go.message, asks.message), 200);
  await l.look();
  const [{ answers }] = l.w.state.replies;
  assert.match(answers[0], /^The Chief of Staff of this project answers/);
  assert.match(answers[1], /^The owner answers your question/);
});

test("Each check asks once for what an agent waits", async (t) => {
  const l = await inside(t);
  const { w } = l;
  w.set(l.author, { status: "waiting" });
  await l.look();
  const before = w.state.calls.asking;
  for (let i = 0; i < 5; i++) {
    w.pass(1);
    await w.observe();
  }
  assert.equal(w.state.calls.asking - before, 5);
});
