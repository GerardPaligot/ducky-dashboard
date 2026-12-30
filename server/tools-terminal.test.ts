import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { OpenedTerminal, WithoutChat } from "./orchestrators/tools.ts";
import { automatic, world, type World } from "./workflows.fixture.ts";

const opened =
  "Orca opened a terminal in place of a chat, so Ducky cannot read its answer. Look at it there.";
const onlyTerminal =
  "Orca can only open Codex in a terminal, so Ducky cannot read its answers.";

const start = (t: TestContext) => world(t, automatic, "orca");

// Every start in Orca now ends like this. Gives how many there were.
function fails(w: World, problem: () => Error) {
  const orca = w.services.orchestrators.find((o) => o.id === "orca")!;
  const count = { starts: 0 };
  const start = async () => {
    count.starts++;
    throw problem();
  };
  Object.assign(orca, { launch: start, launchIn: start });
  return count;
}

async function look(w: World, minutes = 1) {
  w.pass(minutes);
  await w.observe();
}

const learned = async (w: World) => {
  w.pass(1);
  const { body } = await w.get("tools?orchestrator=orca");
  const { tools } = body as { tools: { id: string; problem?: string }[] };
  return tools.find((tool) => tool.id === "codex")!.problem;
};

test("A terminal in place of a chat is said on its task, and no second agent starts", async (t) => {
  const w = await start(t);
  const count = fails(
    w,
    () => new OpenedTerminal("terminal", "/ducky-test/new"),
  );
  const request = w.approved();
  const answer = await w.post("launch", request);
  assert.equal(answer.status, 200);
  const { assignment } = answer.body as {
    assignment: Record<string, unknown>;
  };
  assert.deepEqual(
    [assignment.status, assignment.terminal, assignment.workspaceId],
    ["uncertain", true, "/ducky-test/new"],
  );
  assert.equal(await learned(w), onlyTerminal);
  for (const restart of [false, true]) {
    if (restart) await w.restart();
    await look(w, 10);
    const [run] = (await w.read()).workflows!.runs;
    assert.ok(run.state.kind === "stopped");
    assert.equal(run.state.reason, opened);
  }
  // The same request again finds its record.
  assert.equal((await w.post("launch", request)).status, 200);
  assert.equal(count.starts, 1);
});

test("A planned start that opened a terminal is not made again, and takes no place", async (t) => {
  const w = await start(t);
  await w.limit({ type: "mac", running: 1 });
  const count = fails(w, () => new OpenedTerminal());
  const plan = (after: string) =>
    w.plan(after, {
      ...w.approved({ bot: undefined, taskId: w.addTask() }),
      workflow: undefined,
    });
  const first = await plan("before");
  w.end("before");
  await look(w);
  await look(w, 30);
  const planOf = async (id: string) =>
    (await w.read()).plans!.list.find((p) => p.id === id)!;
  const { state } = await planOf(first.requestId);
  assert.deepEqual(state, { kind: "unconfirmed", reason: opened });
  assert.equal(count.starts, 1);
  // Also when Orca lists its agent later, because the terminal stays one.
  w.state.agents.push({
    ...{ id: "found", tool: "orca", provider: "codex", account: "codex" },
    ...{ title: "Work", parsableTitle: "", launchId: first.requestId },
    ...{ status: "running", updatedAt: new Date().toISOString() },
    ...{ cwd: w.project.sourceId, path: w.project.sourceId },
    ...{ reusable: false, unread: false },
  });
  await look(w);
  const { assignments } = await w.read();
  const found = assignments!.find((a) => a.agentId === "found");
  assert.deepEqual([found?.status, found?.terminal], ["started", true]);
  assert.deepEqual((await planOf(first.requestId)).state, state);
  // And when Ducky stopped before it saved the state of the plan.
  await w.restart(() =>
    w.sql(
      "UPDATE plans SET record=json_set(record,'$.state',json(?))",
      JSON.stringify({ kind: "waiting" }),
    ),
  );
  await look(w);
  assert.deepEqual((await planOf(first.requestId)).state, state);
  assert.equal(count.starts, 1);
  // Orca did not say why, so the next one can have a chat.
  assert.equal(await learned(w), undefined);
  await plan("later");
  w.end("later");
  await look(w);
  assert.equal(count.starts, 2);
});

test("A start that Orca refuses for want of a chat leaves no record, and a planned one waits", async (t) => {
  const w = await start(t);
  const count = fails(w, () => new WithoutChat("terminal"));
  const planned = await w.plan("before", {
    ...w.approved({ bot: undefined, taskId: w.addTask() }),
    workflow: undefined,
  });
  w.end("before");
  await look(w);
  await look(w);
  const [plan] = (await w.read()).plans!.list;
  assert.ok(plan.state.kind === "waiting");
  assert.equal(plan.state.note, onlyTerminal);
  assert.ok(plan.state.queue!.tool);
  await look(w, 60);
  assert.equal(count.starts, 1);
  const { assignments = [] } = await w.read();
  assert.ok(!assignments.some((a) => a.requestId === planned.requestId));

  const refused = await w.post("launch", w.approved());
  assert.equal(refused.status, 409);
  assert.equal((refused.body as { error: string }).error, onlyTerminal);
  assert.equal(count.starts, 1);
  // The owner checks again, and Orca refuses it again.
  const codex = { orchestrator: "orca", provider: "codex" };
  assert.equal((await w.post("tools", codex)).status, 200);
  const again = await w.post("launch", w.approved());
  assert.equal((again.body as { error: string }).error, onlyTerminal);
  assert.equal(count.starts, 2);
});
