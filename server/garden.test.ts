import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { gardenPath } from "../shared/garden.ts";
import { withoutList } from "../shared/tasks.ts";
import { ask, keyOf } from "./final.fixture.ts";
import { cleaner, cleanup, gardener, observed } from "./garden.fixture.ts";
import { automatic, minute } from "./workflows.fixture.ts";

test("A click starts one agent that reads the default branch, and two clicks too", async (t) => {
  const g = await gardener(t);
  g.merge(2);
  const both = await Promise.all([g.look(), g.look()]);
  assert.deepEqual(both.map((a) => a.status).sort(), [200, 409]);
  assert.equal(g.gardeners().length, 1);
  assert.match((await g.look()).body.error, /already looks/);
  const [{ prompt }] = g.gardeners();
  assert.match(prompt, /^Be kind\.$/m);
  assert.match(prompt, /At the end, this worktree has no change/);
  const { body, status } = await g.askGardener();
  assert.equal(status, 200);
  assert.match(body.commit, /^[a-f0-9]{40}$/);
  assert.equal(body.from, undefined);
  assert.deepEqual(
    body.pullRequests.map((p: { number: number }) => p.number),
    [102, 101],
  );
  assert.deepEqual([body.refused, body.already], [[], []]);
  assert.deepEqual(body.openWork, { work: [], unread: 0 });
  // The next look starts from the commit of this one.
  const { commit } = body;
  await g.askGardener({ cleanups: [] });
  g.end(g.agent(g.gardeners()[0].requestId));
  g.files({ "src/new.ts": "new\n" });
  g.merge(1);
  assert.equal((await g.look()).status, 200);
  const next = (await g.askGardener()).body;
  assert.equal(next.from, commit);
  assert.notEqual(next.commit, commit);
  assert.deepEqual(
    next.pullRequests.map((p: { number: number }) => p.number),
    [103],
  );
});

test("The key opens only the address of the Gardener", async (t) => {
  const g = await gardener(t);
  await g.look();
  const key = keyOf(g.gardeners()[0].prompt);
  const read = await ask(g, undefined, key, "/api/snapshot");
  assert.equal(read.status, 403);
  assert.equal(
    (await ask(g, { type: "look" }, key, "/api/garden")).status,
    403,
  );
  assert.equal(
    (await ask(g, undefined, "x".repeat(43), gardenPath)).status,
    401,
  );
  assert.equal(
    (await g.post("garden/agent", { cleanups: [] })).status,
    401,
    "The token of the page",
  );
  assert.ok(!JSON.stringify(await g.read()).includes(key));
  // The key is over with its look.
  await g.askGardener({ cleanups: [] });
  assert.equal((await g.askGardener()).status, 401);
});

test("Nothing starts without a Gardener, without the merges or without the default branch", async (t) => {
  const g = await gardener(t);
  g.state.githubDown = true;
  const blind = await g.look();
  assert.equal(blind.status, 502);
  assert.match(blind.body.error, /could not read the merged pull requests/);
  g.state.githubDown = false;
  const { defaultBranch } = g.services.git;
  g.services.git.defaultBranch = async () => null;
  const lost = await g.look();
  assert.equal(lost.status, 502);
  assert.match(lost.body.error, /Set origin\/HEAD/);
  g.services.git.defaultBranch = defaultBranch;
  await g.post("bots", { type: "delete", id: cleaner });
  assert.match((await g.look()).body.error, /no Gardener/);
  assert.equal(g.gardeners().length, 0);
  assert.equal(await g.last(), undefined);
});

test("A project without a code service has nothing to look at", async (t) => {
  const g = await gardener(t);
  const changed = await g.post("projects/services", {
    ...{ projectId: g.projectId, tools: ["paseo", "orca"] },
    ...{ code: "none", tasks: withoutList(g.root) },
  });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  for (const answer of [await g.look(), await g.starts(5)]) {
    assert.equal(answer.status, 409);
    assert.match(answer.body.error, /needs a project with a code service/);
  }
  assert.equal(g.gardeners().length, 0);
});

test("An agent that ends without an answer stops its look, and a click starts another", async (t) => {
  const g = await gardener(t);
  await g.look();
  g.end(g.agent(g.gardeners()[0].requestId));
  await observed(g, 10);
  await observed(g, 10);
  const { id, state } = await g.last();
  assert.equal(state.kind, "stopped");
  assert.equal((await g.sendGarden({ type: "close", id })).status, 200);
  assert.equal(await g.last(), undefined);
  assert.equal((await g.look()).status, 200);
  assert.equal(g.gardeners().length, 2);
});

test("A look starts by itself only when it is on, and after enough merges", async (t) => {
  const g = await gardener(t);
  g.merge(5);
  await observed(g);
  assert.equal(g.gardeners().length, 0);
  assert.equal((await g.starts(5)).status, 200);
  assert.deepEqual((await g.shown()).starts, [
    { projectId: g.projectId, after: 5 },
  ]);
  await observed(g);
  assert.equal(g.gardeners().length, 1);
  await g.askGardener({ cleanups: [] });
  g.end(g.agent(g.gardeners()[0].requestId));
  g.merge(4);
  await observed(g, 61);
  assert.equal(g.gardeners().length, 1);
  g.merge(1);
  await observed(g, 61);
  assert.equal(g.gardeners().length, 2);
  // The proposals wait for the owner, so nothing starts.
  await g.askGardener({ cleanups: [cleanup("Water once")] });
  g.end(g.agent(g.gardeners()[1].requestId));
  g.merge(9);
  await observed(g, 61);
  assert.equal(g.gardeners().length, 2);
  assert.equal((await g.last()).state.kind, "proposed");
  assert.match((await g.look()).body.error, /Decide about the last cleanups/);
  // Closing it would hide them.
  const { id } = await g.last();
  assert.equal((await g.sendGarden({ type: "close", id })).status, 409);
  await g.starts(null);
  assert.deepEqual((await g.shown()).starts, []);
});

test("A look that failed does not start again without a click", async (t) => {
  const g = await gardener(t);
  g.merge(5);
  await g.starts(5);
  await observed(g);
  g.end(g.agent(g.gardeners()[0].requestId));
  await observed(g, 10);
  await observed(g, 10);
  const { id, state } = await g.last();
  assert.equal(state.kind, "stopped");
  g.merge(9);
  await observed(g, 61);
  assert.equal(g.gardeners().length, 1);
  // The owner saw it, and only what was merged since it began counts.
  await g.sendGarden({ type: "close", id });
  await observed(g, 61);
  assert.equal(g.gardeners().length, 2);
});

test("A look without a click waits for a place, an account and the switch", async (t) => {
  const g = await gardener(t, automatic);
  const waits = async () => {
    const { state } = await g.last();
    return state.kind === "waiting" ? state : undefined;
  };
  g.merge(5);
  await g.limit({ type: "mac", running: 1 });
  const before = await g.launch();
  g.write(before);
  g.openPull(before);
  await observed(g);
  await g.starts(5);
  await observed(g);
  assert.equal((await waits())?.queue?.by, "mac");
  await g.limit({ type: "mac", running: "none" });
  const at = new Date().toISOString();
  const resetsAt = new Date(Date.now() + 60 * minute).toISOString();
  g.state.quotas.paseo = [
    {
      ...{ provider: "codex", account: "codex", at },
      windows: [{ kind: "session", used: 95, resetsAt }],
    },
  ];
  await observed(g);
  await observed(g);
  assert.equal((await waits())?.queue?.account?.account, "codex");
  g.state.quotas.paseo = [];
  await g.post("plans", { type: "pause", paused: true });
  await observed(g, 61);
  assert.equal((await waits())?.queue?.by, "switch");
  assert.equal(g.gardeners().length, 0);
  await g.post("plans", { type: "pause", paused: false });
  await observed(g);
  assert.equal(g.gardeners().length, 1);
  const { state } = await g.last();
  assert.equal(state.kind, "working");
});

test("The merges that came while a look waited do not count for the next one", async (t) => {
  const g = await gardener(t);
  await g.starts(5);
  g.merge(5);
  await g.post("plans", { type: "pause", paused: true });
  await observed(g);
  g.merge(5);
  await g.post("plans", { type: "pause", paused: false });
  await observed(g);
  assert.equal((await g.askGardener()).body.pullRequests.length, 10);
  await g.askGardener({ cleanups: [] });
  g.end(g.agent(g.gardeners()[0].requestId));
  await observed(g, 61);
  assert.equal(g.gardeners().length, 1);
  g.merge(4);
  await observed(g, 61);
  assert.equal(g.gardeners().length, 1);
  g.merge(1);
  await observed(g, 61);
  assert.equal(g.gardeners().length, 2);
});

for (const isLeft of [false, true])
  test(`A look without a click waits until an accepted cleanup ${isLeft ? "is left" : "has its pull request"}`, async (t) => {
    const g = await gardener(t);
    const [{ id }] = await g.found([cleanup("Water once")]);
    const request = {
      ...(await g.accepting(id)),
      workflow: undefined,
    };
    assert.equal((await g.post("launch", request)).status, 200);
    await g.starts(5);
    g.merge(5);
    const { readOutcomes } = g.services;
    const asked: unknown[] = [];
    g.services.readOutcomes = (repository, wanted, late) => {
      asked.push(late);
      return readOutcomes(repository, wanted, late);
    };
    const note = async () => {
      const { state } = await g.last();
      return state.kind === "waiting" ? state.note : state.kind;
    };
    await observed(g);
    await observed(g);
    assert.match((await note()) ?? "", /still does an accepted cleanup/);
    // It is asked each minute, so it never forces a new read.
    assert.ok(asked.length && !asked.includes("fresh"));
    if (!isLeft) {
      g.write(request);
      g.openPull(request);
    }
    g.end(g.agent(request.requestId));
    await observed(g, 5);
    if (isLeft) {
      assert.match((await note()) ?? "", /Show it again or leave it/);
      const left = await g.sendGarden({ type: "leave", id });
      assert.equal(left.status, 200, JSON.stringify(left.body));
      await observed(g);
    }
    assert.equal(await note(), "working");
    assert.equal(g.gardeners().length, 2);
  });

test("A new choice counts the merges at once, and a look waits for the points", async (t) => {
  const g = await gardener(t);
  g.merge(4);
  await g.starts(5);
  await observed(g);
  g.merge(1);
  await observed(g);
  assert.equal(await g.last(), undefined);
  await g.post("plans", { type: "pause", paused: true });
  await g.starts(5);
  await observed(g);
  assert.equal((await g.last()).state.kind, "waiting");
  await g.post("plans", { type: "pause", paused: false });
  const { limits } = g.services;
  const { level } = limits;
  t.after(() => void (limits.level = level));
  limits.level = () => "reserve";
  await observed(g);
  const { state } = await g.last();
  assert.match((state.kind === "waiting" && state.note) || "", /^Few requests/);
  limits.level = level;
  await observed(g);
  assert.equal((await g.last()).state.kind, "working");
});

test("Turning it off cancels the look that waits, and a click takes its place", async (t) => {
  const g = await gardener(t);
  g.merge(5);
  await g.post("plans", { type: "pause", paused: true });
  await g.starts(5);
  await observed(g);
  assert.equal((await g.last()).state.kind, "waiting");
  await g.starts(null);
  assert.equal(await g.last(), undefined);
  await g.starts(5);
  await observed(g, 61);
  const waiting = await g.last();
  assert.equal(waiting.state.kind, "waiting");
  assert.equal((await g.look()).status, 200);
  const now = await g.last();
  assert.notEqual(now.id, waiting.id);
  assert.equal(now.state.kind, "working");
  assert.equal(g.gardeners().length, 1);
});
