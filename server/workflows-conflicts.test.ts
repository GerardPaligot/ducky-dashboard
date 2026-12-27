import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { launchPrompt } from "../shared/launch.ts";
import { type LaunchRequest } from "../shared/schema/launch.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { type Workflow } from "../shared/schema/workflows.ts";
import { conflictsNote } from "../shared/workflows.ts";
import {
  backUp,
  backupFolder,
  databaseFormat,
  restore,
} from "./storage/backups.ts";
import {
  automatic,
  noteOf,
  reasonOf,
  taskId,
  review,
  thread,
  uuid,
  world,
  type World,
} from "./workflows.fixture.ts";

const base = "c".repeat(40);
const pushed = "b".repeat(40);

// Until the task is ready, with one finding that the owner left to nobody.
async function readyTask(
  t: TestContext,
  settings: Partial<Workflow> = {},
  tool: OrchestratorId = "paseo",
) {
  const w = await world(
    t,
    { ...automatic, fix: undefined, conflicts: uuid(4), ...settings },
    tool,
  );
  const request = await w.launch();
  w.write(request);
  await w.observe();
  w.end(w.agent(request.requestId));
  w.openPull(request, {
    ...{ conflicts: false, baseRefOid: base, intoDefault: true, mine: true },
  });
  w.state.listed = true;
  await w.observe();
  w.state.threads = [thread(501)];
  w.end(review(request));
  w.pass(3);
  await w.observe();
  assert.equal(await w.at(), "ready");
  assert.deepEqual(await w.news(), ["workflow-ready"]);
  const ids = request.workflow!.conflicts?.requestIds ?? [];
  return { w, request, ids, before: w.state.started.length };
}

const conflict = (w: World, more: Partial<PR> = {}) =>
  Object.assign(w.state.pull!, { conflicts: true, ...more });

// The agent merged the base branch and pushed.
const solve = (w: World, more: Partial<PR> = {}) =>
  Object.assign(w.state.pull!, {
    ...{ conflicts: false, headRefOid: pushed, ...more },
  });

const pullNews = async (w: World) =>
  (await w.read()).activity!.filter((a) => a.kind === "pr-conflicts").length;

for (const tool of ["paseo", "orca"] as const)
  test(`A ready task that gets conflicts is ready again in ${tool}, with one more notification`, async (t) => {
    const { w, request, ids, before } = await readyTask(t, {}, tool);
    const { headRefOid } = w.state.pull!;
    conflict(w);
    await w.observe();
    await w.observe();
    assert.equal(await w.at(), "waiting conflicts");
    assert.equal(w.state.started.length, before + 1);
    const solver = w.state.started.at(-1)!;
    assert.equal(solver.requestId, ids[0]);
    assert.match(solver.prompt, new RegExp("pull/7 at " + headRefOid));
    assert.match(solver.prompt, /merge the latest `origin\/main`/);
    assert.doesNotMatch(solver.prompt, /<number|<commit/);
    assert.deepEqual((await w.run()).conflicts, {
      ...{ by: uuid(4), requestIds: [ids[0]] },
    });
    assert.equal((await w.run()).result!.open, 1);
    const data = await w.read();
    const kept = data.assignments!.find((a) => a.requestId === ids[0])!;
    assert.deepEqual(
      [kept.workflow, kept.revision, kept.baseRevision],
      [request.requestId, headRefOid, base],
    );

    solve(w);
    w.end(w.agent(ids[0]));
    await w.observe();
    const { state } = await w.run();
    assert.ok(state.kind === "ready");
    assert.deepEqual([state.open, state.solved], [1, true]);
    w.pass(10);
    await w.observe();
    assert.equal(w.state.started.length, before + 1);
    assert.deepEqual(await w.news(), ["workflow-ready", "workflow-ready"]);
    assert.equal(await pullNews(w), 0);
  });

test("Conflicts before the review are solved first, and the review is about the new commit", async (t) => {
  const w = await world(t, { ...automatic, conflicts: uuid(4) });
  const request = await w.launch();
  w.write(request);
  w.openPull(request, { conflicts: undefined, baseRefOid: base });
  await w.observe();
  assert.match(await noteOf(w), /GitHub has not decided/);
  assert.equal(w.state.started.length, 1);
  conflict(w);
  await w.observe();
  const [first] = request.workflow!.conflicts!.requestIds;
  assert.equal(w.state.started.at(-1)!.requestId, first);
  solve(w);
  w.end(w.agent(first));
  await w.observe();
  assert.equal(await w.at(), "waiting review");
  assert.match(w.state.started.at(-1)!.prompt, new RegExp("at " + pushed));
  w.end(review(request));
  w.pass(3);
  await w.observe();
  const { state } = await w.run();
  assert.ok(state.kind === "ready");
  assert.equal(state.solved, undefined);
  assert.equal(w.state.started.length, 3);
});

test("The author gets the conflicts, in its own worktree", async (t) => {
  const { w, request, ids } = await readyTask(t, { conflicts: "author" });
  const author = w.agent(request.requestId);
  const sent = w.state.sent.length;
  conflict(w);
  await w.observe();
  await w.observe();
  assert.equal(w.state.sent.length, sent + 1);
  assert.equal(w.state.sent.at(-1)!.id, author);
  assert.match(w.state.sent.at(-1)!.prompt, /Work in your own worktree if/);
  solve(w);
  w.end(author);
  await w.observe();
  assert.equal(await w.at(), "ready");
  assert.deepEqual((await w.run()).conflicts!.requestIds, [ids[0]]);
});

test("An author that cannot take the conflicts stops the workflow, with one notification", async (t) => {
  const { w, request } = await readyTask(t, { conflicts: "author" });
  const { cwd } = w.state.agents.find(
    (a) => a.id === w.agent(request.requestId),
  )!;
  writeFileSync(join(cwd, "draft.txt"), "Mine");
  const sent = w.state.sent.length;
  conflict(w);
  await w.observe();
  await w.observe();
  assert.match(await reasonOf(w), /uncommitted changes/);
  assert.equal(w.state.sent.length, sent);
  assert.deepEqual(await w.news(), ["workflow-ready", "workflow-stopped"]);
  assert.equal(await pullNews(w), 0);
});

test("Without conflicts, or without a new answer, a ready task asks GitHub for nothing", async (t) => {
  const { w, before } = await readyTask(t);
  const { reads } = w.state;
  await w.observe();
  assert.equal(w.state.reads, reads);
  // The page still shows the last known answer, which is not a new one.
  conflict(w);
  await w.read();
  w.state.pull!.conflicts = undefined;
  await w.observe();
  await w.observe();
  assert.equal(w.state.reads, reads);
  assert.equal(await w.at(), "ready");
  assert.equal(w.state.started.length, before);
});

test("A fix that pushes nothing stops the workflow, once and for good", async (t) => {
  const { w, ids, before } = await readyTask(t);
  conflict(w);
  await w.observe();
  w.end(w.agent(ids[0]));
  await w.observe();
  assert.equal(await w.at(), "waiting conflicts");
  w.pass(3);
  await w.observe();
  assert.match(await reasonOf(w), /pushed nothing/);
  await w.observe();
  assert.equal(w.state.started.length, before + 1);
  assert.deepEqual(await w.news(), ["workflow-ready", "workflow-stopped"]);
});

test("New conflicts start again, at most three times", async (t) => {
  const { w, ids, before } = await readyTask(t);
  for (const [i, id] of ids.entries()) {
    conflict(w, { baseRefOid: String(i + 1).repeat(40) });
    await w.observe();
    assert.equal(w.state.started.at(-1)!.requestId, id);
    solve(w, { headRefOid: String(i + 4).repeat(40) });
    w.end(w.agent(id));
    await w.observe();
    assert.equal(await w.at(), "ready");
  }
  conflict(w, { baseRefOid: "9".repeat(40) });
  await w.observe();
  assert.match(await reasonOf(w), /already started 3 fixes/);
  // The owner cannot get a fourth one by resuming it, and the switch still counts.
  const { length } = w.state.started;
  const { id } = await w.run();
  await w.post("workflows", { type: "resume", id });
  await w.observe();
  assert.match(await reasonOf(w), /already started 3 fixes/);
  assert.equal(w.state.started.length, length);
  assert.equal(w.state.started.length, before + 3);
});

test("A crash around a fix of conflicts never starts it again", async (t) => {
  for (const conflicts of [uuid(4), "author"]) {
    const { w } = await readyTask(t, { conflicts });
    const count = () => w.state.started.length + w.state.sent.length;
    const before = count();
    const { state } = await w.run();
    w.state.answer = () => Promise.reject(Error("private"));
    conflict(w);
    await w.observe();
    assert.equal(count(), before + 1);
    // What a process that is killed then leaves behind.
    w.sql(
      "UPDATE workflowRuns SET record=json_set(record,'$.state',json(?))",
      JSON.stringify(state),
    );
    w.state.answer = undefined;
    await w.restart();
    await w.observe();
    assert.equal(await w.at(), "waiting conflicts");
    w.pass(6);
    await w.observe();
    await w.observe();
    assert.match(await reasonOf(w), /not confirmed/);
    assert.equal(count(), before + 1);
    t.mock.timers.reset();
  }
});

test("After a restore that cannot tell, a ready task stops only once it has conflicts", async (t) => {
  for (const conflicts of [uuid(4), "author"]) {
    const { w } = await readyTask(t, { conflicts });
    const count = () => w.state.started.length + w.state.sent.length;
    const before = count();
    backUp(w.dbPath, "before.sqlite");
    conflict(w);
    await w.observe();
    assert.equal(count(), before + 1);
    for (const { id } of w.state.agents) w.end(id);
    solve(w);
    await w.restart(() => {
      rmSync(w.dbPath);
      restore(w.dbPath, "before.sqlite");
    });
    await w.post("plans", { type: "pause", paused: false });
    w.pass(3);
    await w.observe();
    assert.equal(await w.at(), "ready");
    conflict(w);
    await w.observe();
    await w.observe();
    // The branch of a bot shows that it started.
    assert.match(
      await reasonOf(w),
      conflicts === "author"
        ? /restored from a copy.*“Fix the conflicts”/
        : /already started/,
    );
    assert.equal(count(), before + 1);
    await w.post("workflows", { type: "resume", id: (await w.run()).id });
    await w.observe();
    assert.equal(count(), before + (conflicts === "author" ? 2 : 1));
    t.mock.timers.reset();
  }
});

test("The switches of the project and of the starts leave the conflicts to the owner", async (t) => {
  for (const off of ["project", "starts"] as const) {
    const { w, before } = await readyTask(t);
    const turn = (on: boolean) =>
      off === "project"
        ? w.post("workflows", {
            ...{ type: "save", workflow: { ...w.workflow, on } },
          })
        : w.post("plans", { type: "pause", paused: !on });
    assert.equal((await turn(false)).status, 200);
    conflict(w);
    await w.observe();
    await w.observe();
    assert.equal(await w.at(), "ready");
    assert.equal(w.state.started.length, before);
    assert.equal(await pullNews(w), 1);
    await turn(true);
    await w.observe();
    assert.equal(w.state.started.length, before + 1);
    t.mock.timers.reset();
  }
});

test("The owner stops a ready workflow, or only takes it out of the list", async (t) => {
  for (const type of ["stop", "dismiss"] as const) {
    const { w, request, before } = await readyTask(t);
    const id = request.requestId;
    assert.equal((await w.post("workflows", { type, id })).status, 200);
    conflict(w);
    await w.observe();
    const more = type === "stop" ? 0 : 1;
    assert.equal(w.state.started.length, before + more);
    assert.equal(await pullNews(w), 1 - more);
    const { dismissed, seen } = await w.run();
    assert.deepEqual([dismissed, seen], [more ? undefined : true, undefined]);
    t.mock.timers.reset();
  }
});

test("Ducky starts no fix while the owner, or another agent, works on the branch", async (t) => {
  const { w, request, ids, before } = await readyTask(t);
  const path = w.state.agents.find(
    (a) => a.id === w.agent(request.requestId),
  )!.cwd;
  w.state.agents.push({
    ...w.state.agents[0],
    ...{ id: "other", launchId: undefined, status: "running", cwd: path },
  });
  conflict(w);
  await w.observe();
  assert.match(await noteOf(w), /Another agent works on the branch/);
  w.end("other");
  // Somebody pushes just before the start, so Ducky reads it again.
  await w.observe();
  assert.equal(w.state.started.length, before + 1);
  assert.equal(w.state.started.at(-1)!.requestId, ids[0]);
});

test("A tool that does not answer can hide an agent on the branch, so no fix starts", async (t) => {
  const { w, request, before } = await readyTask(t);
  const { cwd } = w.state.agents.find(
    (a) => a.id === w.agent(request.requestId),
  )!;
  w.state.agents.push({
    ...{ ...w.state.agents[0], id: "other", tool: "orca", cwd, path: cwd },
    ...{ launchId: undefined, status: "running" },
  });
  w.state.down = ["orca"];
  conflict(w);
  await w.observe();
  assert.equal(w.state.started.length, before);
  assert.match(await noteOf(w), /Orca/);
  w.state.down = [];
  w.end("other");
  await w.observe();
  assert.equal(w.state.started.length, before + 1);
});

test("A fix that the owner started holds the workflow, which stops if the conflicts stay", async (t) => {
  const { w, before } = await readyTask(t);
  conflict(w);
  const { project, state, tool } = w;
  const pull = state.pull!;
  const mine: LaunchRequest = {
    ...{ requestId: uuid(90), orchestrator: tool, projectId: project.id },
    ...{ profile: "conflict-fixer", provider: "codex", account: "codex" },
    ...{ prNumber: pull.number, revision: pull.headRefOid, instructions: "" },
  };
  const prompt = launchPrompt(mine, {
    ...{ agents: [], issues: [], errors: {}, tasks: [], prs: [pull] },
    projects: [project],
  });
  const { status, body } = await w.post("launch", { ...mine, prompt });
  assert.equal(status, 200, JSON.stringify(body));
  await w.observe();
  await w.observe();
  assert.equal(await w.at(), "ready");
  assert.equal(state.started.length, before + 1);
  w.end(w.agent(mine.requestId));
  w.pass(3);
  await w.observe();
  assert.match(await reasonOf(w), /after the fix that you started/);
  assert.equal(state.started.length, before + 1);
});

test("Conflicts that come while the author still works on its pull request are not news", async (t) => {
  const w = await world(t, { ...automatic, conflicts: uuid(4) });
  const request = await w.launch();
  w.write(request);
  await w.observe();
  w.openPull(request, { conflicts: false, mine: true });
  w.state.listed = true;
  await w.observe();
  conflict(w);
  await w.observe();
  assert.equal(await w.at(), "waiting open");
  assert.equal((await w.run()).pull, undefined);
  assert.equal(await pullNews(w), 0);
});

test("A push just before the start makes Ducky read the pull request again", async (t) => {
  const { w, before } = await readyTask(t, {}, "orca");
  conflict(w);
  w.state.queue = async () => {
    w.state.pull!.headRefOid = pushed;
  };
  await w.observe();
  assert.equal(w.state.started.length, before);
  assert.match(await noteOf(w), /The pull request changed/);
  w.state.queue = undefined;
  await w.observe();
  assert.match(w.state.started.at(-1)!.prompt, new RegExp("at " + pushed));
});

test("What does not answer holds a fix of conflicts, and says so", async (t) => {
  const { w, before } = await readyTask(t);
  conflict(w);
  w.state.down = ["paseo"];
  await w.observe();
  assert.match(await noteOf(w), /Paseo/);
  w.state.down = [];
  w.state.githubDown = true;
  await w.observe();
  assert.match(await noteOf(w), /GitHub/);
  w.state.githubDown = false;
  await w.observe();
  assert.equal(w.state.started.length, before + 1);
});

test("A trigger that is empty, and a task from before, leave the conflicts to the owner", async (t) => {
  const { w, before } = await readyTask(t, { conflicts: undefined });
  conflict(w);
  await w.observe();
  await w.observe();
  assert.equal(w.state.started.length, before);
  assert.equal(await w.at(), "ready");
  assert.equal(await pullNews(w), 1);
});

test("A crash during the first fix after the review does not lose that the steps ended", async (t) => {
  const w = await world(t, { ...automatic, conflicts: uuid(4) });
  const request = await w.reviewing({ conflicts: false });
  const [first] = request.workflow!.conflicts!.requestIds;
  conflict(w, { baseRefOid: base });
  w.end(review(request));
  w.pass(3);
  let copied = false;
  // What the disk holds if Ducky is killed while the tool starts the agent.
  w.state.answer = async () => {
    backUp(w.dbPath, "killed.sqlite");
    copied = true;
  };
  await w.observe();
  assert.ok(copied);
  w.state.answer = undefined;
  solve(w);
  w.end(w.agent(first));
  await w.restart(() =>
    copyFileSync(join(backupFolder(w.dbPath), "killed.sqlite"), w.dbPath),
  );
  await w.observe();
  const { state } = await w.run();
  assert.ok(state.kind === "ready", JSON.stringify(state));
  assert.equal(state.solved, true);
});

test("An author that starts to work while its message waits is asked later", async (t) => {
  const { w, request } = await readyTask(t, { conflicts: "author" }, "orca");
  const author = w.agent(request.requestId);
  const sent = w.state.sent.length;
  conflict(w);
  w.state.queue = async () => w.set(author, { status: "running" });
  await w.observe();
  assert.equal(await w.at(), "waiting conflicts");
  w.state.queue = undefined;
  w.end(author);
  w.pass(2);
  await w.observe();
  assert.equal(w.state.sent.length, sent + 1);
});

test("A completed task whose pull request is still open gets its fix", async (t) => {
  const { w, before } = await readyTask(t);
  w.state.closed = [taskId];
  conflict(w);
  await w.observe();
  assert.equal(await w.at(), "waiting conflicts");
  assert.equal(w.state.started.length, before + 1);
});

test("A rollback offers the copy of an older release, which has one reviewer", async (t) => {
  const w = await world(t);
  const now = databaseFormat(w.dbPath);
  for (const older of [0, 1, 2]) {
    w.sql("PRAGMA user_version = " + older);
    assert.notEqual(databaseFormat(w.dbPath), now);
    await w.restart();
    assert.equal(databaseFormat(w.dbPath), now);
  }
});

test("A resumed workflow still obeys the switch of its project", async (t) => {
  const { w, before } = await readyTask(t);
  w.state.accounts = false;
  conflict(w);
  await w.observe();
  assert.match(await reasonOf(w), /account/);
  w.state.accounts = true;
  const change = (on: boolean) =>
    w.post("workflows", { type: "save", workflow: { ...w.workflow, on } });
  await change(false);
  await w.post("workflows", { type: "resume", id: (await w.run()).id });
  await w.observe();
  assert.match(await noteOf(w), /workflow of this project is off/);
  assert.equal(w.state.started.length, before);
  await change(true);
  await w.observe();
  assert.equal(await w.at(), "waiting conflicts");
  assert.equal(w.state.started.length, before + 1);
});

// Until the author fixes the findings and its pull request gets conflicts.
async function stuckFix(t: TestContext, settings: Partial<Workflow>) {
  const w = await world(t, { ...automatic, ...settings });
  const request = await w.reviewing({ conflicts: false, mine: true });
  w.state.listed = true;
  w.state.threads = [thread(501)];
  w.end(review(request));
  w.pass(3);
  await w.observe();
  assert.equal(await w.at(), "waiting fix");
  const count = () => w.state.started.length + w.state.sent.length;
  const before = count();
  const { state } = await w.run();
  const news = await w.news();
  // The base branch got another change, so GitHub starts no CI for the next push.
  conflict(w, { baseRefOid: base });
  const says = async () => {
    const data = await w.read();
    return conflictsNote(data.workflows!.runs[0], data);
  };
  await w.observe();
  await w.observe();
  // The agent goes on alone, and nobody hears of the conflicts yet.
  assert.equal(count(), before);
  assert.deepEqual((await w.run()).state, state);
  assert.deepEqual(await w.news(), news);
  return { w, request, count, before, says };
}

test("Conflicts that come during the fix of the findings wait for its end, then they are solved", async (t) => {
  const conflicts = uuid(4);
  const { w, request, count, before, says } = await stuckFix(t, { conflicts });
  assert.deepEqual(await says(), {
    text: "The pull request also has conflicts. Ducky fixes them after this step.",
    you: false,
  });
  assert.equal(await pullNews(w), 0);

  // The author pushed the fix, resolved the comment, and did not wait for CI.
  w.pull({ headRefOid: "d".repeat(40) });
  w.state.threads = [thread(501, { resolved: true })];
  w.end(w.agent(request.requestId));
  w.pass(3);
  await w.observe();
  assert.equal(await w.at(), "waiting conflicts");
  assert.equal(count(), before + 1);
  const [first] = request.workflow!.conflicts!.requestIds;
  assert.equal(w.state.started.at(-1)!.requestId, first);
  assert.match(w.state.started.at(-1)!.prompt, /at d{40}/);
  assert.equal(await says(), undefined);
  assert.doesNotMatch((await w.news()).join(), /workflow-ready/);

  solve(w);
  w.end(w.agent(first));
  await w.observe();
  assert.equal(await w.at(), "ready");
  assert.equal(await says(), undefined);
});

test("Without a bot for them, the task asks the owner for the conflicts that come during the fix", async (t) => {
  const { w, request, count, before, says } = await stuckFix(t, {
    conflicts: undefined,
  });
  assert.deepEqual(await says(), {
    text: "The pull request also has conflicts. No bot fixes them now, so you have to do it.",
    you: true,
  });
  w.pull({ headRefOid: "d".repeat(40) });
  w.end(w.agent(request.requestId));
  w.pass(3);
  await w.observe();
  await w.observe();
  assert.equal(count(), before);
  assert.equal(await w.at(), "ready");
});
