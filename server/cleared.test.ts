import "../testing/setup.ts";
import "./fixture.ts";
import { folder } from "../testing/folder.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { queue } from "../shared/state/work.ts";
import { globalPrompt } from "../shared/launch.ts";
import { publishPrompt } from "../shared/publish.ts";
import { type LaunchRequest } from "../shared/schema/launch.ts";
import { type GlobalRequest } from "../shared/schema/runs.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { fixture, serve, type Fixture } from "./worktrees.fixture.ts";
import { memory } from "./repositories.fixture.ts";

type Server = Awaited<ReturnType<typeof serve>>;

// The worktree has nothing that GitHub does not have, so only the runs count.
function pushed() {
  const f = fixture();
  memory.setRef(f.tree, "refs/remotes/origin/topic", "HEAD");
  return f;
}

// An agent that worked last in the worktree, and has a commit to push.
function author(f: Fixture, extra: object = {}) {
  f.commit();
  f.paseo.agents.push(
    f.paseoAgent("author", { updatedAt: "2026-01-02", ...extra }),
  );
}

// Two agents of task 42 ended before: one failed in Paseo, and one is unread in
// Orca. Only the pull request of the branch links the second one.
function ended() {
  const f = pushed();
  f.paseo.agents.push(
    f.paseoAgent("failed", { status: "failed", labels: { asana: "42" } }),
  );
  f.orca.rows[1].agents.push(unread(f, "finished"));
  return f;
}

const unread = (f: Fixture, id: string) => ({
  ...f.orcaAgent(id),
  activity: { unread: true },
});

const update = (agents: object[], id: string, change: object) =>
  Object.assign(
    agents.find((a) => Object.values(a).includes(id))!,
    change,
  );

const snapshot = (s: Server): Promise<Snapshot> => s.get("snapshot");

const needs = async (s: Server) =>
  queue(await snapshot(s)).flatMap(({ entry }) =>
    entry.kind === "Agent" ? [entry.value.id] : [],
  );

const both = ["failed", "finished"];

const withAuthor = ["failed", "author", "finished"];

const reason = "you started PR reviewer on this task after it";

const noPR = {
  worktreeId: undefined,
  prNumber: undefined,
  revision: undefined,
};

async function askToPublish(s: Server, before = () => {}) {
  const author = (await snapshot(s)).agents.find((a) => a.id === "author")!;
  before();
  return s.post("publish", {
    requestId: crypto.randomUUID(),
    agentId: "author",
    updatedAt: author.updatedAt,
    draft: false,
    prompt: publishPrompt(author.unsent!, false),
  });
}

// The agent ends once Ducky has the request, before Ducky sends anything.
function endsMeanwhile(f: Fixture, id: string) {
  const { run } = f.paseo;
  let armed = false;
  f.paseo.run = async (args) => {
    if (armed && args[0] === "ls") {
      armed = false;
      update(f.paseo.agents, id, { updatedAt: new Date().toISOString() });
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    return run(args);
  };
  return () => (armed = true);
}

test("Starting an agent on a task clears those that ended before", async (t) => {
  const f = ended();
  const s = await serve(t, f);
  assert.deepEqual(await needs(s), both);
  assert.equal((await s.launch(await s.request())).status, 200);
  assert.deepEqual(await needs(s), []);
  const { agents } = await snapshot(s);
  assert.deepEqual(
    agents.map((a) => [a.id, a.cleared]),
    [
      ["failed", reason],
      ["new-1", undefined],
      ["finished", reason],
    ],
  );
  // It is still unread in its tool.
  assert.equal(agents[2].unread, true);
});

test("An agent on another task, or that waits for input, stays", async (t) => {
  const f = ended();
  update(f.paseo.agents, "failed", { labels: { asana: "43" } });
  f.paseo.agents.push(
    f.paseoAgent("waiting", {
      status: "waiting",
      workspaceId: "base",
      cwd: f.root,
      labels: { asana: "42" },
    }),
  );
  // Without it, nothing links the agent in Orca to task 42.
  f.pr.taskIds = [];
  const s = await serve(t, f);
  const before = await needs(s);
  const run = {
    ...{ worktreeId: undefined, prNumber: undefined, revision: undefined },
    profile: "investigator",
  } as const;
  assert.equal((await s.launch(await s.request(run))).status, 200);
  assert.deepEqual(await needs(s), before);
});

test("A cleared agent that works again and ends is shown", async (t) => {
  const f = ended();
  const s = await serve(t, f);
  await s.launch(await s.request());
  assert.deepEqual(await needs(s), []);
  const later = new Date(Date.now() + 1000).toISOString();
  update(f.paseo.agents, "failed", { status: "running", updatedAt: later });
  assert.deepEqual(await needs(s), []);
  update(f.paseo.agents, "failed", { status: "failed" });
  assert.deepEqual(await needs(s), ["failed"]);
});

test("An agent that ends while the launch waits for its turn is shown", async (t) => {
  const f = ended();
  const s = await serve(t, f);
  const value = await s.request();
  let open = () => {};
  f.state.gate = new Promise((resolve) => (open = resolve));
  const launch = s.launch(value);
  while (!f.state.writes.length)
    await new Promise((resolve) => setTimeout(resolve, 5));
  update(f.paseo.agents, "failed", { updatedAt: new Date().toISOString() });
  open();
  assert.equal((await launch).status, 200);
  assert.deepEqual(await needs(s), ["failed"]);
});

test("A launch that is refused or not confirmed clears nothing", async (t) => {
  const f = ended();
  const s = await serve(t, f);
  const value = await s.request();
  assert.equal((await s.launch({ ...value, prompt: "Other" })).status, 409);
  assert.deepEqual(await needs(s), both);
  f.state.lists = false;
  f.state.fails = true;
  const { body } = await s.launch(value);
  assert.equal(body.assignment.status, "uncertain");
  assert.deepEqual(await needs(s), both);
});

test("Work on a pull request without a task clears the agents of that one", async (t) => {
  const f = ended();
  f.paseo.agents.push(
    f.paseoAgent("elsewhere", {
      status: "failed",
      workspaceId: "base",
      cwd: f.root,
    }),
  );
  const s = await serve(t, f);
  const value = await s.request({ taskId: undefined });
  assert.equal((await s.launch(value)).status, 200);
  assert.deepEqual(await needs(s), ["elsewhere"]);
  assert.equal(
    (await snapshot(s)).agents.find((a) => a.id === "finished")!.cleared,
    "you started PR reviewer on this pull request after it",
  );
});

test("Reusing an agent clears the others of its new task", async (t) => {
  const f = ended();
  f.paseo.agents.push(f.paseoAgent("idle"));
  const s = await serve(t, f);
  const value = await s.request({
    ...{ worktreeId: undefined, prNumber: undefined, revision: undefined },
    existingAgentId: "idle",
    profile: "auto",
  });
  assert.equal((await s.launch(value)).status, 200);
  assert.deepEqual(await needs(s), []);
  // It ends its new work on task 42. Then other work starts on task 43.
  const later = new Date().toISOString();
  update(f.paseo.agents, "idle", { status: "failed", updatedAt: later });
  assert.deepEqual(await needs(s), ["idle"]);
});

test("The result of a reused agent is about its latest task only", async (t) => {
  const f = pushed();
  f.paseo.agents.push(f.paseoAgent("author", { labels: { asana: "42" } }));
  const s = await serve(t, f);
  const none = { worktreeId: undefined, prNumber: undefined };
  const reuse = await s.request({
    ...none,
    ...{ revision: undefined, profile: "auto", taskId: "43" },
    existingAgentId: "author",
  });
  assert.equal((await s.launch(reuse)).status, 200);
  const at = new Date().toISOString();
  update(f.paseo.agents, "author", { status: "failed", updatedAt: at });
  // Its worktree is still on the branch of task 42.
  assert.equal((await s.launch(await s.request())).status, 200);
  assert.deepEqual(await needs(s), ["author"]);
});

test("Asking an agent to push its work clears the others of the task", async (t) => {
  const f = ended();
  author(f, { labels: { asana: "42" } });
  const s = await serve(t, f);
  assert.deepEqual(await needs(s), withAuthor);
  assert.equal((await askToPublish(s)).status, 200);
  // Its own work is still only on this Mac.
  assert.deepEqual(await needs(s), ["author"]);
  assert.equal(
    (await snapshot(s)).agents[0].cleared,
    "you asked an agent to open a pull request on this task after it",
  );
});

test("A run from outside a project clears the agents of its task", async (t) => {
  const f = ended();
  const s = await serve(t, f);
  const run: GlobalRequest = {
    requestId: crypto.randomUUID(),
    orchestrator: "paseo",
    provider: "codex",
    profile: "auto",
    taskId: "42",
    instructions: "",
  };
  const prompt = globalPrompt(run);
  const { status } = await s.post("action", { ...run, type: "start", prompt });
  assert.equal(status, 200);
  assert.deepEqual(await needs(s), []);
});

test("Show again lasts until something new starts on the task", async (t) => {
  const f = ended();
  const s = await serve(t, f);
  await s.launch(await s.request());
  assert.deepEqual(await needs(s), []);
  const show = await s.post("show-again", { agentId: "failed" });
  assert.equal(show.status, 200);
  assert.deepEqual(await needs(s), ["failed"]);
  assert.deepEqual(await needs(s), ["failed"]);
  const done = new Date().toISOString();
  update(f.paseo.agents, "new-1", { status: "idle", updatedAt: done });
  assert.equal((await s.launch(await s.request())).status, 200);
  assert.deepEqual(await needs(s), []);
  assert.equal((await s.post("show-again", {})).status, 400);
});

test("What was cleared survives a restart, a merge and a tool that is down", async (t) => {
  const f = ended();
  f.state.dbPath = join(folder("cleared"), "db");
  const first = await serve(t, f);
  await first.launch(await first.request());
  assert.deepEqual(await needs(first), []);
  // The merged pull request leaves the lists, and nothing else links the agent.
  f.pr.branch = "other";
  f.pr.taskIds = [];
  f.state.paseoDown = true;
  const second = await serve(t, f);
  assert.deepEqual(await needs(second), []);
  assert.equal((await snapshot(second)).agents[0].id, "finished");
});

test("Nothing is cleared while a tool cannot be read", async (t) => {
  const f = ended();
  const s = await serve(t, f);
  await s.launch(await s.request());
  f.state.paseoDown = true;
  assert.deepEqual(await needs(s), ["failed", "finished"]);
  f.state.paseoDown = false;
  assert.deepEqual(await needs(s), []);
});

test("A reused agent is not on the pull request of its old worktree", async (t) => {
  const f = pushed();
  f.pr.taskIds = [];
  f.paseo.agents.push(f.paseoAgent("author"));
  const s = await serve(t, f);
  const reuse = { existingAgentId: "author", taskId: "43" };
  const value = await s.request({ ...noPR, ...reuse, profile: "auto" });
  assert.equal((await s.launch(value)).status, 200);
  const at = new Date().toISOString();
  update(f.paseo.agents, "author", { status: "failed", updatedAt: at });
  const review = await s.request({ taskId: undefined });
  assert.equal((await s.launch(review)).status, 200);
  assert.deepEqual(await needs(s), ["author"]);
});

test("Feedback on a pull request is about the tasks of that one", async (t) => {
  for (const [taskIds, left] of [
    [[], ["author"]],
    [["42"], []],
  ]) {
    const f = pushed();
    f.pr.taskIds = taskIds;
    f.paseo.agents.push(f.paseoAgent("author", { labels: { asana: "42" } }));
    const s = await serve(t, f);
    const reuse = { existingAgentId: "author", taskId: undefined };
    const fix = { ...reuse, worktreeId: undefined, profile: "review-fixer" };
    const value = await s.request(fix as Partial<LaunchRequest>);
    assert.equal((await s.launch(value)).status, 200);
    const at = new Date().toISOString();
    update(f.paseo.agents, "author", { status: "failed", updatedAt: at });
    const next = await s.request({ ...noPR, profile: "investigator" });
    assert.equal((await s.launch(next)).status, 200);
    assert.deepEqual(await needs(s), left);
  }
});

test("An agent whose branch GitHub could not check is not cleared", async (t) => {
  const f = pushed();
  memory.checkout(f.root, { create: "colleague" });
  f.paseo.agents.push(
    f.paseoAgent("elsewhere", {
      status: "failed",
      workspaceId: "base",
      cwd: f.root,
      labels: { asana: "42" },
    }),
  );
  f.state.branchPRs = async () => {
    throw Error("secret");
  };
  const s = await serve(t, f);
  const review = await s.request({ taskId: undefined });
  assert.equal((await s.launch(review)).status, 200);
  assert.deepEqual(await needs(s), ["elsewhere"]);
  // It is on the pull request of a colleague.
  f.state.branchPRs = async () => ["https://github.com/example/app/pull/9"];
  assert.deepEqual(await needs(s), ["elsewhere"]);
  // It has none, so it works on the only one of its task.
  f.state.branchPRs = async () => [];
  assert.deepEqual(await needs(s), []);
});

test("An agent that ends after the click on a push is shown", async (t) => {
  const f = ended();
  author(f, { labels: { asana: "42" } });
  const arm = endsMeanwhile(f, "failed");
  const s = await serve(t, f);
  assert.equal((await askToPublish(s, arm)).status, 200);
  assert.deepEqual(await needs(s), ["failed"]);
});

test("A push without a task clears the agents of its pull request", async (t) => {
  const f = ended();
  f.pr.taskIds = [];
  author(f);
  const s = await serve(t, f);
  // The failed one has a task, but works on the same branch.
  assert.deepEqual(await needs(s), withAuthor);
  assert.equal((await askToPublish(s)).status, 200);
  assert.deepEqual(await needs(s), ["author"]);
  assert.equal(
    (await snapshot(s)).agents.find((a) => a.id === "finished")!.cleared,
    "you asked an agent to open a pull request on this pull request after it",
  );
});

test("Work that is not pushed stays when newer work starts", async (t) => {
  const f = ended();
  const s = await serve(t, f);
  await s.launch(await s.request());
  assert.deepEqual(await needs(s), []);
  f.commit();
  update(f.paseo.agents, "new-1", { status: "idle", updatedAt: "2025-01-01" });
  const { agents } = await snapshot(s);
  assert.deepEqual(await needs(s), ["failed"]);
  assert.equal(agents[0].progress?.kind, "not-pushed");
  assert.equal(agents[0].cleared, undefined);
});

test("A cleared failure is not finished while GitHub cannot be checked", async (t) => {
  const f = ended();
  const s = await serve(t, f);
  await s.launch(await s.request());
  f.pr.branch = "other";
  f.pr.taskIds = [];
  f.state.outcomes = undefined;
  const { agents } = await snapshot(s);
  assert.equal(agents[0].progress?.kind, "unchecked");
});
