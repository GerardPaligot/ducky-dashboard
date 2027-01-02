import "../../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { shownBugTests } from "../../../shared/schema/bug-tests.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { answer } from "../server.ts";

const project = "browser";

const read = async (): Promise<Snapshot> =>
  (await answer("/api/page/overview")).json();

const reviewer = (await read()).bots!.find(
  (b) => b.name === "Reviewer" && !b.deleted,
)!;

const show = async (bot = reviewer.id, of = project) => {
  const response = await answer(
    "/api/page/bug-tests?" + new URLSearchParams({ project: of, bot }),
  );
  assert.equal(response.status, 200);
  return shownBugTests.parse(await response.json());
};

const ask = async (value: unknown) => {
  const response = await answer("/api/page/change-bug-test", {
    method: "POST",
    body: JSON.stringify(value),
  });
  return { status: response.status, body: await response.json() };
};

test("the demo has a finished comparison, in the shapes of Ducky", async () => {
  const { missing, tests } = await show();
  assert.equal(missing, 0);
  assert.equal(tests[0].state.kind, "done");
  assert.equal(tests[0].versions.length, 2);
  const { bugs, clear, others, versions } = tests[0].result;
  assert.equal(clear, true);
  versions.forEach((version, i) => {
    assert.ok(version.found <= bugs);
    assert.equal(
      others.filter((o) => o.versions.includes(i)).length,
      version.others,
    );
  });
  const [before, after] = versions;
  assert.equal(
    after.found - before.found,
    after.only.length - before.only.length,
  );
  assert.equal((await show(reviewer.id, "notes")).missing, 10);
});

test("a marked finding is a known bug, and a bug can be taken out", async () => {
  const { bugs, tests } = await show();
  const [{ id, result }] = tests;
  const { label, pull } = result.others[1];
  const mark = { type: "mark", id, pull, label };
  await ask({ ...mark, real: true });
  const after = await show();
  assert.equal(after.bugs.length, bugs.length + 1);
  assert.equal(after.tests[0].result.others[1].marked, true);
  await ask({ ...mark, real: false });
  assert.equal((await show()).bugs.length, bugs.length);
  const [{ findings, pull: number }] = bugs;
  const out = { type: "bug", projectId: project, pull: number, findings };
  await ask({ ...out, out: true });
  assert.equal((await show()).bugs[0].takenOut, true);
  await ask({ ...out, out: false });
  assert.equal((await show()).bugs[0].takenOut, false);
});

test("a test of the demo runs, ends and can be stopped", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const start = () =>
    ask({
      ...{ type: "start", projectId: project, botId: reviewer.id, pulls: 3 },
      requestId: crypto.randomUUID(),
    });
  assert.equal((await start()).status, 200);
  assert.equal((await show()).tests[0].state.kind, "running");
  assert.match((await start()).body.error, /already runs/);
  t.mock.timers.tick(5000);
  const [ended] = (await show()).tests;
  assert.equal(ended.state.kind, "done");
  assert.equal(ended.compared, 3);
  await start();
  const { id } = (await show()).tests[0];
  await ask({ type: "stop", id });
  t.mock.timers.tick(5000);
  assert.equal((await show()).tests[0].state.kind, "stopped");
});

test("one reviewer of the demo has the model of its Implementer", async () => {
  const { bots, sameModel } = await read();
  const name = (id: string) => bots!.find((b) => b.id === id)!.name;
  const shared = sameModel!.map(({ as, botId }) => [name(botId), name(as)]);
  assert.ok(shared.some(([a, b]) => a === "Listener" && b === "Drummer"));
  assert.ok(!shared.some(([a]) => a === "Tuner"));
});
