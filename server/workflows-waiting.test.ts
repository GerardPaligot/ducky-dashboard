import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  automatic,
  noteOf,
  review,
  thread,
  uuid,
  world,
  type World,
} from "./workflows.fixture.ts";
import { memory } from "./repositories.fixture.ts";

const address = "git@github.com:example/app.git";

// What Git answers about the origin of the project from now on.
const origin = (w: World, url: string) => memory.setOrigin(w.root, url);

const wrong = (w: World) => origin(w, "git@github.com:example/other.git");

// Three tasks: one is written, one opens its pull request, one is reviewed.
async function threeSteps(w: World) {
  const [writing, opening, reviewing] = [2, 3, 1].map((n) =>
    w.approved({ taskId: "example/app#" + n }),
  );
  await w.launch(reviewing);
  w.write(reviewing);
  await w.observe();
  w.end(w.agent(reviewing.requestId));
  w.openPull(reviewing);
  await w.observe();
  await w.launch(opening);
  w.write(opening);
  await w.observe();
  await w.launch(writing);
  await w.observe();
  return { writing, opening, reviewing };
}

const states = async (w: World) =>
  Object.fromEntries(
    (await w.read()).workflows!.runs.map(({ taskId, state }) => [
      taskId!.split("#")[1],
      state.kind + ("step" in state ? " " + state.step : ""),
    ]),
  );

const stepsNow = { 1: "waiting review", 2: "waiting code", 3: "waiting open" };
const stepsNext = { 1: "ready", 2: "waiting open", 3: "waiting open" };

// How each workflow says that its project is in doubt.
const doubts = async (w: World) =>
  new Set(
    (await w.read()).workflows!.runs.map(
      ({ state }) => state.kind === "waiting" && state.project,
    ),
  );

test("One wrong answer about the origin stops no workflow", async (t) => {
  const w = await world(t, automatic);
  const { writing, opening, reviewing } = await threeSteps(w);
  assert.deepEqual(await states(w), stepsNow);
  const news = await w.news();
  const { length: sent } = w.state.sent;
  // Each could go on now.
  w.write(writing);
  w.end(w.agent(opening.requestId));
  w.end(review(reviewing));
  wrong(w);
  await w.observe();
  assert.deepEqual(await states(w), stepsNow);
  assert.deepEqual(await doubts(w), new Set(["checking"]));
  assert.match(
    await noteOf(w),
    /is example\/other, and you linked example\/app\. Ducky checks again/,
  );
  assert.equal(w.state.sent.length, sent);
  assert.deepEqual(await w.news(), news);
  origin(w, address);
  w.pass(3);
  await w.observe();
  assert.deepEqual(await states(w), stepsNext);
  assert.equal(w.state.sent.length, sent + 1);
});

test("A wrong answer that stays needs the owner once, then the workflows go on", async (t) => {
  const w = await world(t, automatic);
  const { writing, opening, reviewing } = await threeSteps(w);
  const news = await w.news();
  const { length: sent } = w.state.sent;
  w.write(writing);
  w.end(w.agent(opening.requestId));
  w.end(review(reviewing));
  memory.setOrigin(w.root, null);
  await w.observe();
  w.pass(4);
  await w.observe();
  assert.deepEqual(await doubts(w), new Set(["checking"]));
  assert.deepEqual(await w.news(), news);
  w.pass(1);
  await w.observe();
  assert.deepEqual(await states(w), stepsNow);
  assert.deepEqual(await doubts(w), new Set(["missing"]));
  assert.match(
    await noteOf(w),
    /Git gave no address .*you linked example\/app\. Check the origin/,
  );
  assert.deepEqual(await w.news(), [...news, "project-missing"]);
  // It opens a task that waits, and names the project.
  const [told] = (await w.read()).activity!;
  assert.match(told.item, /^Workflow:/);
  assert.equal(told.title, w.project.name);
  // Neither time nor a restart says it again.
  await w.restart();
  w.pass(30);
  await w.observe();
  assert.deepEqual(await w.news(), [...news, "project-missing"]);
  assert.equal(w.state.sent.length, sent);
  memory.setOrigin(w.root, address);
  memory.fetch(w.root);
  memory.setDefault(w.root, "main");
  await w.observe();
  assert.deepEqual(await states(w), stepsNext);
  assert.equal(w.state.sent.length, sent + 1);
});

test("The same wait holds for a workspace that is not found", async (t) => {
  const w = await world(t, automatic);
  const request = await w.launch();
  w.write(request);
  const [main] = w.state.workspaces.splice(0, 1);
  await w.observe();
  assert.deepEqual(await doubts(w), new Set(["checking"]));
  assert.match(await noteOf(w), /workspace of this project is gone/);
  assert.equal(w.state.sent.length, 0);
  w.state.workspaces.unshift(main);
  await w.observe();
  assert.equal(await w.at(), "waiting open");
  assert.equal(w.state.sent.length, 1);
});

test("A ready task stays ready while its project is in doubt", async (t) => {
  const w = await world(t, automatic);
  const request = await w.reviewing();
  w.end(review(request));
  w.pass(3);
  await w.observe();
  assert.equal(await w.at(), "ready");
  const news = await w.news();
  wrong(w);
  for (const minutes of [0, 6, 6]) {
    w.pass(minutes);
    await w.observe();
    assert.equal(await w.at(), "ready");
  }
  assert.deepEqual(await w.news(), news);
});

for (const step of ["open", "fix"] as const)
  test(`A wrong answer while the message to ${step} waits for its turn sends nothing`, async (t) => {
    const w = await world(t, automatic, "orca");
    const request = step === "fix" ? await w.reviewing() : await w.launch();
    if (step === "open") w.write(request);
    else {
      w.state.threads = [thread(501)];
      w.end(review(request));
    }
    const before = w.state.sent.length;
    w.state.queue = async () => void wrong(w);
    await w.observe();
    assert.equal(w.state.sent.length, before);
    assert.equal(await w.at(), "waiting " + step);
    w.state.queue = undefined;
    origin(w, address);
    await w.observe();
    assert.equal(w.state.sent.length, before + 1);
  });

test("The owner cannot send work while the origin is in doubt, and hears why", async (t) => {
  const w = await world(t);
  const request = await w.launch();
  w.write(request);
  await w.observe();
  const agentOf = async () =>
    (await w.read()).agents.find((a) => a.id === w.agent(request.requestId))!;
  assert.ok((await agentOf()).unsent);
  wrong(w);
  const { unsent, updatedAt, id } = await agentOf();
  assert.match(unsent?.blocked ?? "", /example\/other/);
  const refused = await w.post("publish", {
    ...{ requestId: crypto.randomUUID(), agentId: id, updatedAt },
    ...{ draft: false, prompt: "Open it" },
  });
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /example\/other.*Ducky sent nothing/);
  assert.equal(w.state.sent.length, 0);
});

// Orca still knows the project in both.
for (const [name, hide, said] of [
  [
    "leaves the project out",
    (w: World, on: boolean) => (w.state.hiding = on ? ["paseo"] : []),
    /Paseo does not list this project/,
  ],
  [
    "has two projects with its name",
    (w: World, on: boolean) => (w.state.twin = on),
    /have the same name/,
  ],
] as const)
  test(`A workflow waits when only its own tool ${name}`, async (t) => {
    const w = await world(t, automatic);
    const { writing, opening, reviewing } = await threeSteps(w);
    const news = await w.news();
    const { length: sent } = w.state.sent;
    hide(w, true);
    await w.observe();
    assert.deepEqual(await states(w), stepsNow);
    assert.deepEqual(await doubts(w), new Set(["checking"]));
    assert.match(await noteOf(w), said);
    w.pass(4);
    await w.observe();
    assert.deepEqual(await w.news(), news);
    w.pass(2);
    await w.observe();
    assert.deepEqual(await doubts(w), new Set(["missing"]));
    await w.restart();
    w.pass(1);
    await w.observe();
    assert.deepEqual(await states(w), stepsNow);
    assert.deepEqual(await w.news(), [...news, "project-missing"]);
    hide(w, false);
    w.write(writing);
    w.end(w.agent(opening.requestId));
    w.end(review(reviewing));
    w.pass(3);
    await w.observe();
    assert.deepEqual(await states(w), stepsNext);
    assert.equal(w.state.sent.length, sent + 1);
    assert.deepEqual(
      (await w.news()).filter((kind) => kind === "workflow-stopped"),
      [],
    );
  });

test("A step waits when the tool of its bot leaves the project out", async (t) => {
  const w = await world(t, automatic, "orca");
  w.bots.find((b) => b.kind === "reviewer")!.settings.orchestrator = "paseo";
  await w.post("bots", { type: "save", bots: w.bots });
  const request = await w.launch();
  w.write(request);
  await w.observe();
  w.end(w.agent(request.requestId));
  w.openPull(request);
  w.state.hiding = ["paseo"];
  await w.observe();
  assert.equal(await w.at(), "waiting review");
  assert.match(await noteOf(w), /Paseo does not list this project/);
  assert.equal(w.state.started.length, 1);
  w.state.hiding = [];
  await w.observe();
  assert.equal(await w.at(), "waiting review");
  assert.equal(w.state.started.length, 2);
});

test("A tool that fails once during the problem does not repeat its notification", async (t) => {
  const w = await world(t, { ...automatic, review: undefined });
  const request = await w.launch();
  const pull = { reviewRequestedFromMe: true };
  w.write(request);
  await w.observe();
  w.openPull(request, pull);
  w.state.listed = true;
  // The agent did not move since Ducky searched its branch, so the next look is in an hour.
  w.pass(61);
  await w.observe();
  const all = async () =>
    (await w.read())
      .activity!.map((a) => a.kind)
      .filter((kind) => kind === "project-missing" || kind === "pr-requested");
  assert.deepEqual(await all(), ["pr-requested"]);
  const second = await w.launch(w.approved({ taskId: "example/app#2" }));
  assert.ok(second);
  const [main] = w.state.workspaces.splice(0, 1);
  await w.observe();
  w.pass(6);
  await w.observe();
  assert.deepEqual(await all(), ["project-missing", "pr-requested"]);
  w.state.down = ["paseo"];
  await w.observe();
  w.state.down = [];
  await w.observe();
  await w.observe();
  assert.deepEqual(await all(), ["project-missing", "pr-requested"]);
  // Its pull requests are not new when it is back.
  w.state.workspaces.unshift(main);
  await w.observe();
  assert.deepEqual(await all(), ["project-missing", "pr-requested"]);
});

test("A message that waits longer than the patience is not lost", async (t) => {
  const w = await world(t, automatic, "orca");
  const request = await w.reviewing();
  w.state.threads = [thread(501)];
  w.end(review(request));
  const before = w.state.sent.length;
  w.state.queue = async () => {
    wrong(w);
    // Another check sees the wrong answer first.
    await w.read();
    w.pass(6);
  };
  await w.observe();
  assert.equal(await w.at(), "waiting fix");
  assert.equal(w.state.sent.length, before);
  w.state.queue = undefined;
  origin(w, address);
  await w.observe();
  assert.equal(w.state.sent.length, before + 1);
});

test("A new agent that waits for its turn does not start on a wrong answer", async (t) => {
  const w = await world(t, automatic, "orca");
  const request = await w.launch();
  w.write(request);
  await w.observe();
  w.end(w.agent(request.requestId));
  w.openPull(request);
  w.state.queue = async () => void wrong(w);
  await w.observe();
  assert.equal(await w.at(), "waiting review");
  assert.equal(w.state.started.length, 1);
  w.state.queue = undefined;
  origin(w, address);
  await w.observe();
  assert.equal(w.state.started.length, 2);
});

test("An origin that was added again without its branches asks the owner, then goes on", async (t) => {
  const w = await world(t, automatic);
  // It needs a new worktree, which starts from the default branch.
  w.bots.find((b) => b.id === uuid(2))!.kind = "tester";
  await w.post("bots", { type: "save", bots: w.bots });
  const request = await w.launch();
  w.write(request);
  await w.observe();
  w.end(w.agent(request.requestId));
  w.openPull(request);
  memory.setOrigin(w.root, null);
  await w.observe();
  memory.setOrigin(w.root, address);
  await w.observe();
  assert.equal(await w.at(), "waiting review");
  assert.match(await noteOf(w), /Set origin\/HEAD/);
  memory.fetch(w.root);
  memory.setDefault(w.root, "main");
  await w.observe();
  assert.equal(w.state.started.length, 2);
});

// The author works in Paseo and the reviewer in Orca, or the other way around.
async function twoTools(w: World) {
  const other = w.tool === "orca" ? "paseo" : "orca";
  w.bots.find((b) => b.kind === "reviewer")!.settings.orchestrator = other;
  await w.post("bots", { type: "save", bots: w.bots });
}

for (const pullState of ["MERGED", "CLOSED"] as const)
  test(`A pull request that is ${pullState} ends a workflow, also when a tool hides the project`, async (t) => {
    const w = await world(t, automatic);
    await twoTools(w);
    await w.reviewing();
    w.state.hiding = ["orca"];
    await w.observe();
    assert.match(await noteOf(w), /Orca does not list this project/);
    w.state.pullState = pullState;
    await w.observe();
    assert.equal((await w.run()).state.kind, "stopped");
  });

test("The review goes on without the tool of an author that is at rest", async (t) => {
  const w = await world(t, automatic);
  await twoTools(w);
  w.state.completed = Error("unknown");
  const request = await w.launch();
  w.write(request);
  w.openPull(request);
  await w.post("plans", { type: "pause", paused: true });
  w.pass(3);
  await w.observe();
  assert.match(await noteOf(w), /paused/);
  w.state.hiding = ["paseo"];
  await w.post("plans", { type: "pause", paused: false });
  await w.observe();
  assert.equal(await w.at(), "waiting review");
  assert.equal(w.state.started.length, 2);
});

test("The review does not start while the tool of an author at work hides it", async (t) => {
  const w = await world(t, automatic);
  await twoTools(w);
  const request = await w.launch();
  w.write(request);
  await w.observe();
  w.openPull(request);
  w.state.hiding = ["paseo"];
  w.pass(3);
  await w.observe();
  assert.match(await noteOf(w), /Paseo does not list this project/);
  assert.equal(w.state.started.length, 1);
  w.state.hiding = [];
  w.end(w.agent(request.requestId));
  await w.observe();
  assert.equal(w.state.started.length, 2);
});

test("An agent that its tool hides keeps its place, and is not over", async (t) => {
  const w = await world(t, automatic);
  await twoTools(w);
  const request = await w.reviewing();
  const [{ requestId }] = request.workflow!.review!;
  const isOver = async () =>
    (await w.read()).assignments!.find((a) => a.requestId === requestId)!.ended;
  w.pass(5);
  w.state.hiding = ["orca"];
  await w.observe();
  assert.ok(!(await isOver()));
  w.pass(6);
  await w.observe();
  assert.ok(!(await isOver()));
});
