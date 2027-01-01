import "../testing/setup.ts";
import {
  after,
  leadBot,
  leadWorld,
  step,
  task,
  type LeadWorld,
} from "./roadmaps.fixture.ts";
import { uuid, unfilled } from "./workflows.fixture.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { pausedNote } from "../shared/plans.ts";

const nothingStarted = (l: LeadWorld) =>
  assert.deepEqual([l.started(), l.w.state.sent], [[], []]);

const reasonOf = async (l: LeadWorld, n: number) => {
  const { state } = await l.step(n);
  return "reason" in state ? state.reason : undefined;
};

const noteOf = async (l: LeadWorld, n: number) => {
  const { state } = await l.step(n);
  return "note" in state ? state.note : undefined;
};

const newsOf = async (l: LeadWorld, kind: string) =>
  (await l.w.news()).filter((k) => k === kind).length;

// Replaces what the owner sees with these changes.
async function edit(l: LeadWorld, change: (steps: any[]) => any[]) {
  const { id, version, steps } = (await l.proposed())!;
  return l.send({
    ...{ type: "edit", id, version, message: true },
    steps: change(
      steps.map(({ key, botId, direction, after }) => ({
        ...{ key, botId, direction, after },
      })),
    ),
  });
}

test("Ducky refuses a plan that cannot work, and says everything that is wrong", async (t) => {
  const l = await leadWorld(t);
  l.tasks.get(task(3))!.completed = true;
  await l.busy(4);
  assert.deepEqual(
    await l.problems([
      { ...step(1), botId: uuid(99) },
      { ...step(2), botId: uuid(2) },
    ]),
    [
      "step-1: This teammate is not in the project.",
      "step-2: “Reviewer” cannot be planned from a task.",
    ],
  );
  assert.deepEqual(await l.problems([step(9), step(3), step(4)]), [
    "step-9: This issue is not on GitHub.",
    "step-3: Its task is already done.",
    "step-4: An agent already works on this task: “Work”.",
  ]);
  // Its lead gives no work to itself.
  assert.match((await l.problems([step(1, { botId: leadBot })]))[0], /planned/);
  assert.equal(await l.proposed(), undefined);
  assert.equal(await newsOf(l, "roadmap-proposed"), 0);
});

test("Ducky refuses waits that never end", async (t) => {
  const l = await leadWorld(t);
  assert.deepEqual(
    await l.problems([
      step(1, { after: after("step-3") }),
      step(2, { after: after("step-1") }),
      step(3, { after: after("step-2") }),
    ]),
    [
      "step-1: These steps wait for each other: step-1 → step-3 → step-2 → step-1.",
    ],
  );
  assert.deepEqual(
    await l.problems([
      step(1, { after: after("step-1") }),
      step(2, { after: after("step-8") }),
    ]),
    [
      "step-1: It waits for itself.",
      "step-2: It waits for “step-8”, which is not a step of the plan.",
    ],
  );
  assert.deepEqual(
    await l.problems([step(1), step(1), { ...step(2), taskId: task(1) }]),
    [
      "step-1: Two steps have this key.",
      "step-2: “step-1” already writes the code of this task.",
      "step-2: “step-1” already writes the code of this task.",
    ],
  );
  assert.equal(await l.proposed(), undefined);
});

test("A step cannot wait for the merge that closes its own issue", async (t) => {
  const l = await leadWorld(t);
  const critic = { ...l.bot, id: uuid(21), name: "Critic", kind: "challenger" };
  await l.ok("bots", { type: "save", bots: [critic] });
  const second = (waits: object[]) =>
    step(1, { key: "critic", botId: critic.id, after: waits });
  const problem =
    "critic: The merge of “step-1” closes this issue, so this step could not start. Wait for the end of its agent instead.";
  assert.deepEqual(await l.problems([step(1), second(after("step-1"))]), [
    problem,
  ]);
  // Also through a step for another task.
  assert.deepEqual(
    await l.problems([
      step(1),
      step(2, { after: after("step-1") }),
      second(after(["step-2", "finished"])),
    ]),
    [problem],
  );
  const { status, body } = await l.propose([
    step(1),
    second(after(["step-1", "finished"])),
  ]);
  assert.equal(status, 200, JSON.stringify(body));
});

test("A plan that Ducky cannot read comes back with how to write it", async (t) => {
  const l = await leadWorld(t);
  for (const steps of [[], [{ ...step(1), approve: true }]]) {
    const { status, body } = await l.propose(steps);
    assert.equal(status, 400);
    assert.ok(body.problems.length && body.how.step.after);
  }
  assert.equal(await l.proposed(), undefined);
});

test("The owner reads a plan before anything starts, and hears of it once", async (t) => {
  const l = await leadWorld(t);
  const { status } = await l.propose([
    // Sent in another order than they start.
    step(2, { after: after("step-1"), direction: "Keep it small." }),
    step(1),
  ]);
  assert.equal(status, 200);
  await l.look();
  nothingStarted(l);
  const shown = (await l.proposed())!;
  assert.deepEqual(
    shown.steps.map((s) => [s.key, s.title, s.changes, s.problem]),
    [
      ["step-1", "Issue 1", [], undefined],
      ["step-2", "Issue 2", [], undefined],
    ],
  );
  assert.equal(await newsOf(l, "roadmap-proposed"), 1);
  const { body } = await l.w.get(`roadmaps/${shown.id}/prompts`);
  assert.equal(body.version, shown.version);
  assert.match(body.steps[1].prompts[0].prompt, /Keep it small\./);
  // An approved launch also holds what the page has no use for.
  assert.ok(!("launch" in shown.steps[0]));
});

test("The prompt that starts is the one that the owner could read", async (t) => {
  const l = await leadWorld(t);
  await l.propose([step(1, { direction: "Keep it small." })]);
  const { id } = (await l.proposed())!;
  const { body } = await l.w.get(`roadmaps/${id}/prompts`);
  assert.equal((await l.approve()).status, 200);
  await l.look();
  assert.equal(
    unfilled(l.w.state.started[0].prompt),
    body.steps[0].prompts[0].prompt,
  );
});

test("The owner changes a plan without the conversation", async (t) => {
  const l = await leadWorld(t);
  const second = { ...l.w.bots[0], id: uuid(7), name: "Second" };
  await l.ok("bots", { type: "save", bots: [second] });
  await l.propose([
    step(1),
    step(2, { after: after("step-1") }),
    step(3, { after: after("step-2") }),
  ]);
  const before = (await l.proposed())!;
  // What waited for the removed step says so, or the plan would lose an order.
  const lost = await edit(l, (steps) =>
    steps.filter((s) => s.key !== "step-2"),
  );
  assert.equal(lost.status, 409);
  assert.match(lost.body.error, /^“Issue 3”: It waits for “step-2”/);
  const loop = await edit(l, ([one, ...rest]) => [
    { ...one, after: after("step-3") },
    ...rest,
  ]);
  assert.match(loop.body.error, /wait for each other/);

  const answer = await edit(l, ([one, , three]) => [
    { ...one, botId: second.id, direction: "Start with the tests." },
    { ...three, after: after("step-1") },
  ]);
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  const now = (await l.proposed())!;
  assert.deepEqual(
    now.steps.map((s) => [s.key, s.botId, s.changes]),
    [
      ["step-1", second.id, []],
      ["step-3", uuid(1), []],
    ],
  );
  // Another page still shows the earlier version.
  const { id, version } = before;
  assert.equal((await l.send({ type: "approve", id, version })).status, 409);
  nothingStarted(l);
  assert.equal((await l.approve()).status, 200);
  await l.look();
  assert.equal(await l.states(), "1 working, 3 waiting");
  assert.match(l.w.state.started[0].prompt, /Start with the tests\./);
});

test("A change of a task or of a teammate must be seen before the approval", async (t) => {
  const l = await leadWorld(t);
  await l.propose([step(1), step(2)]);
  const changes = async () =>
    (await l.proposed())!.steps.map((s) => s.changes.join(" "));
  l.tasks.get(task(1))!.digest = "second";
  assert.equal((await l.approve()).status, 409);
  assert.deepEqual(await changes(), ["Its task changed.", ""]);
  nothingStarted(l);
  await l.ok("bots", {
    type: "save",
    bots: [{ ...l.w.bots[0], instructions: "Be long." }],
  });
  assert.equal((await l.approve()).status, 409);
  assert.deepEqual(await changes(), [
    "Its task changed. Bot 1 changed.",
    "Bot 1 changed.",
  ]);
  // The card is right without a click too.
  l.tasks.get(task(2))!.completed = true;
  l.w.pass(6);
  await l.w.observe();
  const [, second] = (await l.proposed())!.steps;
  assert.equal(second.problem, "Its task is already done.");
  const refused = await l.approve();
  assert.deepEqual(
    [refused.status, refused.body.error],
    [409, "“Issue 2”: Its task is already done."],
  );
  nothingStarted(l);
  l.tasks.get(task(2))!.completed = false;
  l.w.pass(6);
  await l.w.observe();
  assert.equal((await l.approve()).status, 200);
});

test("The owner sees when another kind of teammate changes what a step does", async (t) => {
  const l = await leadWorld(t);
  await l.propose([step(1)]);
  await l.ok("bots", {
    type: "save",
    bots: [{ ...l.w.bots[0], kind: "simplifier" }],
  });
  assert.equal((await l.approve()).status, 409);
  const [shown] = (await l.proposed())!.steps;
  assert.deepEqual(shown.changes, ["Bot 1 changed."]);
  nothingStarted(l);
  assert.equal((await l.approve()).status, 200);
});

test("Two clicks and two devices start each step once", async (t) => {
  const l = await leadWorld(t);
  await l.propose([step(1), step(2)]);
  const { id, version } = (await l.proposed())!;
  const click = () => l.send({ type: "approve", id, version });
  const all = await Promise.all([click(), click(), click()]);
  assert.deepEqual(
    all.map((a) => a.status),
    [200, 200, 200],
  );
  await Promise.all([l.w.observe(), l.w.observe()]);
  await l.look();
  assert.equal((await click()).status, 200);
  await l.look();
  assert.equal(l.started().length, 2);
  assert.equal(new Set(l.started()).size, 2);
});

test("A refused plan starts nothing, and the lead can read why", async (t) => {
  const l = await leadWorld(t);
  await l.propose([step(1)]);
  const { id, version } = (await l.proposed())!;
  const reason = "Task 2 comes first.";
  const answer = await l.send({ type: "refuse", id, version, reason });
  assert.equal(answer.status, 200);
  assert.equal((await l.send({ type: "approve", id, version })).status, 409);
  await l.look();
  nothingStarted(l);
  const { body } = await l.ask("GET");
  assert.deepEqual(
    [body.proposals[0].state, body.proposals[0].reasonOfTheOwner],
    ["refused", reason],
  );
  // The next one takes its place.
  assert.equal((await l.propose([step(2)])).status, 200);
  assert.equal((await l.proposed())!.state.kind, "proposed");
  assert.equal((await l.w.read()).roadmaps!.length, 1);
});

test("A plan is not approved while something does not answer", async (t) => {
  const l = await leadWorld(t);
  await l.propose([step(1)]);
  l.more.tasksDown = true;
  const answer = await l.approve();
  assert.equal(answer.status, 502);
  assert.match(answer.body.error, /GitHub/);
  l.more.tasksDown = false;
  l.w.state.down = ["orca"];
  assert.equal((await l.approve()).status, 502);
  assert.equal((await l.propose([step(2)])).status, 502);
  l.w.state.down = [];
  await l.look();
  nothingStarted(l);
  assert.equal((await l.proposed())!.steps[0].key, "step-1");
  assert.equal((await l.approve()).status, 200);
});

test("A plan runs in its order, up to the last merge", async (t) => {
  const l = await leadWorld(t);
  await l.run([
    step(1),
    step(2),
    step(3, { after: after("step-1", ["step-2", "finished"]) }),
    step(4, { after: after("step-3") }),
  ]);
  assert.equal(await l.states(), "1 working, 2 working, 3 waiting, 4 waiting");
  await l.say(2, { answer: "finished", result: "Nothing has to change." });
  await l.look();
  assert.equal((await l.step(3)).state.kind, "waiting");
  // This pull request did not exist at the approval.
  await l.write(1);
  const pull = await l.openPull(1);
  await l.look();
  assert.deepEqual((await l.step(1)).state, { kind: "ready" });
  assert.equal((await l.step(1)).pull!.number, 71);
  assert.equal((await l.step(3)).state.kind, "waiting");
  l.merge(pull);
  await l.look();
  assert.deepEqual(
    [(await l.step(1)).state.kind, (await l.step(3)).state.kind],
    ["done", "working"],
  );
  // Its worktree has the merge that it waited for.
  assert.equal(l.started().length, 3);
  await l.finish(3);
  await l.finish(4);
  // Step 2 opened no pull request, and nothing waits for one.
  assert.equal(await l.states(), "1 done, 2 done, 3 done, 4 done");
  assert.equal((await l.approved())!.state.kind, "done");
  assert.equal(l.started().length, 4);
  const { id } = (await l.approved())!;
  assert.equal((await l.send({ type: "dismiss", id })).status, 200);
  assert.deepEqual((await l.w.read()).roadmaps, []);
});

test("A step that fails holds only those that wait for it", async (t) => {
  const l = await leadWorld(t);
  await l.run([
    step(1),
    step(2, { after: after("step-1") }),
    step(3),
    step(4, { after: after("step-3") }),
  ]);
  const { launchId } = await l.step(1);
  l.w.end(l.w.agent(launchId), { status: "failed" });
  await l.finish(3);
  assert.equal(await l.states(), "1 held, 2 waiting, 3 done, 4 working");
  assert.match((await reasonOf(l, 1))!, /failed/);
  assert.equal(await noteOf(l, 2), "“Issue 1” needs you first.");
  assert.equal(await newsOf(l, "roadmap-attention"), 1);

  const { id } = (await l.approved())!;
  const retry = () => l.send({ type: "retry", id, launchId });
  // Two devices.
  const both = await Promise.all([retry(), retry()]);
  assert.deepEqual(both.map((a) => a.status).sort(), [200, 409]);
  await l.look();
  const again = await l.step(1);
  assert.equal(again.state.kind, "working");
  assert.notEqual(again.launchId, launchId);
  assert.equal(l.started().filter((s) => s === again.launchId).length, 1);
  const prompt = l.w.state.started.at(-1)!.prompt;
  assert.ok(!prompt.includes(launchId));
  await l.finish(1);
  assert.equal((await l.step(2)).state.kind, "working");
});

test("A pull request closed without a merge holds its plan until the owner leaves the step out", async (t) => {
  const l = await leadWorld(t);
  await l.run([step(1), step(2, { after: after("step-1") })]);
  await l.write(1);
  const pull = await l.openPull(1);
  await l.look();
  pull.state = "CLOSED";
  await l.look();
  assert.equal(await reasonOf(l, 1), "#71 was closed without a merge.");
  assert.equal(await l.states(), "1 held, 2 waiting");
  const { id } = (await l.approved())!;
  const { launchId } = await l.step(1);
  // Only a step that needs the owner.
  const other = (await l.step(2)).launchId;
  assert.equal(
    (await l.send({ type: "leave", id, launchId: other })).status,
    409,
  );
  assert.equal((await l.send({ type: "leave", id, launchId })).status, 200);
  await l.look();
  assert.equal(await l.states(), "1 left, 2 working");
});

test("An agent that opens no pull request holds the step that waits for its merge", async (t) => {
  const l = await leadWorld(t);
  await l.run([step(1), step(2, { after: after("step-1") })]);
  await l.write(1);
  l.w.pass(10);
  await l.look();
  assert.match((await reasonOf(l, 1))!, /opened no pull request/);
  // The owner opens it.
  const pull = await l.openPull(1);
  await l.look();
  assert.equal((await l.step(1)).state.kind, "ready");
  l.merge(pull);
  await l.look();
  assert.equal(await l.states(), "1 done, 2 working");
});

test("A step whose agent asks the owner holds the one that waits for its end", async (t) => {
  const l = await leadWorld(t);
  await l.run([step(1), step(2, { after: after(["step-1", "finished"]) })]);
  await l.say(1, {
    ...{ answer: "ask", because: "scope", question: "Do the old tabs count?" },
    recommend: "Yes, they do.",
  });
  l.w.pass(10);
  await l.look();
  assert.equal(await reasonOf(l, 1), "Do the old tabs count?");
  assert.equal(await l.states(), "1 held, 2 waiting");
  const [ended] = (await l.w.read()).completions!;
  // Who proposes the next plan knows it.
  const { tasks } = (await l.ask("GET")).body;
  assert.deepEqual(
    tasks.find((t: { id: string }) => t.id === ended.taskId).result,
    ["Needs your answer", "Do the old tabs count?"],
  );
  await l.ok("completions", {
    ...{ type: "send", id: ended.id, at: ended.events.at(-1)!.at },
    text: "Yes.",
  });
  await l.look();
  assert.equal(await l.states(), "1 working, 2 waiting");
  await l.say(1, { answer: "finished", result: "Nothing has to change." });
  await l.look();
  // Its task is still open.
  assert.equal(await l.states(), "1 done, 2 working");
});

test("A step is done once Ducky knows that its agent left no work", async (t) => {
  const l = await leadWorld(t);
  await l.run([step(1), step(2, { after: after(["step-1", "finished"]) })]);
  const { services } = l.w;
  const { git } = services;
  services.git = { ...git, worktrees: () => Promise.reject(Error("private")) };
  await l.say(1, { answer: "finished", result: "Nothing has to change." });
  await l.look();
  assert.match(await l.states(), /2 waiting$/);
  services.git = git;
  await l.look();
  assert.equal(await l.states(), "1 done, 2 working");
});

test("A task that another step of the plan is about stays open", async (t) => {
  const l = await leadWorld(t);
  await l.run([step(1), step(2, { after: after("step-1") })]);
  // As when the first step is the design of the second one.
  l.w.sql(
    "UPDATE roadmaps SET record=json_set(record, '$.steps[1].launch.taskId', ?)",
    task(1),
  );
  await l.say(1, { answer: "finished", result: "Nothing has to change." });
  await l.look();
  const [ended] = (await l.w.read()).completions!;
  assert.equal(
    ended.hold?.note,
    "Another step of the plan is about this task.",
  );
});

test("An agent that only stops did not finish its step", async (t) => {
  const l = await leadWorld(t);
  await l.run([step(1), step(2, { after: after(["step-1", "finished"]) })]);
  await l.write(1);
  l.w.pass(10);
  await l.look();
  assert.match((await reasonOf(l, 1))!, /did not say that it finished/);
  assert.equal(await l.states(), "1 held, 2 waiting");
});

test("A stop starts nothing new, and the agents at work go on", async (t) => {
  const l = await leadWorld(t);
  await l.run([step(1), step(2, { after: after("step-1") })]);
  const { id } = (await l.approved())!;
  assert.equal((await l.send({ type: "stop", id })).status, 200);
  await l.finish(1);
  l.w.pass(60);
  await l.look();
  assert.equal((await l.approved())!.state.kind, "stopped");
  assert.equal(await l.states(), "1 done, 2 waiting");
  assert.equal(l.started().length, 1);
});

test("A stop while a step waits for its turn prevents it", async (t) => {
  const l = await leadWorld(t);
  await l.propose([step(1)]);
  await l.approve();
  const { id } = (await l.approved())!;
  const { services, state } = l.w;
  const { readTaskDetail } = services;
  services.readTaskDetail = async (...asked) => {
    services.readTaskDetail = readTaskDetail;
    assert.equal((await l.send({ type: "stop", id })).status, 200);
    return readTaskDetail(...asked);
  };
  await l.look();
  assert.equal(state.started.length, 0);
});

test("A new version changes only the steps that did not start, once it is approved", async (t) => {
  const l = await leadWorld(t);
  await l.run([
    step(1),
    step(2, { after: after("step-1") }),
    step(3, { after: after("step-2") }),
  ]);
  const first = (await l.approved())!;
  assert.deepEqual(await l.problems([step(1), step(4)]), [
    "step-1: This step already started, or the owner tried it again, so a new version cannot change it. Leave it out of the new version.",
  ]);
  const { status, body } = await l.propose([
    step(4, { after: after("step-1") }),
  ]);
  assert.equal(status, 200, JSON.stringify(body));
  await l.look();
  assert.equal(await l.states(), "1 working, 2 waiting, 3 waiting");
  assert.deepEqual((await l.proposed())!.state, {
    kind: "proposed",
    revises: first.id,
  });
  assert.equal((await l.approve()).status, 200);
  assert.equal(await l.states(), "1 working, 4 waiting");
  assert.equal((await l.w.read()).roadmaps!.length, 1);
  await l.finish(1);
  assert.equal(await l.states(), "1 done, 4 working");
  assert.equal(l.started().length, 2);
});

test("A step that starts while its new version waits makes the owner read it again", async (t) => {
  const l = await leadWorld(t);
  await l.run([step(1), step(2, { after: after("step-1") })]);
  await l.propose([step(2, { after: after("step-1"), direction: "Slowly." })]);
  const shown = (await l.proposed())!;
  await l.finish(1);
  assert.equal((await l.step(2)).state.kind, "working");
  const { id, version } = shown;
  const answer = await l.send({ type: "approve", id, version });
  assert.equal(answer.status, 409);
  await l.look();
  assert.equal(l.started().length, 2);
});

test("A new version of a stopped plan leaves out what was stopped", async (t) => {
  const l = await leadWorld(t);
  await l.run([step(1), step(2, { after: after("step-1") })]);
  await l.propose([step(3, { after: after("step-1") })]);
  const { id } = (await l.approved())!;
  await l.send({ type: "stop", id });
  await l.finish(1);
  assert.equal(l.started().length, 1);
  assert.equal((await l.approve()).status, 200);
  await l.look();
  assert.equal(await l.states(), "1 done, 3 working");
});

test("A plan waits while a source does not answer, and never skips", async (t) => {
  const l = await leadWorld(t);
  const { state } = l.w;
  await l.run([step(1), step(2, { after: after("step-1") })]);
  await l.write(1);
  l.merge(await l.openPull(1));
  state.githubDown = true;
  await l.look();
  assert.equal(await l.states(), "1 working, 2 waiting");
  state.githubDown = false;
  l.more.tasksDown = true;
  await l.look();
  assert.equal(await l.states(), "1 done, 2 waiting");
  assert.match((await noteOf(l, 2))!, /GitHub/);
  l.more.tasksDown = false;
  state.down = ["paseo"];
  await l.look();
  assert.equal(l.started().length, 1);
  state.down = [];
  await l.look();
  assert.equal(await l.states(), "1 done, 2 working");
  assert.equal(await newsOf(l, "roadmap-attention"), 0);
});

test("A restart between two steps starts none of them twice", async (t) => {
  const l = await leadWorld(t);
  await l.run([step(1), step(2, { after: after("step-1") })]);
  await l.w.restart();
  await l.look();
  assert.equal(l.started().length, 1);
  await l.finish(1);
  await l.w.restart();
  await l.look();
  assert.equal(l.started().length, 2);
  assert.equal(await l.states(), "1 done, 2 working");
});

test("A start that nobody confirmed waits for the owner", async (t) => {
  const l = await leadWorld(t);
  const { state } = l.w;
  await l.propose([step(1)]);
  await l.approve();
  state.answer = () => Promise.reject(Error("private"));
  await l.look();
  state.answer = undefined;
  await l.w.restart();
  await l.look();
  assert.equal(l.started().length, 1);
  assert.equal((await l.step(1)).state.kind, "unconfirmed");
  assert.match((await reasonOf(l, 1))!, /not confirmed.*Check Paseo/);
  const { id } = (await l.approved())!;
  const { launchId } = await l.step(1);
  assert.equal((await l.send({ type: "retry", id, launchId })).status, 200);
  await l.look();
  assert.equal((await l.step(1)).state.kind, "working");
  assert.equal(l.started().length, 2);
});

test("A plan keeps to the places of Ducky, and to its switch", async (t) => {
  const l = await leadWorld(t);
  await l.run([step(1), step(2), step(3), step(4)]);
  assert.equal(l.started().length, 3);
  const { steps } = (await l.approved())!;
  // They become ready together, so any of them can be the one that waits.
  const waiting = steps.find((s) => s.state.kind === "waiting")!;
  const working = steps.find((s) => s.state.kind === "working")!;
  assert.ok(waiting.state.kind === "waiting");
  assert.equal(waiting.state.note, "3 of 3 agents are running on this Mac.");
  assert.equal(waiting.state.queue!.by, "mac");
  assert.equal((await l.ask("GET")).body.places.free, 0);
  await l.ok("plans", { type: "pause", paused: true });
  l.w.end(l.w.agent(working.launchId));
  l.w.pass(10);
  await l.look();
  assert.equal(l.started().length, 3);
  const at = Number(waiting.key.at(-1));
  assert.equal(await noteOf(l, at), pausedNote);
  await l.ok("plans", { type: "pause", paused: false });
  await l.look();
  assert.equal(l.started().length, 4);
});

test("The message goes out once, at the approval", async (t) => {
  const l = await leadWorld(t);
  const { state } = l.w;
  const earlier = await l.busy(4);
  const agentId = l.w.agent(earlier.requestId);
  const message = { agentId, text: "Add a test.", reason: "It has none." };
  assert.match(
    (await l.problems([step(1)], { message }))[0],
    /The message: This agent is not at rest/,
  );
  l.w.write(earlier);
  await l.look();
  assert.equal((await l.propose([step(1)], { message })).status, 200);
  await l.look();
  assert.equal(state.sent.length, 0);
  const { id, version } = (await l.proposed())!;
  const click = () => l.send({ type: "approve", id, version });
  await Promise.all([click(), click()]);
  await l.look();
  assert.deepEqual(
    state.sent.map((s) => s.id),
    [agentId],
  );
  assert.match(state.sent[0].prompt, /Add a test\./);
  assert.equal((await l.approved())!.message!.state.kind, "sent");
  await l.w.restart();
  await l.look();
  assert.equal(state.sent.length, 1);
});

test("A message cannot wake an agent on the task of a step", async (t) => {
  const l = await leadWorld(t);
  const earlier = await l.busy(4);
  l.w.write(earlier);
  await l.look();
  const agentId = l.w.agent(earlier.requestId);
  const message = { agentId, text: "Add a test.", reason: "It has none." };
  assert.deepEqual(await l.problems([step(4)], { message }), [
    "The message: Its agent has the task of a step, which cannot start while that agent works.",
  ]);
  assert.equal((await l.propose([step(1)], { message })).status, 200);
});

test("A message that could not go out at the approval never goes out later", async (t) => {
  const l = await leadWorld(t);
  const { services, state } = l.w;
  const earlier = await l.busy(4);
  l.w.write(earlier);
  await l.look();
  const agentId = l.w.agent(earlier.requestId);
  const message = { agentId, text: "Add a test.", reason: "It has none." };
  assert.equal((await l.propose([step(1)], { message })).status, 200);
  const { id, version } = (await l.proposed())!;
  const paseo = services.orchestrators[0];
  const { send } = paseo;
  paseo.send = () => Promise.reject(Error("private"));
  await l.send({ type: "approve", id, version });
  paseo.send = send;
  await l.w.restart();
  await l.look();
  assert.equal(state.sent.length, 0);
  assert.equal((await l.approved())!.message!.state.kind, "unconfirmed");
});

test("A step continues with the workflow of the project", async (t) => {
  const l = await leadWorld(t, {});
  const { w } = l;
  await l.propose([step(1), step(2, { after: after("step-1") })]);
  const { id } = (await l.proposed())!;
  const { body } = await w.get(`roadmaps/${id}/prompts`);
  assert.deepEqual(
    body.steps[0].prompts.map((p: { title: string }) => p.title),
    ["Bot 1 · Write the code", "Bot 2 · Review the change", "Fix the findings"],
  );
  assert.equal((await l.approve()).status, 200);
  await l.look();
  const run = await w.run();
  assert.equal(run.id, (await l.step(1)).launchId);
  await l.write(1);
  const requestId = run.id;
  w.openPull({ requestId } as never);
  await l.look();
  assert.equal((await l.step(1)).state.kind, "review");
  assert.equal(l.started().length, 2);
  w.end(w.agent(l.started()[1]));
  l.w.pass(3);
  await l.look();
  assert.equal((await l.step(1)).state.kind, "ready");
  assert.equal((await l.step(1)).pull!.number, 7);
});

test("A step that has waited longer for a place goes before a planned agent", async (t) => {
  const l = await leadWorld(t);
  await l.ok("limits", { type: "mac", running: 1 });
  await l.run([step(1), step(2)]);
  const [first] = l.started();
  assert.equal(l.started().length, 1);
  l.w.pass(1);
  const request = { ...l.w.approved({ taskId: task(4) }), workflow: undefined };
  await l.ok("plans", {
    ...{ type: "create", request, condition: { type: "task", id: task(3) } },
  });
  l.tasks.get(task(3))!.completed = true;
  await l.look();
  assert.equal(l.started().length, 1);
  l.w.end(l.w.agent(first));
  l.w.pass(10);
  await l.look();
  const other = (await l.approved())!.steps.find((s) => s.launchId !== first)!;
  assert.deepEqual(l.started(), [first, other.launchId]);
});

test("A limit of GitHub makes a plan wait and say so, then it goes on", async (t) => {
  const l = await leadWorld(t);
  await l.run([step(1), step(2, { after: after("step-1") })]);
  await l.write(1);
  l.merge(await l.openPull(1));
  const back = l.w.limited(40);
  await l.look();
  assert.equal(await l.states(), "1 working, 2 waiting");
  assert.match((await noteOf(l, 1))!, /^Ducky waits for GitHub/);
  back();
  await l.look();
  await l.look();
  assert.equal(await l.states(), "1 done, 2 working");
  assert.equal(await newsOf(l, "roadmap-attention"), 0);
});
