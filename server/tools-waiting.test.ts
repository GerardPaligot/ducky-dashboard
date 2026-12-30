import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { type ApprovedLaunch } from "../shared/schema/launch.ts";
import { approving, plan as drawing } from "./designs.fixture.ts";
import { usualTools } from "./services.fixture.ts";
import { all, bot, followed, saving, send } from "./team.fixture.ts";
import { teamId } from "../shared/schema/team.ts";
import { waitingForTool } from "../shared/waiting.ts";
import { automatic, review, world, type World } from "./workflows.fixture.ts";

const day = 24 * 60;

const reason =
  "Paseo does not have Codex now. Install it or turn it on there, or choose another tool.";

// Paseo has the tool "codex", or not. An error is a Paseo that says nothing about it.
const offer = (w: Pick<World, "services">, has: boolean | Error) => {
  w.services.orchestrators.find((o) => o.id === "paseo")!.tools = async () => {
    if (has instanceof Error) throw has;
    return (await usualTools()).filter(({ id }) => has || id !== "codex");
  };
};

async function look(w: World, minutes = 1) {
  w.pass(minutes);
  await w.observe();
}

const isStarted = (w: World, { requestId }: { requestId: string }) =>
  w.state.started.some((s) => s.requestId === requestId);

const plan = (w: World, after: string, provider = "codex") =>
  w.plan(after, {
    ...w.approved({ bot: undefined, provider, taskId: w.addTask() }),
    workflow: undefined,
  });

async function stateOf(w: World, { requestId }: ApprovedLaunch) {
  const { plans, workflows } = await w.read();
  return [...plans!.list, ...workflows!.runs].find((r) => r.id === requestId)!
    .state;
}

async function waitOf(w: World, request: ApprovedLaunch) {
  const state = await stateOf(w, request);
  assert.ok(state.kind === "waiting", JSON.stringify(state));
  // Each minute would change it, and every page would read again.
  if (state.queue?.tool)
    assert.equal((state as { heldUntil?: string }).heldUntil, undefined);
  return { step: undefined, ...state };
}

const told = async (w: World) =>
  (await w.read()).activity!.filter((a) => a.kind === "tool-missing");

const start = (t: TestContext) => world(t, automatic);

test("A planned start waits for a missing tool, longer than a plan may wait, and then goes on", async (t) => {
  const w = await start(t);
  const request = await plan(w, "before");
  offer(w, false);
  w.end("before");
  await look(w);
  const { note, queue } = await waitOf(w, request);
  assert.equal(note, reason);
  assert.deepEqual(
    [queue!.tool, queue!.by, queue!.account],
    [{ orchestrator: "paseo", provider: "codex" }, undefined, undefined],
  );
  for (let days = 0; days < 20; days++) await look(w, day);
  await waitOf(w, request);
  await w.restart();
  await look(w);
  assert.ok(!isStarted(w, request));
  offer(w, true);
  await look(w);
  assert.ok(isStarted(w, request));
});

test("A start whose tool is missing keeps nobody else back, and has its rank again after", async (t) => {
  const w = await start(t);
  await w.limit({ type: "mac", running: 1 });
  const first = await plan(w, "before");
  offer(w, false);
  w.end("before");
  await look(w);
  const other = await plan(w, "later", "claude");
  w.state.otherAccounts = ["claude"];
  w.end("later");
  await look(w);
  assert.ok(isStarted(w, other));
  const younger = await plan(w, "last", "claude");
  w.end("last");
  await look(w);
  assert.equal((await waitOf(w, younger)).queue!.by, "mac");
  offer(w, true);
  w.pass(1);
  w.end(w.agent(other.requestId));
  await w.observe();
  await look(w);
  assert.ok(isStarted(w, first));
  assert.ok(!isStarted(w, younger));
});

test("A silent orchestrator makes no tool missing", async (t) => {
  const w = await start(t);
  const request = await plan(w, "before");
  offer(w, false);
  await look(w);
  offer(w, Error("private"));
  w.end("before");
  await look(w);
  assert.ok(isStarted(w, request));
});

test("The reviewers of a workflow wait for their tool, and the owner hears once of two tasks", async (t) => {
  const w = await start(t);
  const request = await w.launch();
  w.write(request);
  await look(w);
  w.end(w.agent(request.requestId));
  w.openPull(request);
  const other = await plan(w, "before");
  offer(w, false);
  w.end("before");
  const started = w.state.started.length;
  await look(w);
  await look(w);
  for (const one of [request, other]) {
    const { note, queue } = await waitOf(w, one);
    assert.equal(note, reason);
    assert.equal(queue!.tool!.provider, "codex");
  }
  assert.equal(w.state.started.length, started);
  const [news, ...others] = await told(w);
  assert.deepEqual(others, []);
  assert.deepEqual([news.title, news.detail], ["Codex", reason]);
  await w.restart();
  await look(w, 60);
  assert.equal((await told(w)).length, 1);
  await look(w, 20 * day);
  offer(w, true);
  await look(w);
  await look(w);
  // The time that it waited is no reason to stop.
  await waitOf(w, request);
  assert.ok(isStarted(w, other));
  assert.ok(w.state.started.length > started);
  // Gone again, so this is news.
  const third = await plan(w, "third");
  offer(w, false);
  w.end("third");
  await look(w);
  await look(w);
  await waitOf(w, third);
  assert.notEqual((await told(w))[0].id, news.id);
});

// A run with two reviewers. The tool of the one with this number is missing.
async function reviewed(w: World, gone: 0 | 1) {
  w.state.otherAccounts = ["claude"];
  const hired = await w.hire(2);
  const here = hired[1 - gone];
  Object.assign(here, {
    settings: { ...here.settings, provider: "claude", account: "claude" },
  });
  await w.post("bots", { type: "save", bots: [here] });
  const request = await w.launch(w.approved());
  w.write(request);
  w.openPull(request);
  offer(w, false);
  return request;
}

for (const gone of [0, 1] as const)
  test(`The reason of reviewer ${gone + 1}, whose tool is missing, is shown while the other works`, async (t) => {
    const w = await start(t);
    await w.limit({ type: "mac", running: "none" });
    const request = await reviewed(w, gone);
    await look(w);
    await look(w);
    const reviewers = request.workflow!.review!;
    assert.deepEqual(
      reviewers.map((r) => isStarted(w, r)),
      [gone === 1, gone === 0],
    );
    const { note, queue } = await waitOf(w, request);
    assert.deepEqual([note, queue!.tool?.provider], [reason, "codex"]);
  });

test("A reviewer whose tool is back goes before a younger start that waits for a place", async (t) => {
  const w = await start(t);
  await w.limit({ type: "mac", running: 1 });
  const request = await reviewed(w, 0);
  await look(w);
  await look(w);
  const [one, two] = request.workflow!.review!;
  assert.ok(isStarted(w, two) && !isStarted(w, one));
  const younger = await plan(w, "last", "claude");
  w.end("last");
  await look(w);
  assert.equal((await waitOf(w, younger)).queue!.by, "mac");
  w.end(review(request, 1));
  offer(w, true);
  await look(w);
  assert.ok(isStarted(w, one) && !isStarted(w, younger));
});

test("A design whose builder has no tool is in the list of what waits", async (t) => {
  const s = await approving(t);
  await s.start();
  s.write(drawing());
  s.rest();
  offer(s, false);
  await s.look();
  const data = await s.read();
  assert.equal(data.designs![0].note, reason);
  assert.deepEqual(
    waitingForTool(data).map(({ item, tool }) => [item, tool.provider]),
    [["Design:" + data.designs![0].id, "codex"]],
  );
});

test("My team names a tool that is missing, and changes the other projects", async (t) => {
  const { w } = await followed(t);
  offer(w, false);
  w.pass(1);
  const theirs = await bot(w, teamId, "Bot 1");
  const { body, status } = await send(
    w,
    all(
      saving({
        ...theirs,
        settings: { ...theirs.settings, model: "other-model" },
      }),
    ),
  );
  assert.equal(status, 200, JSON.stringify(body));
  assert.match(JSON.stringify(body), /Bot 1: Paseo does not have Codex now/);
});

test("A click gets the reason, and nothing starts", async (t) => {
  const w = await start(t);
  offer(w, false);
  w.pass(1);
  const refused = await w.post("launch", w.approved({ bot: undefined }));
  assert.equal(refused.status, 409);
  assert.equal((refused.body as { error: string }).error, reason);
  const accounts = await w.get("accounts?orchestrator=paseo&provider=codex");
  assert.equal(accounts.status, 409);
  assert.deepEqual(w.state.started, []);
});

test("A message to the author waits for the tool of its agent", async (t) => {
  const w = await start(t);
  const request = await w.launch();
  w.write(request);
  offer(w, false);
  await look(w);
  const { note, queue, step } = await waitOf(w, request);
  assert.deepEqual([note, step], [reason, "open"]);
  assert.equal(queue!.tool!.provider, "codex");
  assert.deepEqual(w.state.sent, []);
  offer(w, true);
  await look(w);
  assert.equal(w.state.sent.length, 1);
});
