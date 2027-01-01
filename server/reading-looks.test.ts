import { type Known } from "../shared/schema/known.ts";
import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { type ApprovedLaunch } from "../shared/schema/launch.ts";
import {
  type ProfileId,
  profileOf,
  profiles,
} from "../shared/schema/profiles.ts";
import { many } from "./compass.fixture.ts";
import { farWorld } from "./computers/world.fixture.ts";
import { gardener, observed, type Gardener } from "./garden.fixture.ts";
import { jobOf, refuseRequest } from "./launch-request.ts";
import * as lessons from "./lessons.fixture.ts";
import { link } from "./prepared.fixture.ts";
import { makingIn } from "./reading.fixture.ts";
import { memory } from "./repositories.fixture.ts";

// The three looks at a project, from the click to the place where their agent starts.
// `reading.test.ts` has the choice of that place.

const inFolder = /You are in the reading folder of this project, at `([^`]+)`/;

// Where the last agent started.
const last = (g: Pick<Gardener, "agent" | "state">) => {
  const { requestId, prompt } = g.state.started.at(-1)!;
  const { path } = g.state.agents.find((a) => a.launchId === requestId)!;
  return { path: path!, prompt, requestId };
};

const started = async (
  g: Gardener,
  looking: ReturnType<Gardener["look"]> = g.look(),
) => {
  const { body, status } = await looking;
  assert.equal(status, 200, JSON.stringify(body));
  return last(g);
};

const finish = async (g: Gardener) => {
  await g.askGardener({ cleanups: [] });
  g.end(g.agent(last(g).requestId));
};

const begun = async (t: TestContext, ...more: [object?]) => {
  const g = await gardener(t, ...more);
  g.merge(1);
  g.decided(many(6));
  return g;
};

test("The looks of two kinds read in one folder, each with an agent of its own, also after a restart", async (t) => {
  const g = await begun(t);
  const first = await started(g);
  assert.equal(memory.branchOf(first.path), "");
  assert.equal(inFolder.exec(first.prompt)![1], memory.id(g.github));
  assert.doesNotMatch(first.prompt, /worktree of its own|new worktree/);
  await finish(g);
  g.files({ "src/new.ts": "new\n" });
  await g.restart();
  const second = await started(g, g.propose());
  assert.equal(second.path, first.path);
  assert.notEqual(second.requestId, first.requestId);
  assert.equal(memory.id(second.path), memory.id(g.github));
  assert.equal(inFolder.exec(second.prompt)![1], memory.id(g.github));
  assert.equal(makingIn(g.state).asked.length, 1);
  assert.equal(memory.branchOf(g.root), "main");
});

test("A look at the reviews reads in the folder too", async (t) => {
  const { learn, w } = await lessons.start(t);
  assert.equal((await learn()).status, 200);
  const { path, prompt } = last(w);
  assert.equal(path, makingIn(w.state).asked[0].path);
  assert.equal(inFolder.exec(prompt)![1], memory.id(path));
});

test("A look at another commit starts in a worktree at that commit, also when the default branch moves meanwhile", async (t) => {
  const g = await begun(t);
  const first = await started(g);
  const before = memory.id(first.path);
  g.files({ "src/new.ts": "new\n" });
  const commit = memory.id(g.github);
  g.state.queue = async () => {
    g.state.queue = undefined;
    g.files({ "src/later.ts": "later\n" });
  };
  const second = await started(g, g.propose());
  assert.notEqual(second.path, first.path);
  assert.equal(memory.id(second.path), commit);
  assert.ok(second.prompt.includes(commit));
  assert.doesNotMatch(second.prompt, inFolder);
  assert.equal(memory.id(first.path), before);
  assert.notEqual(memory.id(g.github), commit);
});

test("A folder that changes while the start waits gets no agent", async (t) => {
  const g = await begun(t);
  const { path } = await started(g);
  await finish(g);
  g.pass(10);
  const count = g.state.started.length;
  // Orca makes a start wait for its turn.
  const settings = { orchestrator: "orca", account: "codex" };
  const bots = (await g.read()).bots!.map((bot) => ({
    ...{ ...bot, settings: { ...bot.settings, ...settings } },
  }));
  const saved = await g.post("bots", { type: "save", bots });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  let waited: string | undefined;
  g.state.queue = async () => {
    g.state.queue = undefined;
    waited = makingIn(g.state).asked.at(-1)!.path;
    memory.checkout(waited, { create: "mine" });
  };
  const { body, status } = await g.look();
  assert.ok(waited && waited !== path);
  assert.equal(status, 409, JSON.stringify(body));
  assert.match(body.error, /The reading folder changed meanwhile/);
  assert.equal(g.state.started.length, count);
  assert.equal(memory.branchOf(waited), "mine");
});

test("Two projects with one checkout read in one folder", async (t) => {
  const g = await begun(t);
  const { repository, sourceId } = g.project;
  // Each project has its own folder of the checkout.
  const path = join(g.trees, "twin");
  memory.addWorktree(g.root, path, { create: "twin", from: "origin/main" });
  g.state.workspaces.push({ path, root: g.root, name: "Twin", handle: path });
  link(g.dbPath, [
    {
      ...{ name: "Twin", repository, sourceId },
      ...{ workspaceId: path, workspaceName: "Twin" },
      tasks: { tracker: "asana", kind: "project", id: "71" },
    },
  ]);
  // Without work there, only what Ducky knows of every project has it.
  await g.read();
  const known = (await g.get("known")).body as Known;
  const twin = known.projects.find((p) => p.name === "Twin")!;
  assert.ok(twin.id !== g.projectId && twin.sourceId === sourceId);
  const looks = await Promise.all([
    g.look(),
    g.sendGarden({ type: "look", projectId: twin.id }),
  ]);
  for (const { body, status } of looks)
    assert.equal(status, 200, JSON.stringify(body));
  const { asked } = makingIn(g.state);
  assert.equal(asked.length, 1);
  assert.deepEqual(
    g
      .gardeners()
      .map((s) => g.state.agents.find((a) => a.launchId === s.requestId)!.path),
    [asked[0].path, asked[0].path],
  );
});

test("The commit that a look says is the one of the folder", async (t) => {
  const g = await begun(t);
  // Ducky does not know this commit yet.
  memory.commit(g.github, "Later");
  const { path } = await started(g);
  const { body } = await g.askGardener();
  assert.equal(body.commit, memory.id(path));
  assert.equal(body.commit, memory.id(g.github));
  await finish(g);
  memory.commit(g.github, "Later still");
  await started(g, g.propose());
  const { base } = (await g.view()).proposal!;
  assert.equal(base!.commit, memory.id(g.github));
  assert.equal(base!.commit, memory.id(path));
});

test("A restart during a look keeps its folder in place", async (t) => {
  const g = await begun(t);
  const { path } = await started(g);
  const commit = memory.id(path);
  await g.restart();
  g.files({ "src/new.ts": "new\n" });
  assert.notEqual((await started(g, g.propose())).path, path);
  assert.equal(memory.id(path), commit);
});

test("When a tool or the code service is silent, a click says why and a look without a click waits", async (t) => {
  const g = await begun(t);
  const { path } = await started(g);
  await finish(g);
  const commit = memory.id(path);
  const count = g.gardeners().length;
  g.merge(5);
  g.files({ "src/new.ts": "new\n" });
  g.state.down = ["orca"];
  const answer = await g.look();
  assert.equal(answer.status, 409, JSON.stringify(answer.body));
  assert.match(answer.body.error, /Nothing was started\. .*Orca/);
  g.state.down = [];
  const again = memory.fail("slow", "fetchBranch");
  assert.match((await g.look()).body.error, /could not get the latest code/);
  await g.starts(5);
  await observed(g, 61);
  const { state } = await g.last();
  assert.equal(state.kind, "waiting", JSON.stringify(state));
  assert.match(
    (state as { note: string }).note,
    /could not get the latest code/,
  );
  again();
  g.state.down = ["orca"];
  await observed(g);
  assert.equal((await g.last()).state.kind, "waiting");
  assert.equal(g.gardeners().length, count);
  assert.equal(memory.id(path), commit);
  g.state.down = [];
  await observed(g);
  assert.equal(g.gardeners().length, count + 1);
  assert.equal(last(g).path, path);
  assert.equal(memory.id(path), memory.id(g.github));
});

test("A look on another computer reads in a folder there, and a silent one starts nothing", async (t) => {
  const g = await begun(t);
  const far = await farWorld(t, {}, "paseo", { w: g });
  const look = async () => {
    const answer = await g.look();
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    const { path } = far.state.agents.at(-1)!;
    return path!;
  };
  const path = await look();
  assert.match(path, /^\/srv\/trees\/reading-/);
  assert.equal(far.there.repositories.branchOf(far.there.path(path)), "");
  assert.match(far.state.started.at(-1)!.prompt, inFolder);
  assert.deepEqual(makingIn(g.state).asked, []);
  assert.deepEqual(g.state.started, []);
  const { requestId } = far.state.started[0];
  const count = () => far.state.started.length;
  g.sql("DELETE FROM gardenLooks");
  far.set("far-" + requestId, { status: "done" });
  for (const [silence, over] of [
    [() => (far.state.silent = "orca"), () => (far.state.silent = undefined)],
    [
      () => (far.there.state.late = /^git (worktrees|statusOf)/),
      () => (far.there.state.late = undefined),
    ],
  ]) {
    silence();
    const { body, status } = await g.look();
    assert.ok(status >= 400, JSON.stringify(body));
    over();
    assert.equal(count(), 1);
    g.pass(1);
  }
  assert.equal(await look(), path);
});

test("Only a look can start in the folder, and no look can change code", () => {
  const planning = {
    ...{ learns: true, tests: true, workflow: "one" },
    reading: async () => ({}) as never,
  } as unknown as Parameters<typeof refuseRequest>[1];
  const allowed: ProfileId[] = [];
  for (const { id } of profiles) {
    const request = {
      ...{ profile: id, prompt: "Read.", provider: "codex" },
    } as ApprovedLaunch;
    const refusal = refuseRequest(
      ...([request, planning, jobOf(request, planning)] as const),
    );
    if (refusal) assert.equal(refusal.status, 400);
    else allowed.push(id);
  }
  assert.deepEqual(allowed.toSorted(), [
    "cleanup-finder",
    "compass-finder",
    "lesson-finder",
  ]);
  for (const id of allowed) {
    const { edits, pushes } = profileOf(id);
    assert.deepEqual([edits, pushes], [false, false]);
  }
});

test("The idle agent of a look cannot get a task", async (t) => {
  const g = await begun(t);
  const { requestId } = await started(g);
  await finish(g);
  g.pass(10);
  const { workflow: _, ...request } = g.approved({
    ...{ existingAgentId: "agent-" + requestId, account: undefined },
  });
  const { body, status } = await g.post("launch", request);
  assert.equal(status, 409, JSON.stringify(body));
  assert.deepEqual(g.state.sent, []);
  // Neither does a project that has this agent there offer it.
  const { assignments } = await g.read();
  assert.ok(assignments!.some((a) => a.agentId === "agent-" + requestId));
});
