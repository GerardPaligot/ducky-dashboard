import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { answer, back, checking } from "./final.fixture.ts";
import {
  automatic,
  review,
  thread,
  uuid,
  world,
  type World,
} from "./workflows.fixture.ts";

// The name of each agent in its tool, in the order of the starts.
const namesOf = (w: World) =>
  w.state.started.map((s) => w.state.names[w.agent(s.requestId)]);

// An author, three reviewers and a bot that fixed their findings.
async function fixed(t: TestContext, tool: OrchestratorId, nameless = false) {
  const review3 = [2, 5, 6].map(uuid);
  const bots = { review: review3, fix: uuid(3), conflicts: uuid(4) };
  const w = await world(t, { ...automatic, ...bots }, tool);
  w.state.nameless = nameless;
  const request = await w.reviewing({
    ...{ conflicts: false, baseRefOid: "c".repeat(40), mine: true },
  });
  w.state.listed = true;
  w.state.threads = [thread(501)];
  for (const place of [0, 1, 2]) w.end(review(request, place));
  w.pass(3);
  await w.observe();
  await w.observe();
  assert.equal(await w.at(), "waiting fix");
  w.end(w.agent(request.workflow!.fix!.requestId));
  w.state.threads[0].resolved = true;
  w.pass(3);
  await w.observe();
  assert.equal(await w.at(), "ready");
  return w;
}

for (const tool of ["paseo", "orca"] as const)
  test(`Each agent of a workflow in ${tool} has its task and its bot in its name`, async (t) => {
    const w = await fixed(t, tool);
    // The message that asked for the pull request changed nothing.
    assert.equal(w.state.sent.length, 1);
    w.pull({ conflicts: true });
    await w.observe();
    assert.deepEqual(
      namesOf(w),
      [1, 2, 5, 6, 3, 4].map((n) => "#1 · Bot " + n),
    );
    const { agents } = await w.read();
    assert.ok(agents.every((a) => !a.unnamed));
  });

test("A workflow in Orca goes on without the names that Orca refuses", async (t) => {
  const w = await fixed(t, "orca", true);
  assert.equal(w.state.started.length, 5);
  assert.deepEqual(w.state.names, {});
  const { agents } = await w.read();
  assert.equal(agents.filter((a) => a.unnamed).length, 5);
});

test("The author keeps its name when it gets the findings", async (t) => {
  const w = await world(t, automatic, "orca");
  const request = await w.reviewing();
  const { names } = w.state;
  w.state.names = {};
  w.state.threads = [thread(501)];
  w.end(review(request));
  w.pass(3);
  await w.observe();
  assert.equal(w.state.sent.length, 2);
  assert.equal(names[w.agent(request.requestId)], "#1 · Bot 1");
  assert.deepEqual(w.state.names, {});
  const { agents, assignments } = await w.read();
  assert.ok(agents.every((a) => !a.unnamed));
  assert.ok(assignments!.every((a) => !a.unnamed));
});

test("A step that reads no task takes its title from the workflow", async (t) => {
  const w = await fixed(t, "paseo");
  // The same workflow for a task in Asana, whose title a step cannot read any more.
  const id = "1200000000000001";
  w.sql(
    `UPDATE workflowRuns SET record = json_set(record, '$.taskId', ?,
      '$.next.conflicts.taskId', ?, '$.title', ?)`,
    ...[id, id, "Add a dark theme preference"],
  );
  w.pull({ conflicts: true });
  await w.observe();
  assert.equal(namesOf(w).at(-1), "Add a dark theme… · Bot 4");
});

test("A final check and the bot that finishes the work have the task in their name", async (t) => {
  const w = await checking(t, { heal: true });
  await answer(w, { ...back, to: "ci" });
  await w.observe();
  assert.deepEqual(namesOf(w), ["#1 · Bot 1", "#1 · Bot 30", "#1 · Medic"]);
});
