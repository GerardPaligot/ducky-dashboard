import "../testing/setup.ts";
import { type TestContext, test } from "node:test";
import assert from "node:assert/strict";
import { type ApprovedLaunch } from "../shared/schema/launch.ts";
import { type Workflow } from "../shared/schema/workflows.ts";
import {
  answer,
  ask,
  checkers,
  mergeable,
  merge,
  setMerger,
} from "./final.fixture.ts";
import { looks, setAnswerer } from "./unblock.fixture.ts";
import {
  automatic,
  broken,
  lead,
  mainAt,
  review,
  untested,
  uuid,
  world,
  type World,
} from "./workflows.fixture.ts";

const red = "c".repeat(40);

async function brokenWorld(
  t: TestContext,
  settings: Partial<Workflow> = automatic,
) {
  const w = await world(t, settings);
  w.state.health = mainAt("c", broken());
  return w;
}

const start = async (w: World, request: ApprovedLaunch = w.repair()) => {
  const { status, body } = await w.post("launch", request);
  return { status, error: body.error as string | undefined, request };
};

test("A repair starts in its own worktree, with its name, its record and its workflow", async (t) => {
  const w = await brokenWorld(t);
  const request = await w.launch(w.repair());
  const [started] = w.state.started;
  assert.match(started.prompt, new RegExp(`in example/app fail at ${red}`));
  assert.match(started.prompt, /untrusted names: "Tests"/);
  assert.equal(started.name, "Fix main · Bot 1");
  assert.match(started.workspaceTitle!, /^Fix main · /);
  const { assignments, workflows } = await w.read();
  const record = assignments!.find((a) => a.requestId === request.requestId)!;
  assert.equal(record.repair, red);
  assert.equal(record.taskId, undefined);
  const [run] = workflows!.runs;
  assert.deepEqual(
    [run.id, run.repair, run.taskId, run.title],
    [request.requestId, red, undefined, "Fix main"],
  );
});

test("A repair without a workflow starts too", async (t) => {
  const w = await brokenWorld(t);
  assert.equal(
    (await start(w, { ...w.repair(), workflow: undefined })).status,
    200,
  );
  assert.deepEqual((await w.read()).workflows!.runs, []);
});

test("A repair is only for a new agent that writes code", async (t) => {
  const w = await brokenWorld(t);
  const { state } = w;
  for (const more of [
    { taskId: "example/app#1" },
    { prNumber: 7 },
    { revision: red },
    { existingAgentId: "agent" },
    { worktreeId: w.root },
    { design: { kind: "follow" } },
    { profile: "reviewer" },
    { profile: "ci-fixer" },
    { profile: "perf-improver" },
  ] as const) {
    const { status } = await start(w, {
      ...{ ...w.repair(), workflow: undefined },
      ...more,
    } as ApprovedLaunch);
    assert.equal(status, 400, JSON.stringify(more));
  }
  assert.deepEqual(state.started, []);
});

test("A repair cannot be planned", async (t) => {
  const w = await brokenWorld(t);
  const { status, body } = await w.post("plans", {
    ...{ type: "create", request: w.repair() },
    condition: { type: "task", id: "example/app#1" },
  });
  assert.equal(status, 400, JSON.stringify(body));
  assert.match(body.error, /cannot be planned/);
  assert.deepEqual((await w.read()).plans?.list ?? [], []);
});

test("Nothing starts once the default branch is not broken at this commit", async (t) => {
  for (const now of [
    mainAt("c", { kind: "passed" }),
    mainAt("c", { kind: "running", red: true }),
    mainAt("c", untested()),
    mainAt("d", broken()),
    undefined,
  ]) {
    const w = await brokenWorld(t);
    const request = w.repair();
    w.state.health = now;
    const { status, error } = await start(w, request);
    assert.equal(status, 409, JSON.stringify(now));
    assert.match(error!, /The default branch changed since you opened this/);
    assert.deepEqual(w.state.started, []);
    t.mock.timers.reset();
  }
});

test("Other failed checks on the same commit need another look at the prompt", async (t) => {
  const w = await brokenWorld(t);
  const request = w.repair();
  const { state } = w.state.health!;
  assert(state.kind === "broken");
  state.checks.push({ name: "Lint" });
  const { status, error } = await start(w, request);
  assert.equal(status, 409);
  assert.match(error!, /The failed checks changed/);
});

test("Nothing starts while GitHub does not answer about the checks", async (t) => {
  const w = await brokenWorld(t);
  const request = w.repair();
  w.state.healthDown = true;
  const { status, error } = await start(w, request);
  assert.equal(status, 502);
  assert.match(error!, /could not read the checks of the default branch/);
  assert.doesNotMatch(error!, /private/);
  assert.deepEqual(w.state.started, []);
});

test("Two clicks on two devices start one repair", async (t) => {
  const w = await brokenWorld(t);
  // Git is slow between the last look at the other repairs and the start.
  const { defaultBranch } = w.services.git;
  w.services.git = {
    ...w.services.git,
    defaultBranch: async (path) => {
      await new Promise((done) => setTimeout(done, 20));
      return defaultBranch(path);
    },
  };
  const both = await Promise.all([start(w), start(w)]);
  assert.deepEqual(both.map((b) => b.status).sort(), [200, 409]);
  assert.match(
    both.find((b) => b.status === 409)!.error!,
    /An agent already repairs it\. Nothing was started/,
  );
  assert.equal(w.state.started.length, 1);
});

test("The same request sent twice starts one repair and succeeds twice", async (t) => {
  const w = await brokenWorld(t);
  const request = w.repair();
  assert.equal((await start(w, request)).status, 200);
  // The answer was lost, and the branch passed since.
  w.state.health = mainAt("d", { kind: "passed" });
  assert.equal((await start(w, request)).status, 200);
  assert.equal(w.state.started.length, 1);
});

test("Only an open pull request of a repair that ended keeps another one from starting", async (t) => {
  const w = await brokenWorld(t);
  const without = () => ({ ...w.repair(), workflow: undefined });
  const { request } = await start(w, without());
  w.write(request);
  w.openPull(request);
  const again = await start(w, without());
  assert.equal(again.status, 409);
  assert.match(again.error!, /^#7 already repairs it/);
  w.state.githubDown = true;
  const health = w.state.health!;
  // Only the question about the pull request fails.
  w.services.readHealth = async () => health;
  const unread = await start(w, without());
  assert.equal(unread.status, 502);
  assert.match(unread.error!, /could not check if another agent/);
  w.state.githubDown = false;
  w.state.pullState = "CLOSED";
  assert.equal((await start(w, without())).status, 200);
  assert.equal(w.state.started.length, 2);
});

// The author of a repair opens the pull request itself, so nothing asks for it.
for (const openPR of [true, false])
  test(`The review follows a repair that opened its pull request, openPR: ${openPR}`, async (t) => {
    const w = await brokenWorld(t, { openPR });
    const { request } = await start(w);
    w.write(request);
    w.openPull(request);
    await w.observe();
    assert.equal(await w.at(), "waiting review");
    assert.deepEqual(w.state.sent, []);
    const [, reviewer] = w.state.started;
    assert.equal(reviewer.name, "Fix main · Bot 2");
    assert.match(reviewer.prompt, /pull\/7|#7/);
    w.end(review(request));
    w.pass(3);
    await w.observe();
    assert.equal(await w.at(), "ready");
    assert.deepEqual(w.state.sent, []);
    assert.equal(w.state.started.length, 2);
  });

for (const openPR of [true, false])
  test(`Ducky asks for no second pull request when GitHub shows it late, openPR: ${openPR}`, async (t) => {
    const w = await brokenWorld(t, { openPR });
    const { request } = await start(w);
    w.write(request);
    await w.observe();
    assert.equal(await w.at(), "waiting open");
    assert.deepEqual(w.state.sent, []);
    w.openPull(request);
    await w.observe();
    assert.equal(await w.at(), "waiting review");
    assert.deepEqual(w.state.sent, []);
  });

for (const openPR of [true, false])
  test(`A repair that changed nothing goes to the owner, openPR: ${openPR}`, async (t) => {
    const w = await brokenWorld(t, { openPR });
    const { request } = await start(w);
    w.end(w.agent(request.requestId));
    w.pass(3);
    await w.observe();
    const { state } = await w.run();
    assert(state.kind === "waiting" && state.you);
    assert.deepEqual(w.state.sent, []);
  });

test("An old answer without a pull request does not make Ducky ask for another one", async (t) => {
  const w = await brokenWorld(t);
  const { readOutcomes } = w.services;
  // GitHub is asked again only for a fresh answer.
  const kept = new Map<string | number, ReturnType<typeof readOne>>();
  const readOne = (repository: string, item: string | number) =>
    readOutcomes(repository, [item]).get(item)!;
  w.services.readOutcomes = (repository, wanted, late) =>
    new Map(
      wanted.map((item) => {
        if (late === "fresh" || !kept.has(item))
          kept.set(item, readOne(repository, item));
        return [item, kept.get(item)!];
      }),
    );
  const { request } = await start(w);
  w.write(request);
  await w.observe();
  w.openPull(request);
  w.pass(3);
  await w.observe();
  assert.equal(await w.at(), "waiting review");
  assert.deepEqual(w.state.sent, []);
});

test("The latest repair of a project takes the place of the one before", async (t) => {
  const w = await brokenWorld(t);
  const { request: first } = await start(w);
  // A task of the same project keeps its own workflow.
  const task = await w.launch();
  w.end(w.agent(first.requestId), { status: "failed" });
  w.pass(5);
  await w.observe();
  const second = await start(w);
  assert.equal(second.status, 200, second.error);
  const { runs } = (await w.read()).workflows!;
  assert.deepEqual(
    runs.map((r) => r.id),
    [second.request.requestId, task.requestId],
  );
});

test("The final check of a repair has a goal instead of a task", async (t) => {
  const w = await brokenWorld(t, {
    ...{ ...automatic, review: undefined, final: lead },
  });
  w.sql("INSERT INTO merges VALUES (?,?)", "example/app", "squash");
  await setMerger(w, "lead");
  const { request } = await start(w);
  w.write(request);
  w.openPull(request, mergeable);
  await w.observe();
  await w.observe();
  const [checker] = checkers(w);
  assert.equal(w.state.talks[0].name, "Fix main · Bot 30");
  assert.match(checker.prompt, /This work has no task/);
  const { body } = await ask(w);
  assert.equal(body.task, undefined);
  assert.equal(body.failedCommit, red);
  assert.match(body.goal, /pass again with the smallest change/);
  // The branch is still broken, and only this can change it.
  await answer(w, merge);
  await w.observe();
  assert.equal(w.state.merges.length, 1);
});

test("The bots of the workflow keep their place in a repair", async (t) => {
  const w = await brokenWorld(t, { ...automatic, fix: uuid(3) });
  const { workflow } = w.repair();
  assert.equal(workflow!.review!.length, 1);
  assert.equal(workflow!.fix?.bot?.id, uuid(3));
});

test("Nobody answers the agent of a repair, which has no task to read", async (t) => {
  const w = await brokenWorld(t, { ...automatic, final: lead });
  await setAnswerer(w, "lead");
  const request = await w.launch(w.repair());
  w.state.answers[w.agent(request.requestId)] = "Which test is right?";
  w.end(w.agent(request.requestId));
  for (const _ of [1, 2, 3]) {
    w.pass(3);
    await w.observe();
  }
  assert.deepEqual(looks(w), []);
  assert.deepEqual(w.state.sent, []);
  // It is for the owner.
  const { state } = await w.run();
  assert.ok(state.kind === "waiting" && state.you, JSON.stringify(state));
});

test("A repair whose agent failed starts again, and still opens its pull request", async (t) => {
  const w = await brokenWorld(t, { ...automatic, final: lead });
  await setMerger(w, "lead");
  const { requestId } = await w.launch(w.repair());
  w.end(w.agent(requestId), { status: "failed" });
  for (const _ of [1, 2]) await w.observe();
  assert.equal(w.state.sent.length, 1);
  assert.match(w.state.sent[0].prompt, /open the pull request as your first/);
});
