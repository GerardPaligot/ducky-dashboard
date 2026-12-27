import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";
import { type ApprovedLaunch } from "../shared/schema/launch.ts";
import { type LimitRequest } from "../shared/schema/limits.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import {
  automatic,
  review,
  thread,
  uuid,
  world,
  type World,
} from "./workflows.fixture.ts";

// Two projects. The workflow of the first one asks for the pull request.
async function start(t: TestContext, tool?: OrchestratorId, more = {}) {
  const w = await world(t, { ...automatic, ...more }, tool);
  return { w, app: w.project, other: await w.addProject() };
}

const mac = (running: number | "none"): LimitRequest => ({
  ...{ type: "mac", running },
});

const own = (
  { sourceId }: DuckyProject,
  running: number | "same",
): LimitRequest => ({ type: "project", sourceId, running });

// An agent that is planned in this project, and ready once `after` ended.
// Each one has its own task, because a planned agent asks when somebody is on its task.
const plan = (w: World, project: DuckyProject, after = "before") =>
  w.plan(after, {
    ...w.approved({
      ...{ projectId: project.id, bot: undefined },
      taskId: w.addTask(),
      instructions: "Keep it small.",
    }),
    workflow: undefined,
  });

// The agents that were planned with it can start now.
async function ready(w: World, after = "before") {
  w.end(after);
  await w.observe();
}

// Planned agents that work in this project.
async function working(w: World, project: DuckyProject, count: number) {
  const requests: ApprovedLaunch[] = [];
  const after = "before-" + crypto.randomUUID();
  for (let i = 0; i < count; i++) requests.push(await plan(w, project, after));
  await ready(w, after);
  for (const request of requests) assert.ok(isStarted(w, request));
  return requests;
}

// A workflow whose agent wrote the code, so it can ask for the pull request.
async function written(w: World, task: number) {
  const request = await w.launch(w.approved({ taskId: "example/app#" + task }));
  w.write(request);
  await w.observe();
  return request;
}

const isStarted = (w: World, { requestId }: ApprovedLaunch) =>
  w.state.started.some((s) => s.requestId === requestId);

const isAsked = (w: World, { requestId }: ApprovedLaunch) =>
  w.state.sent.some((s) => s.id === w.agent(requestId));

async function finish(w: World, { requestId }: ApprovedLaunch) {
  w.end(w.agent(requestId));
  await w.observe();
}

// What a plan or a workflow says while it waits.
async function waitOf(w: World, { requestId }: ApprovedLaunch) {
  const { plans, workflows } = await w.read();
  const found = [...plans!.list, ...workflows!.runs].find(
    (one) => one.id === requestId,
  );
  assert.ok(found?.state.kind === "waiting", JSON.stringify(found?.state));
  return found.state;
}

test("Without a limit, everything that is ready starts, except during a pause", async (t) => {
  const { w, app, other } = await start(t);
  await w.limit(mac("none"));
  await w.post("plans", { type: "pause", paused: true });
  const requests = [];
  for (const project of [app, app, app, other, other])
    requests.push(await plan(w, project));
  await ready(w);
  assert.equal(w.state.started.length, 0);
  assert.equal((await waitOf(w, requests[0])).queue!.by, "switch");
  await w.post("plans", { type: "pause", paused: false });
  await w.observe();
  assert.equal(w.state.started.length, 5);
});

test("A project below the limit of the Mac waits for its own places, and the other ones start", async (t) => {
  const { w, app, other } = await start(t);
  await w.limit(mac(4));
  await w.limit(own(app, 1));
  await working(w, app, 1);
  const held = await plan(w, app);
  const others = [await plan(w, other), await plan(w, other)];
  await ready(w);
  await w.observe();
  for (const request of others) assert.ok(isStarted(w, request));
  assert.ok(!isStarted(w, held));
  const { note, queue } = await waitOf(w, held);
  assert.equal(queue!.by, "project");
  assert.equal(note, "1 of 1 agent is running in this project.");
  await w.limit(own(app, "same"));
  await w.observe();
  assert.ok(isStarted(w, held));
});

test("A project above the limit of the Mac does not go above it", async (t) => {
  const { w, app } = await start(t);
  await w.limit(mac(2));
  await w.limit(own(app, 5));
  const requests = [];
  for (let i = 0; i < 3; i++) requests.push(await plan(w, app));
  await ready(w);
  await w.observe();
  assert.equal(w.state.started.length, 2);
  const { note, queue } = await waitOf(
    w,
    requests.find((r) => !isStarted(w, r))!,
  );
  assert.equal(queue!.by, "mac");
  assert.equal(note, "2 of 2 agents are running on this Mac.");
});

test("A lower limit stops no agent, and nothing starts until there is room", async (t) => {
  const { w, app } = await start(t);
  const agents = await working(w, app, 3);
  await w.limit(mac(1));
  const next = await plan(w, app, "later");
  await ready(w, "later");
  assert.equal(
    (await waitOf(w, next)).note,
    "3 agents are running on this Mac, and the limit is 1 now.",
  );
  for (const { requestId } of agents)
    assert.equal(
      w.state.agents.find((a) => a.id === w.agent(requestId))!.status,
      "running",
    );
  await finish(w, agents[0]);
  await finish(w, agents[1]);
  assert.equal(
    (await waitOf(w, next)).note,
    "1 of 1 agent is running on this Mac.",
  );
  assert.ok(!isStarted(w, next));
  await finish(w, agents[2]);
  assert.ok(isStarted(w, next));
});

test("A higher limit applies at the next check, without a restart", async (t) => {
  const { w, app } = await start(t);
  await working(w, app, 3);
  const next = await plan(w, app, "later");
  await ready(w, "later");
  assert.ok(!isStarted(w, next));
  await w.limit(mac(4));
  await w.observe();
  assert.ok(isStarted(w, next));
});

// Orca checks a start again when its turn comes.
for (const tool of ["paseo", "orca"] as const)
  test(`The start that waited longest goes first in ${tool}, in all the projects, also after a restart`, async (t) => {
    const { w, app, other } = await start(t, tool);
    await w.limit(mac(1));
    const [busy] = await working(w, app, 1);
    // The plans are checked before the workflows, so only their order decides.
    const first = await written(w, 1);
    const second = await plan(w, other, "second");
    await ready(w, "second");
    const third = await written(w, 2);
    const fourth = await plan(w, app, "fourth");
    await ready(w, "fourth");
    for (const request of [first, second, third, fourth])
      assert.equal(
        (await waitOf(w, request)).note,
        "1 of 1 agent is running on this Mac.",
      );
    await w.restart();
    const begun = () =>
      [
        isAsked(w, first),
        isStarted(w, second),
        isAsked(w, third),
        isStarted(w, fourth),
      ].filter(Boolean).length;
    assert.equal(begun(), 0);

    await finish(w, busy);
    assert.ok(isAsked(w, first));
    assert.equal(begun(), 1);
    await finish(w, first);
    assert.ok(isStarted(w, second));
    assert.equal(begun(), 2);
    await finish(w, second);
    assert.ok(isAsked(w, third));
    assert.equal(begun(), 3);
    await finish(w, third);
    assert.ok(isStarted(w, fourth));
  });

test("A workflow keeps a place for each reviewer that waits", async (t) => {
  const { w, app, other } = await start(t);
  await w.hire(2);
  await w.limit(mac(2));
  const busy = await working(w, app, 2);
  const older = await w.launch(w.approved());
  w.write(older);
  w.openPull(older);
  await w.observe();
  assert.equal((await waitOf(w, older)).queue!.by, "mac");
  const younger = await plan(w, other, "younger");
  await ready(w, "younger");
  for (const { requestId } of busy) w.end(w.agent(requestId));
  await w.observe();
  for (const reviewer of older.workflow!.review!)
    assert.ok(isStarted(w, reviewer));
  assert.ok(!isStarted(w, younger));
});

// The bots of the last steps, each with what makes it start after the review.
const lastSteps = {
  fix: {
    settings: { fix: uuid(3) },
    happen: (w: World) => void w.state.threads.push(thread(501)),
  },
  conflicts: {
    settings: { fix: undefined, conflicts: uuid(4) },
    happen: (w: World) => w.pull({ conflicts: true }),
  },
};

for (const [step, { settings, happen }] of Object.entries(lastSteps))
  test(`A workflow that waits at its step ${step} goes before a younger start`, async (t) => {
    const { w, app, other } = await start(t, "paseo", settings);
    const [busy] = await working(w, app, 1);
    const older = await w.launch(w.approved());
    w.write(older);
    w.openPull(older, {
      ...{ conflicts: false, baseRefOid: "c".repeat(40) },
      ...{ intoDefault: true, mine: true },
    });
    w.state.listed = true;
    await w.observe();
    await w.limit(mac(1));
    w.end(review(older));
    w.pass(3);
    if (step === "conflicts") await w.observe();
    happen(w);
    await w.observe();
    const state = await waitOf(w, older);
    assert.ok("step" in state && state.step === step);
    assert.equal(state.queue!.by, "mac");
    const younger = await plan(w, other, "younger");
    await ready(w, "younger");
    const before = w.state.started.length;
    await finish(w, busy);
    assert.equal(w.state.started.length, before + 1);
    assert.ok(!isStarted(w, younger));
  });

test("A start with a free place says that another one waited longer", async (t) => {
  const { w, app, other } = await start(t);
  await w.limit(mac(1));
  const [busy] = await working(w, app, 1);
  const first = await written(w, 1);
  const second = await plan(w, other, "second");
  await ready(w, "second");
  w.end(w.agent(busy.requestId));
  // The plan was checked before the message is sent.
  let note: string | undefined;
  w.state.answer = async () => {
    w.state.answer = undefined;
    note = (await waitOf(w, second)).note;
  };
  await w.observe();
  assert.ok(isAsked(w, first));
  assert.equal(
    note,
    "0 of 1 agent is running on this Mac, and a start that waited longer goes first.",
  );
});

test("A project that is full does not hold back another one, also when it waited longer", async (t) => {
  const { w, app, other } = await start(t);
  await w.limit(mac(2));
  await w.limit(own(app, 1));
  await working(w, app, 1);
  const older = await plan(w, app, "older");
  await ready(w, "older");
  const younger = await plan(w, other, "younger");
  await ready(w, "younger");
  assert.equal((await waitOf(w, older)).queue!.by, "project");
  assert.ok(isStarted(w, younger));
});

test("A minute without GitHub does not change the order", async (t) => {
  const { w, app, other } = await start(t);
  await w.limit(mac(1));
  const [busy] = await working(w, app, 1);
  const first = await written(w, 1);
  const { since } = (await waitOf(w, first)).queue!;
  const second = await plan(w, other, "second");
  await ready(w, "second");
  const third = await written(w, 2);
  w.state.githubDown = true;
  w.end(w.agent(busy.requestId));
  await w.observe();
  for (const request of [first, second, third]) {
    const { note, queue } = await waitOf(w, request);
    assert.match(note!, /cannot check/);
    assert.equal(queue!.by, undefined);
  }
  assert.equal((await waitOf(w, first)).queue!.since, since);
  w.state.githubDown = false;
  await w.observe();
  assert.ok(isAsked(w, first));
  assert.ok(!isStarted(w, second));
  assert.ok(!isAsked(w, third));
  await finish(w, first);
  assert.ok(isStarted(w, second));
  assert.ok(!isAsked(w, third));
  await finish(w, second);
  assert.ok(isAsked(w, third));
});

test("A start whose own check fails keeps nobody waiting for more than a minute", async (t) => {
  const { w, app, other } = await start(t);
  await w.limit(mac(1));
  const [busy] = await working(w, app, 1);
  const first = await written(w, 1);
  // Only its pull request cannot be read.
  w.services.readOutcomes = (_, wanted) => {
    const failed = Promise.reject(Error("private"));
    failed.catch(() => {});
    return new Map(wanted.map((item) => [item, failed]));
  };
  w.end(w.agent(busy.requestId));
  await w.observe();
  assert.equal((await waitOf(w, first)).queue!.by, undefined);
  const second = await plan(w, other, "second");
  await ready(w, "second");
  await w.observe();
  assert.ok(isStarted(w, second));
  assert.ok(!isAsked(w, first));
});

test("After a pause, the starts go on in the order in which they began to wait", async (t) => {
  const { w, other } = await start(t);
  await w.limit(mac(1));
  await w.post("plans", { type: "pause", paused: true });
  const first = await written(w, 1);
  const second = await plan(w, other);
  await ready(w);
  await w.post("plans", { type: "pause", paused: false });
  await w.observe();
  assert.ok(isAsked(w, first));
  assert.ok(!isStarted(w, second));
  await finish(w, first);
  assert.ok(isStarted(w, second));
});

test("A plan whose agent works again waits from the start", async (t) => {
  const { w, app, other } = await start(t);
  await w.limit(mac(1));
  const [busy] = await working(w, app, 1);
  const first = await plan(w, other, "first");
  await ready(w, "first");
  const second = await written(w, 1);
  w.set("first", { status: "running" });
  await w.observe();
  assert.equal((await waitOf(w, first)).queue, undefined);
  await ready(w, "first");
  await finish(w, busy);
  assert.ok(isAsked(w, second));
  assert.ok(!isStarted(w, first));
});

test("A start that is not confirmed keeps its place in its project", async (t) => {
  const { w, app, other } = await start(t);
  await w.limit(own(app, 1));
  const lost = await plan(w, app, "lost");
  w.state.answer = () => Promise.reject(Error("private"));
  await ready(w, "lost");
  w.state.answer = undefined;
  assert.ok(isStarted(w, lost));
  const next = await plan(w, app, "next");
  const another = await plan(w, other, "next");
  w.pass(10);
  await ready(w, "next");
  assert.equal(
    (await waitOf(w, next)).note,
    "1 of 1 agent is running in this project.",
  );
  assert.ok(isStarted(w, another));
  // The owner looked at it.
  await w.post("plans", { type: "cancel", id: lost.requestId });
  await w.observe();
  assert.ok(isStarted(w, next));
});

test("A limit that goes down while Orca makes a start wait prevents it, and the start keeps its rank", async (t) => {
  const { w, app, other } = await start(t, "orca");
  await working(w, other, 1);
  const first = await plan(w, app, "first");
  w.state.queue = () => w.limit(mac(1));
  await ready(w, "first");
  assert.ok(!isStarted(w, first));
  const { note, queue } = await waitOf(w, first);
  assert.equal(note, "1 of 1 agent is running on this Mac.");
  assert.equal(queue!.by, "mac");
  w.state.queue = undefined;
  w.pass(1);
  await w.observe();
  assert.deepEqual((await waitOf(w, first)).queue, queue);
  await w.limit(mac(2));
  await w.observe();
  assert.ok(isStarted(w, first));
});

test("No start passes in front of an older one that Ducky is preparing", async (t) => {
  const { w, app } = await start(t);
  await w.limit(mac(1));
  const older = await written(w, 1);
  await finish(w, older);
  w.openPull(older);
  const [busy] = await working(w, app, 1);
  assert.equal((await waitOf(w, older)).queue!.by, "mac");
  const younger = await written(w, 2);
  // The younger one is checked while Ducky reads who posts the review of the older one.
  const { readCommenter, readOutcomes } = w.services;
  let prepare = () => {};
  const preparing = new Promise<void>((resolve) => (prepare = resolve));
  w.services.readCommenter = async (repository) => {
    prepare();
    await setTimeout(100);
    return readCommenter(repository);
  };
  w.services.readOutcomes = (repository, wanted) =>
    new Map(
      [...readOutcomes(repository, wanted)].map(([item, found]) => [
        item,
        preparing.then(() => found),
      ]),
    );
  await finish(w, busy);
  assert.ok(!isAsked(w, younger));
  assert.equal(
    w.state.started.at(-1)!.requestId,
    older.workflow!.review![0].requestId,
  );
});
