import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { type ApprovedLaunch } from "../shared/schema/launch.ts";
import { approving, plan as drawing } from "./designs.fixture.ts";
import { usualTools } from "./services.fixture.ts";
import { all, bot, followed, saving, send } from "./team.fixture.ts";
import { orchestratorNames } from "../shared/schema/tools.ts";
import { teamId } from "../shared/schema/team.ts";
import { waitingForTool } from "../shared/waiting.ts";
import { automatic, review, world, type World } from "./workflows.fixture.ts";

const day = 24 * 60;

const reason =
  "Paseo does not have Codex now. Install it or turn it on there, or choose another tool.";

// Paseo has the tool "codex", or not. An error is a Paseo that says nothing about it. `slow`
// is how long the command takes, in milliseconds.
const offer = (w: Pick<World, "services">, has: boolean | Error, slow = 0) => {
  w.services.orchestrators.find((o) => o.id === "paseo")!.tools = async () => {
    if (slow) await sleep(slow);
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

test("A start waits when its tool goes away while the list is still being read", async (t) => {
  const w = await start(t);
  const request = await w.launch();
  w.write(request);
  await look(w);
  w.end(w.agent(request.requestId));
  w.openPull(request);
  const planned = await plan(w, "before");
  w.end("before");
  const started = w.state.started.length;
  // The places are given with the list of before.
  offer(w, false, 200);
  await look(w);
  for (const one of [request, planned])
    assert.equal((await waitOf(w, one)).note, reason);
  await look(w);
  for (const one of [request, planned])
    assert.equal((await waitOf(w, one)).queue!.tool!.provider, "codex");
  assert.equal(w.state.started.length, started);
  offer(w, true);
  await look(w);
  await look(w);
  assert.ok(isStarted(w, planned));
  assert.ok(isStarted(w, request.workflow!.review![0]));
});

for (const tool of ["paseo", "orca"] as const)
  test(`A tool that Ducky never heard of works in ${orchestratorNames[tool]}, and what needs it waits while it is gone`, async (t) => {
    const w = await world(t, automatic, tool);
    const sample = {
      orchestrator: tool,
      provider: "sample",
      account: "sample",
    };
    w.state.otherAccounts = ["sample"];
    // The other orchestrator keeps it, and Ducky never goes there instead.
    const list = (has: boolean) => {
      for (const o of w.services.orchestrators)
        o.tools = async () => [
          ...(await usualTools()),
          ...(has || o.id !== tool ? [{ id: "sample", name: "Sample" }] : []),
        ];
    };
    list(true);
    await look(w);
    const planned = (after: string) => {
      const job = { profile: "custom", instructions: "Look at it." } as const;
      const request = { ...sample, ...job, bot: undefined };
      return w.plan(after, {
        ...w.approved({ ...request, taskId: w.addTask() }),
        workflow: undefined,
      });
    };
    const began = ({ requestId }: { requestId: string }) => {
      const input = w.state.started.find((s) => s.requestId === requestId);
      const agent = w.state.agents.find((a) => a.id === w.agent(requestId));
      return [input?.provider, input?.account, agent?.tool];
    };
    const itself = ["sample", "sample", tool];

    const first = await planned("one");
    w.end("one");
    await look(w);
    assert.deepEqual(began(first), itself);
    w.end(w.agent(first.requestId));

    await w.hire(2, { settings: sample });
    await w.limit({ type: "mac", running: 1 });
    const run = await w.launch(w.approved());
    const [done, next] = run.workflow!.review!;
    w.write(run);
    w.openPull(run);
    await look(w);
    await look(w);
    assert.deepEqual(began(done), itself);
    assert.ok(!isStarted(w, next));

    const second = await planned("two");
    w.end("two");
    list(false);
    w.end(w.agent(done.requestId));
    await w.limit({ type: "mac", running: 3 });
    const started = w.state.started.length;
    await look(w);
    await look(w);
    const gone = `${orchestratorNames[tool]} does not have Sample now. Install it or turn it on there, or choose another tool.`;
    const waits = async () => {
      for (const one of [run, second]) {
        const { note, queue } = await waitOf(w, one);
        assert.equal(note, gone);
        assert.deepEqual(queue!.tool, {
          ...{ orchestrator: tool, provider: "sample" },
        });
      }
      assert.equal(w.state.started.length, started);
      assert.deepEqual(w.state.sent, []);
      assert.deepEqual(
        (await told(w)).map((a) => [a.title, a.detail]),
        [["Sample", gone]],
      );
    };
    await waits();
    await w.restart();
    await look(w, day);
    await waits();

    list(true);
    await look(w);
    await look(w);
    assert.deepEqual([began(next), began(second)], [itself, itself]);
    assert.equal(w.state.started.length, started + 2);
    assert.equal((await told(w)).length, 1);
    w.end(w.agent(next.requestId));
    await look(w);
    // Its comments can come a little later.
    await look(w, 3);
    assert.equal(await w.at(), "ready");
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

test("The missing tool of one reviewer is the reason, also after another one whose orchestrator is silent", async (t) => {
  const w = await start(t);
  const [first] = await w.hire(2);
  Object.assign(first, {
    settings: { ...first.settings, orchestrator: "orca" },
  });
  await w.post("bots", { type: "save", bots: [first] });
  const request = await w.launch(w.approved());
  w.write(request);
  w.openPull(request);
  w.state.down = ["orca"];
  offer(w, false);
  await look(w);
  await look(w);
  const { note, queue } = await waitOf(w, request);
  assert.deepEqual([note, queue!.tool?.provider], [reason, "codex"]);
});

test("A reviewer whose tool is back goes before a younger start that waits for a place", async (t) => {
  const w = await start(t);
  await w.limit({ type: "mac", running: 1 });
  w.state.otherAccounts = ["claude"];
  const [, here] = await w.hire(2);
  Object.assign(here, {
    settings: { ...here.settings, provider: "claude", account: "claude" },
  });
  await w.post("bots", { type: "save", bots: [here] });
  const request = await w.launch(w.approved());
  w.write(request);
  w.openPull(request);
  offer(w, false);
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
