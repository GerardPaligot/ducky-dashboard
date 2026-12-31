import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { type Assignment } from "../shared/schema/launch.ts";
import { waiting } from "./early.fixture.ts";
import { mergeable, written } from "./final.fixture.ts";
import { automatic, minute, uuid, world } from "./workflows.fixture.ts";

type End = "finished" | "failed" | "stopped" | "unsure";

// A project where the owner starts agents without a workflow.
async function start(t: TestContext) {
  const w = await world(t);
  let added = 0;
  const before = (minutes: number) =>
    new Date(Date.now() - minutes * minute).toISOString();
  // A launch from this many minutes ago, as Ducky keeps it.
  function add(minutes: number, more: Partial<Assignment> = {}) {
    const requestId = crypto.randomUUID();
    const record = {
      ...{ requestId, projectId: w.project.id, orchestrator: "paseo" },
      ...{ provider: "codex", profile: "auto", status: "started" },
      ...{ createdAt: before(minutes), previousUpdate: String(added++) },
      ...(!more.existingAgentId && { agentId: "old-" + requestId }),
      ...more,
    };
    w.sql(
      "INSERT INTO assignments VALUES (?,?,?,?)",
      ...[requestId, record.projectId, "digest", JSON.stringify(record)],
    );
    return requestId;
  }
  const end = (id: string, minutes: number, outcome: End = "finished") =>
    w.sql(
      `INSERT INTO resultEnds VALUES (?,?,'${outcome}',0)`,
      ...[id, before(minutes)],
    );
  const ask = (id: string, since: number, until?: number) =>
    until === undefined
      ? w.sql(
          "INSERT INTO resultQuestions VALUES (?,?,NULL)",
          ...[id, before(since)],
        )
      : w.sql(
          "INSERT INTO resultQuestions VALUES (?,?,?)",
          ...[id, before(since), before(until)],
        );
  return {
    ...{ w, add, ask, end },
    // Steps that took 1 minute, 2 minutes and so on, long ago.
    earlier(count: number, more: Partial<Assignment> = {}, outcome?: End) {
      for (let n = 1; n <= count; n++) end(add(1000 + n, more), 1000, outcome);
    },
    async work() {
      const { requestId } = await w.launch({
        ...{ ...w.approved(), workflow: undefined },
      });
      return { id: requestId, agent: w.agent(requestId) };
    },
    async times() {
      await w.observe();
      return (await w.read()).times!;
    },
    // What the results record of each agent.
    async note() {
      await w.observe();
      await w.noted();
    },
  };
}

const usual = { from: 3 * minute, to: 18 * minute };

test("A step at work has its start and its usual time, whoever did the others", async (t) => {
  const f = await start(t);
  f.earlier(10, { botId: uuid(8) });
  f.earlier(20, { botId: uuid(9) });
  const { id } = await f.work();
  const startedAt = new Date().toISOString();
  f.w.pass(5);
  const { waits, working } = await f.times();
  assert.deepEqual(waits, []);
  const [{ usual: known, ...step }] = working;
  assert.deepEqual(step, {
    ...{ id, taskId: "example/app#1", botId: uuid(1), use: "auto" },
    ...{ startedAt, asked: 0 },
  });
  // Of 1 to 10 minutes and of 1 to 20 minutes.
  assert.deepEqual(known, { from: 2 * minute, to: 17 * minute });
});

test("Only the steps of the same work that ended well count", async (t) => {
  const f = await start(t);
  const other = await f.w.addProject();
  f.earlier(19);
  f.earlier(20, { projectId: other.id });
  f.earlier(20, { profile: "reviewer" });
  for (const outcome of ["failed", "stopped", "unsure"] as const)
    f.earlier(2, {}, outcome);
  await f.work();
  assert.equal((await f.times()).working[0].usual, undefined);
  f.end(f.add(1020), 1000);
  assert.deepEqual((await f.times()).working[0].usual, usual);
});

test("The time of a question is not in the work, also after a restart", async (t) => {
  const f = await start(t);
  const { w } = f;
  const { agent } = await f.work();
  w.pass(10);
  w.set(agent, { status: "waiting" });
  const since = new Date().toISOString();
  await f.note();
  w.pass(30);
  const [step] = (await f.times()).working;
  assert.deepEqual([step.waitsSince, step.asked], [since, 30 * minute]);
  w.set(agent, { status: "running" });
  await f.note();
  w.pass(5);
  const after = async () => {
    const [{ asked, waitsSince }] = (await f.times()).working;
    return [asked, waitsSince];
  };
  assert.deepEqual(await after(), [30 * minute, undefined]);
  await w.restart();
  assert.deepEqual(await after(), [30 * minute, undefined]);
  // It asks again, and Ducky did not record the new question yet.
  w.set(agent, { status: "waiting" });
  const [{ waitsSince }] = (await w.read()).times!.working;
  assert.ok(waitsSince);
  assert.notEqual(waitsSince, since);
});

// The agent ended its turn 40 minutes ago with a question, and got its answer 10 minutes ago.
async function answered(t: TestContext, ended = true) {
  const f = await start(t);
  f.earlier(20);
  const first = f.add(60, { botId: uuid(9), taskId: "example/app#2" });
  if (ended) f.end(first, 40);
  f.add(10, { profile: "block-fixer", existingAgentId: "old-" + first });
  f.w.state.agents.push({
    ...{ id: "old-" + first, tool: "paseo", provider: "codex" },
    ...{ title: "Work", parsableTitle: "", status: "running" },
    ...{ updatedAt: new Date().toISOString(), cwd: f.w.root, path: f.w.root },
    ...{ reusable: true },
  });
  return { ...f, first };
}

test("The work after an answer is the same step, without the wait", async (t) => {
  const f = await answered(t);
  const [step] = (await f.times()).working;
  assert.deepEqual(
    [step.id, step.use, step.botId, step.taskId, step.asked, step.usual],
    [f.first, "auto", uuid(9), "example/app#2", 30 * minute, usual],
  );
  assert.equal(Date.now() - Date.parse(step.startedAt), 60 * minute);
});

test("An answer that came at once leaves no wait", async (t) => {
  const f = await answered(t, false);
  const [step] = (await f.times()).working;
  assert.deepEqual([step.id, step.asked], [f.first, 0]);
});

test("A question that was never closed stops with its turn", async (t) => {
  const f = await answered(t);
  // 10 minutes inside the turn, then 30 until the answer.
  f.ask(f.first, 50);
  assert.equal((await f.times()).working[0].asked, 40 * minute);
});

test("A question without an end of its turn stops with the answer", async (t) => {
  const f = await answered(t, false);
  f.ask(f.first, 50);
  assert.equal((await f.times()).working[0].asked, 40 * minute);
});

test("A step with an answer counts once, when its last turn ended well", async (t) => {
  const f = await start(t);
  f.earlier(19);
  // One minute of work, then an hour until the answer.
  const first = f.add(1061);
  f.end(first, 1060);
  const existingAgentId = "old-" + first;
  const second = f.add(1000, { profile: "block-fixer", existingAgentId });
  await f.work();
  const known = async () => (await f.times()).working[0].usual;
  assert.equal(await known(), undefined);
  f.end(second, 1000, "failed");
  assert.equal(await known(), undefined);
  f.w.sql("UPDATE resultEnds SET outcome='finished' WHERE requestId=?", second);
  assert.deepEqual(await known(), { from: 2 * minute, to: 17 * minute });
});

test("The usual time comes from the last steps", async (t) => {
  const f = await start(t);
  for (let n = 0; n < 50; n++) f.end(f.add(510), 500);
  // Older ones, that Ducky recorded later.
  for (let n = 0; n < 50; n++) f.end(f.add(960), 900);
  await f.work();
  const same = { from: 10 * minute, to: 10 * minute };
  assert.deepEqual((await f.times()).working[0].usual, same);
});

test("A step whose agent failed goes on when the agent works again", async (t) => {
  const f = await start(t);
  const { id } = await f.work();
  f.end(id, 0, "failed");
  assert.deepEqual(
    (await f.w.read()).times!.working.map((w) => w.id),
    [id],
  );
});

test("Answers have no usual time of their own", async (t) => {
  const f = await start(t);
  for (let n = 1; n <= 20; n++) {
    const first = f.add(1100, { profile: "reviewer" });
    f.end(first, 1090);
    const existingAgentId = "old-" + first;
    f.end(f.add(1080, { profile: "block-fixer", existingAgentId }), 1000);
  }
  await f.work();
  assert.equal((await f.times()).working[0].usual, undefined);
});

test("Nobody knows the time of an agent whose tool does not answer", async (t) => {
  const f = await start(t);
  await f.work();
  assert.equal((await f.times()).working.length, 1);
  f.w.state.down = ["paseo"];
  assert.deepEqual((await f.times()).working, []);
});

test("A start that nobody confirmed has no time", async (t) => {
  const f = await start(t);
  const { id } = await f.work();
  f.w.sql(
    `UPDATE assignments SET record=json_set(record,'$.status','uncertain')
      WHERE requestId=?`,
    id,
  );
  assert.deepEqual((await f.times()).working, []);
});

test("What an agent does after its step is other work", async (t) => {
  const f = await start(t);
  const { agent } = await f.work();
  f.w.end(agent);
  f.w.pass(3);
  await f.note();
  f.w.set(agent, { status: "running" });
  assert.deepEqual((await f.times()).working, []);
});

test("Two reviewers at work are two steps of one workflow", async (t) => {
  const w = await world(t, { ...automatic, review: [uuid(2), uuid(5)] });
  const { requestId, workflow } = await w.reviewing();
  await w.observe();
  const { working } = (await w.read()).times!;
  assert.deepEqual(
    working.map(({ botId, id, runId }) => [id, botId, runId]).sort(),
    workflow!.review!.map((r) => [r.requestId, r.bot!.id, requestId]).sort(),
  );
});

test("A workflow says what it waits for, and since when", async (t) => {
  const w = await world(t, { ...automatic, review: undefined });
  w.state.listed = true;
  const { requestId: runId } = await w.reviewing({
    ...{ ...mergeable, ci: "pending" },
  });
  await w.noted();
  const waits = async () => {
    await w.observe();
    return (await w.read()).times!.waits;
  };
  const since = new Date().toISOString();
  w.pass(5);
  assert.deepEqual(await waits(), [{ runId, for: "ci", since }]);
  w.pull({ ci: "passed" });
  await w.observe();
  await w.noted();
  const passed = new Date().toISOString();
  w.pass(5);
  assert.deepEqual(await waits(), [{ runId, for: "you", since: passed }]);
  await w.post("workflows", { type: "dismiss", id: runId });
  assert.deepEqual(await waits(), []);
});

test("A workflow that waits for a place says so", async (t) => {
  const w = await written(t);
  await w.limit({ type: "mac", running: 1 });
  // Another agent takes the only place.
  await w.plan("earlier", {
    ...w.approved({ taskId: "example/app#2" }),
    workflow: undefined,
  });
  w.end("earlier");
  await w.observe();
  await w.observe();
  assert.deepEqual(
    (await w.read()).times!.waits.map((x) => [x.runId, x.for]),
    [[w.request.requestId, "place"]],
  );
});

test("A workflow whose code is ready waits for another task", async (t) => {
  const { l, two } = await waiting(t);
  const waits = async () =>
    (await l.w.read()).times!.waits.find((x) => x.runId === two.id)?.for;
  assert.equal(await waits(), "task");
  // Without a note, its agent updates the branch. A note at another step is something else.
  const change = (sql: string) =>
    l.w.sql(`UPDATE workflowRuns SET record=${sql} WHERE id=?`, two.id);
  change("json_set(record,'$.state.step','code')");
  assert.equal(await waits(), undefined);
  change(
    "json_remove(json_set(record,'$.state.step','update'),'$.state.note')",
  );
  assert.equal(await waits(), undefined);
});
