import "../testing/setup.ts";
import { checkout } from "./fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { prAgents, taskIds } from "../shared/links.ts";
import { type LaunchRequest } from "../shared/schema/launch.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { fixture, serve, type Fixture } from "./worktrees.fixture.ts";
import { memory } from "./repositories.fixture.ts";

const tools = ["paseo", "orca"] as const;

for (const orchestrator of tools)
  test(`A new ${orchestrator} agent starts in the worktree of the pull request`, async (t) => {
    const f = fixture();
    f.paseo.agents.push(f.paseoAgent("author"));
    f.orca.rows[1].agents.push(f.orcaAgent("writer"));
    const s = await serve(t, f);
    // Only the path is for the browser. The tool's own handle is not.
    assert.deepEqual(await s.offer(orchestrator), { id: f.tree });
    const value = await s.request({ orchestrator, reasoning: undefined });
    const { status, body } = await s.launch(value);
    assert.equal(status, 200);
    assert.deepEqual(
      f.state.writes.map((w) => w.with(-1, w.at(-1)!.split("\nRules for")[0])),
      orchestrator === "paseo"
        ? [
            [
              ...["run", "--json", "--no-wait", "--provider", "codex"],
              ...["--workspace", "tree", "--label", "ducky=" + value.requestId],
              ...["--label", "asana=42", "--title", "Task · Review the change"],
              ...["--", value.prompt],
            ],
          ]
        : [
            [
              ...["agent", "launch", "--agent", "codex"],
              ...["--worktree", "path:" + f.tree, "--surface", "chat"],
              ...["--prompt", value.prompt],
            ],
          ],
    );
    assert.equal(body.assignment.status, "started");
    const [saved] = (await s.project()).assignments!;
    assert.deepEqual(
      [saved.agentId, saved.workspaceId, saved.worktreeId],
      ["new-1", f.tree, f.tree],
    );
  });

const occupied = "An agent is working there.";
const refusals: [string, OrchestratorId, string, (f: Fixture) => unknown][] = [
  [
    "an agent is running",
    "paseo",
    occupied,
    (f) => f.paseo.agents.push(f.paseoAgent("a", { status: "running" })),
  ],
  [
    "an agent is waiting",
    "paseo",
    occupied,
    (f) => f.paseo.agents.push(f.paseoAgent("a", { status: "waiting" })),
  ],
  [
    "a Paseo agent works there and Orca is chosen",
    "orca",
    occupied,
    (f) => f.paseo.agents.push(f.paseoAgent("a", { status: "running" })),
  ],
  [
    "an Orca agent works there and Paseo is chosen",
    "paseo",
    occupied,
    (f) => f.orca.rows[1].agents.push(f.orcaAgent("a", true)),
  ],
  [
    "an agent of another workspace works there",
    "orca",
    occupied,
    (f) =>
      f.paseo.agents.push(
        f.paseoAgent("a", { status: "running", workspaceId: "base" }),
      ),
  ],
  [
    "an agent of a hidden project works in a folder of it",
    "orca",
    occupied,
    (f) => {
      mkdirSync(join(f.tree, "src"));
      f.paseo.agents.push(
        f.paseoAgent("a", {
          status: "running",
          workspaceId: "far",
          cwd: join(f.tree, "src"),
        }),
      );
    },
  ],
  [
    "an agent without a workspace works there",
    "paseo",
    occupied,
    (f) =>
      f.paseo.agents.push(
        f.paseoAgent("a", { status: "running", workspaceId: null }),
      ),
  ],
  [
    "a file is not tracked",
    "paseo",
    "It has uncommitted changes.",
    (f) => writeFileSync(join(f.tree, "new.txt"), "new"),
  ],
  [
    "a change is staged",
    "orca",
    "It has uncommitted changes.",
    (f) => {
      writeFileSync(join(f.tree, "new.txt"), "new");
      memory.add(f.tree);
    },
  ],
  [
    "it is behind the pull request",
    "paseo",
    "It is not at the latest commit of the pull request.",
    (f) => memory.reset(f.tree, "main"),
  ],
  [
    "it has a commit that is not pushed",
    "orca",
    "It is not at the latest commit of the pull request.",
    (f) => f.commit(),
  ],
  [
    "the branch is in a fork",
    "paseo",
    "The branch is in a fork, or is the base branch.",
    (f) => (f.pr.isCrossRepository = true),
  ],
  [
    "the branch is in the main checkout",
    "paseo",
    "The branch is in the main checkout of the project.",
    (f) => {
      memory.checkout(f.tree, { detach: "HEAD" });
      memory.checkout(f.root, "topic");
    },
  ],
  [
    "no worktree is on the branch",
    "orca",
    "No worktree is on this branch.",
    (f) => memory.checkout(f.tree, { detach: "HEAD" }),
  ],
  [
    "Orca does not know it",
    "orca",
    "Orca does not know this worktree.",
    (f) => f.orca.rows.pop(),
  ],
  [
    "a tool does not answer",
    "orca",
    "Ducky could not check Paseo. Paseo answered with an error. Check the local Paseo daemon and CLI.",
    (f) => (f.state.paseoDown = true),
  ],
];

for (const [name, orchestrator, reason, change] of refusals)
  test("A worktree is not shared when " + name, async (t) => {
    const f = fixture();
    const s = await serve(t, f);
    // The form was right when it opened. The condition changes before the start.
    assert.deepEqual(await s.offer(orchestrator), { id: f.tree });
    const value = await s.request({ orchestrator });
    change(f);
    assert.deepEqual(await s.offer(orchestrator), { reason });
    assert.deepEqual(await s.launch(value), {
      status: 409,
      body: { error: "Nothing was started. " + reason },
    });
    assert.deepEqual(f.state.writes, []);
    assert.deepEqual((await s.project()).assignments, []);
  });

for (const lists of [true, false])
  test(`Two launches at once start one agent when the tool ${lists ? "lists it" : "does not list it yet"}`, async (t) => {
    const f = fixture();
    f.state.lists = lists;
    const s = await serve(t, f);
    const replies = await Promise.all([
      s.launch(await s.request()),
      s.launch(await s.request({ orchestrator: "orca" })),
    ]);
    assert.deepEqual(replies.map((r) => r.status).sort(), [200, 409]);
    assert.equal(
      replies.find((r) => r.status === 409)?.body.error,
      "Nothing was started. " + occupied,
    );
    assert.equal(f.state.writes.length, 1);
    assert.equal((await s.project()).assignments?.length, 1);
    assert.deepEqual(await s.offer("paseo"), { reason: occupied });
  });

test("A launch from one project blocks the worktree for another project", async (t) => {
  const f = fixture();
  f.state.lists = false;
  const s = await serve(t, f);
  const other = await s.bind(f.root, "8");
  const value = await s.request({ projectId: other });
  assert.deepEqual(await s.offer("paseo", other), { id: f.tree });
  assert.equal((await s.launch(await s.request())).status, 200);
  assert.deepEqual(await s.offer("paseo", other), { reason: occupied });
  assert.equal((await s.launch(value)).status, 409);
  assert.equal(f.state.writes.length, 1);
});

test("Nothing starts when the branch moved to another worktree", async (t) => {
  const f = fixture();
  const s = await serve(t, f);
  const value = await s.request();
  const moved = f.tree + "-moved";
  memory.checkout(f.tree, { detach: "HEAD" });
  memory.addWorktree(f.root, moved, "topic");
  f.paseo.workspaces.push({
    workspaceId: "moved",
    name: "Moved",
    project: "App",
    cwd: moved,
  });
  assert.deepEqual(await s.offer("paseo"), { id: moved });
  assert.deepEqual(await s.launch(value), {
    status: 409,
    body: {
      error: "Nothing was started. The branch is in another worktree now.",
    },
  });
  assert.deepEqual(f.state.writes, []);
});

test("The main checkout is not shared when the project is one of its worktrees", async (t) => {
  const f = fixture();
  const linked = f.tree + "-project";
  memory.checkout(f.tree, { detach: "HEAD" });
  memory.checkout(f.root, "topic");
  memory.addWorktree(f.root, linked, { detach: "HEAD" });
  f.paseo.projects[0].path = linked;
  f.orca.rows = [];
  const s = await serve(t, { ...f, root: linked });
  assert.deepEqual(await s.offer("paseo"), {
    reason: "The branch is in the main checkout of the project.",
  });
});

test("A new agent and a message to the author cannot both use the worktree", async (t) => {
  const f = fixture();
  f.state.lists = false;
  f.paseo.agents.push(f.paseoAgent("author"));
  const s = await serve(t, f);
  const reuse = await s.request({
    existingAgentId: "author",
    worktreeId: undefined,
  });
  const replies = await Promise.all([
    s.launch(await s.request()),
    s.launch(reuse),
  ]);
  assert.deepEqual(replies.map((r) => r.status).sort(), [200, 409]);
  assert.equal(f.state.writes.length, 1);
});

test("A worktree taken while Orca is busy with another launch is not shared", async (t) => {
  const f = fixture();
  const s = await serve(t, f);
  const other = await s.request({
    orchestrator: "orca",
    worktreeId: undefined,
  });
  const value = await s.request({ orchestrator: "orca" });
  let release = () => {};
  f.state.gate = new Promise((resolve) => (release = resolve));
  const reserved = async (count: number) => {
    while ((await s.project()).assignments?.length !== count)
      await new Promise((resolve) => setTimeout(resolve, 5));
  };
  const first = s.launch(other);
  await reserved(1);
  const second = s.launch(value);
  await reserved(2);
  f.paseo.agents.push(f.paseoAgent("a", { status: "running" }));
  release();
  assert.equal((await first).status, 200);
  assert.deepEqual(await second, {
    status: 409,
    body: { error: "Nothing was started. " + occupied },
  });
  assert.equal(f.state.writes.length, 1);
  assert.equal((await s.project()).assignments?.length, 1);
});

test("The five minutes start after the wait for another Orca launch", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const f = fixture();
  f.state.lists = false;
  const s = await serve(t, f);
  const other = await s.request({
    orchestrator: "orca",
    worktreeId: undefined,
  });
  const value = await s.request({ orchestrator: "orca" });
  let release = () => {};
  f.state.gate = new Promise((resolve) => (release = resolve));
  const reserved = async (count: number) => {
    while ((await s.project()).assignments?.length !== count)
      await new Promise((resolve) => setTimeout(resolve, 5));
  };
  const first = s.launch(other);
  await reserved(1);
  const second = s.launch(value);
  await reserved(2);
  t.mock.timers.tick(6 * 60_000);
  release();
  assert.deepEqual([(await first).status, (await second).status], [200, 200]);
  assert.deepEqual(await s.offer("paseo"), { reason: occupied });
});

test("A shared launch uses the chosen Orca account", async (t) => {
  const f = fixture();
  f.orca.accounts.push({ id: "work", email: "work@example.com" });
  const s = await serve(t, f);
  const value = await s.request({ orchestrator: "orca", account: "work" });
  assert.equal((await s.launch(value)).status, 200);
  assert.deepEqual(f.orca.used, ["work"]);
});

test("A shared launch uses the chosen Paseo account", async (t) => {
  const f = fixture();
  const s = await serve(t, f);
  const value = await s.request({
    provider: "claude",
    account: "claude-personal",
  });
  assert.equal((await s.launch(value)).status, 200);
  const [args] = f.state.writes;
  assert.equal(args[args.indexOf("--provider") + 1], "claude-personal");
});

test("The same launch sent twice starts once and gets one answer", async (t) => {
  const f = fixture();
  const s = await serve(t, f);
  const value = await s.request();
  const [first, second] = await Promise.all([s.launch(value), s.launch(value)]);
  assert.equal(first.status, 200);
  assert.equal(first.body.assignment.status, "started");
  assert.deepEqual(second, first);
  assert.equal(f.state.writes.length, 1);
});

test("An unconfirmed launch blocks its worktree for five minutes", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const f = fixture();
  f.state.lists = false;
  f.state.fails = true;
  const s = await serve(t, f);
  const { body } = await s.launch(await s.request());
  assert.equal(body.assignment.status, "uncertain");
  t.mock.timers.tick(4 * 60_000);
  assert.deepEqual(await s.offer("orca"), { reason: occupied });
  assert.equal((await s.launch(await s.request())).status, 409);
  t.mock.timers.tick(61_000);
  assert.deepEqual(await s.offer("orca"), { id: f.tree });
});

for (const orchestrator of tools)
  test(`An unconfirmed ${orchestrator} launch finds its agent in the shared worktree`, async (t) => {
    const f = fixture();
    f.state.fails = true;
    f.paseo.agents.push(f.paseoAgent("author"));
    f.orca.rows[1].agents.push(f.orcaAgent("writer"));
    const s = await serve(t, f);
    const { body } = await s.launch(await s.request({ orchestrator }));
    assert.equal(body.assignment.status, "uncertain");
    const { agents, assignments } = await s.project();
    assert.deepEqual(
      assignments!.map((a) => [a.status, a.agentId, a.workspaceId]),
      [["started", "new-1", f.tree]],
    );
    const agent = agents.find((a) => a.id === "new-1")!;
    assert.deepEqual([agent.taskId, agent.prNumber], ["42", 7]);
  });

test("An unconfirmed Orca launch never takes an agent that may not be its own", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const f = fixture();
  f.state.lists = false;
  f.state.fails = true;
  const s = await serve(t, f);
  await s.launch(await s.request({ orchestrator: "orca" }));
  const status = async () => (await s.project()).assignments![0].status;
  const { agents } = f.orca.rows[1];
  agents.push(f.orcaAgent("one"), f.orcaAgent("two"));
  assert.equal(await status(), "uncertain");
  // Someone can start a chat there long after a launch that failed.
  agents.pop();
  t.mock.timers.tick(5 * 60_000);
  assert.equal(await status(), "uncertain");
});

test("An older unconfirmed launch of the branch does not take the new agent", async (t) => {
  const f = fixture();
  f.state.lists = false;
  f.state.fails = true;
  const s = await serve(t, f);
  const author = await s.request({
    orchestrator: "orca",
    profile: "auto",
    prNumber: undefined,
    revision: undefined,
    worktreeId: undefined,
  });
  await s.launch(author);
  f.pr.branch = "ducky/" + author.requestId;
  memory.renameBranch(f.tree, f.pr.branch);
  Object.assign(f.orca.rows[1], { branch: "refs/heads/" + f.pr.branch });
  f.state.lists = true;
  await s.launch(await s.request({ orchestrator: "orca" }));
  assert.deepEqual(
    (await s.project()).assignments!.map((a) => [a.profile, a.agentId]),
    [
      ["reviewer", "new-2"],
      ["auto", undefined],
    ],
  );
});

test("A worktree is free again when its new agent is closed", async (t) => {
  const f = fixture();
  const s = await serve(t, f);
  assert.equal((await s.launch(await s.request())).status, 200);
  assert.deepEqual(await s.offer("paseo"), { reason: occupied });
  await s.project();
  f.paseo.agents.pop();
  assert.deepEqual(await s.offer("paseo"), { id: f.tree });
});

test("A project offers an agent for reuse only when its checkout is clean", async (t) => {
  for (const clean of [true, false]) {
    const f = fixture();
    f.paseo.agents.push(f.paseoAgent("author"));
    if (!clean) writeFileSync(join(f.tree, "draft.txt"), "Not committed");
    const s = await serve(t, f);
    const { agents } = await s.project();
    assert.deepEqual(
      agents.map((a) => [a.id, a.reusable]),
      [["author", clean]],
    );
  }
});

test("The author keeps its pull request but cannot be reused while a reviewer works", async (t) => {
  const f = fixture(checkout);
  f.paseo.agents.push(f.paseoAgent("author"));
  const s = await serve(t, f);
  await s.launch(await s.request());
  for (const { agents } of [await s.project(), await s.get("snapshot")]) {
    const author = agents.find((a: { id: string }) => a.id === "author");
    assert.deepEqual(
      [author.prNumber, author.prVia, author.reusable],
      [7, "branch", false],
    );
  }
  const reuse = await s.request({
    existingAgentId: "author",
    worktreeId: undefined,
  });
  assert.equal((await s.launch(reuse)).status, 409);
  assert.equal(f.state.writes.length, 1);
  Object.assign(f.paseo.agents[1], { status: "idle", updatedAt: "2026-01-02" });
  assert.equal((await s.launch(reuse)).status, 200);
});

test("Every agent in a worktree appears on its pull request, except on the default branch", async (t) => {
  const f = fixture();
  f.paseo.agents.push(
    f.paseoAgent("first"),
    f.paseoAgent("second", { status: "running" }),
    f.paseoAgent("visitor", { workspaceId: "base" }),
    f.paseoAgent("main", { workspaceId: "base", cwd: f.root }),
    f.paseoAgent("lost", { cwd: join(f.tree, "elsewhere") }),
  );
  const s = await serve(t, f);
  const listed = async (route: string) => {
    const view: Snapshot = await s.get(route);
    return Object.fromEntries(
      view.agents.map((a) => [a.id, a.branchPRs?.length ?? 0]),
    );
  };
  const working = { first: 1, second: 1, lost: 0 };
  assert.deepEqual(await listed("snapshot"), {
    ...working,
    visitor: 1,
    main: 0,
  });
  assert.deepEqual(await listed("projects/" + s.projectId), working);
  // A pull request that only its branch links is read too. "main" is not asked.
  const { overview, projects } = f.state.asked;
  assert.deepEqual(overview, ["topic", "topic", "topic"]);
  const own = projects.filter((branches) => branches.length < overview.length);
  assert.deepEqual(own, [["topic", "topic"]]);
  const { agents }: Snapshot = await s.get("snapshot");
  const main = agents.find((a) => a.id === "main");
  assert.deepEqual([main?.branch, main?.branchRepository], ["main", undefined]);
  // Even a pull request from the default branch gets none of its agents.
  f.pr.branch = "main";
  assert.equal((await listed("snapshot")).main, 0);
  // Ducky links the branch when it cannot tell which one is the default.
  memory.setDefault(f.root, null);
  assert.equal((await listed("snapshot")).main, 1);
});

test("An agent on the branch of an unlisted pull request does not join the one of its task", async (t) => {
  const f = fixture();
  // The task has one listed pull request, from another branch.
  f.pr.branch = "mine";
  f.paseo.agents.push(f.paseoAgent("guest", { labels: { asana: "42" } }));
  const s = await serve(t, f);
  // Only the list of the project has a pull request that only names its task.
  const views = ["projects/" + s.projectId];
  const read = async (route: string) => {
    const view: Snapshot = await s.get(route);
    const agents = prAgents(view).get(f.pr.url) ?? [];
    return [agents.map((a) => a.id), view.errors.github];
  };
  for (const route of views)
    assert.deepEqual(await read(route), [["guest"], undefined]);
  const asked: string[][] = [];
  f.state.branchPRs = async (...args) => {
    asked.push(args);
    return ["https://github.com/example/app/pull/8"];
  };
  for (const route of views)
    assert.deepEqual(await read(route), [[], undefined]);
  assert.deepEqual(asked, [
    ["example/app", "topic"],
    ["example/app", "topic"],
  ]);
  // Without an answer the agent stays, and the page says so.
  f.state.branchPRs = async () => {
    throw Error("secret");
  };
  for (const route of views)
    assert.deepEqual(await read(route), [
      ["guest"],
      "Could not check the pull requests of some agents. GitHub answered with an error.",
    ]);
});

test("An agent without a pull request still gets a new worktree", async (t) => {
  const f = fixture();
  const s = await serve(t, f);
  const alone = { profile: "auto", prNumber: undefined, revision: undefined };
  const refused = await s.request(alone as Partial<LaunchRequest>);
  assert.equal((await s.launch(refused)).status, 400);
  assert.equal(f.state.writes.length, 0);
  const value = await s.request({
    ...(alone as Partial<LaunchRequest>),
    worktreeId: undefined,
  });
  assert.equal((await s.launch(value)).status, 200);
  assert.deepEqual(
    f.state.writes.map((args) => args.slice(0, 2)),
    [
      ["workspace", "create"],
      ["run", "--json"],
    ],
  );
  const [create] = f.state.writes;
  assert.equal(create[create.indexOf("--base") + 1], "origin/main");
});

// A launch from the task alone, which gets a new worktree.
const fromTask: Partial<LaunchRequest> = {
  profile: "auto",
  worktreeId: undefined,
  prNumber: undefined,
  revision: undefined,
};

test("A launch that a refresh confirmed stays confirmed when its answer is lost", async (t) => {
  const f = fixture();
  const s = await serve(t, f);
  const value = await s.request(fromTask);
  let release = () => {};
  f.state.gate = new Promise((resolve) => (release = resolve));
  Object.assign(f.state, { lists: false, fails: true });
  const answer = s.launch(value);
  // The worktree, then the agent.
  while (f.state.writes.length < 2)
    await new Promise((resolve) => setTimeout(resolve, 5));
  const labels = { ducky: value.requestId };
  f.paseo.agents.push(f.paseoAgent("late", { labels }));
  const saved = async () => {
    const [{ status, agentId }] = (await s.project()).assignments!;
    return [status, agentId];
  };
  assert.deepEqual(await saved(), ["started", "late"]);
  release();
  assert.equal((await answer).status, 200);
  assert.deepEqual(await saved(), ["started", "late"]);
});

test("A start that Orca refuses can be sent again", async (t) => {
  const f = fixture();
  // The account signs out after the form checked it, so only the adapter refuses.
  const { run } = f.orca;
  let reads = 0;
  f.orca.run = async (args) => {
    if (args[0] === "account") {
      const needsSignIn = ++reads === 2;
      f.orca.accounts = [
        { id: "work", email: "work@example.com", needsSignIn },
      ];
      f.orca.active = "work";
    }
    return run(args);
  };
  const s = await serve(t, f);
  const value = await s.request({ ...fromTask, orchestrator: "orca" });
  const refused = await s.launch(value);
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /signed out in Orca/);
  assert.deepEqual((await s.project()).assignments, []);
  assert.equal((await s.launch(value)).body.assignment.status, "started");
  assert.equal(f.state.writes.length, 1);
});

test("A worktree that Paseo refuses to create can be asked for again", async (t) => {
  const f = fixture();
  const s = await serve(t, f);
  const value = await s.request(fromTask);
  f.state.broken = Error("secret");
  const refused = await s.launch(value);
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /started nothing/);
  assert.doesNotMatch(refused.body.error, /secret/);
  assert.deepEqual((await s.project()).assignments, []);
  f.state.broken = undefined;
  assert.equal((await s.launch(value)).body.assignment.status, "started");
});

test("A worktree that Paseo did not confirm in time is not asked for again", async (t) => {
  const f = fixture();
  const s = await serve(t, f);
  const value = await s.request(fromTask);
  f.state.broken = Object.assign(Error("secret"), { killed: true });
  const lost = await s.launch(value);
  assert.equal(lost.body.assignment.status, "uncertain");
  f.state.broken = undefined;
  assert.deepEqual(await s.launch(value), lost);
  assert.deepEqual(f.state.writes, []);
});

const comparison = { id: crypto.randomUUID(), commit: "a".repeat(40) };

test("A launch that asks for a comparison is refused", async (t) => {
  const f = fixture();
  const s = await serve(t, f);
  const value = await s.request(fromTask);
  assert.equal((await s.launch({ ...value, comparison })).status, 400);
  assert.deepEqual(f.state.writes, []);
  assert.deepEqual((await s.project()).assignments, []);
  assert.equal((await s.launch(value)).status, 200);
});

test("A database of a version with comparisons keeps its launches", async (t) => {
  const f = fixture();
  const first = await serve(t, f);
  const value = await first.request(fromTask);
  assert.equal((await first.launch(value)).status, 200);
  f.paseo.workspaces.push({
    ...{ workspaceId: "created", name: "Created", project: "App", cwd: f.tree },
  });
  const db = new DatabaseSync(f.state.dbPath);
  t.after(() => db.close());
  const old = JSON.stringify({
    ...{ comparison, instructions: "", includeRelated: false },
  });
  db.prepare("UPDATE assignments SET record=json_patch(record,?)").run(old);
  db.exec(`
    CREATE TABLE kept (taskId TEXT PRIMARY KEY, agentId TEXT NOT NULL) STRICT;
    INSERT INTO kept VALUES ('42','new-2');
  `);
  const s = await serve(t, f);
  const data = await s.project();
  assert.deepEqual(
    data.assignments!.map((a) => [a.requestId, a.status, a.agentId, a.taskId]),
    [[value.requestId, "started", "new-2", "42"]],
  );
  const agent = data.agents.find((a) => a.id === "new-2")!;
  assert.deepEqual(taskIds(agent, data), ["42"]);
  assert.ok(data.tasks.some((task) => task.id === "42"));
  assert.equal((await s.launch(await s.request(fromTask))).status, 200);
  assert.deepEqual(
    db
      .prepare("SELECT * FROM kept")
      .all()
      .map((row) => ({ ...row })),
    [{ taskId: "42", agentId: "new-2" }],
  );
});

test("An offer needs an open pull request and a known tool", async (t) => {
  const f = fixture();
  const s = await serve(t, f);
  for (const [query, status] of [
    ["pr=8&orchestrator=orca", 404],
    ["pr=x&orchestrator=orca", 400],
    ["pr=7&orchestrator=other", 400],
    ["", 400],
  ])
    assert.equal(
      (await s.read(`projects/${s.projectId}/worktree?${query}`)).status,
      status,
      String(query),
    );
});

test("The form learns which account posts, and who can read it", async (t) => {
  const f = fixture();
  const s = await serve(t, f);
  const route = `projects/${s.projectId}/commenter`;
  assert.deepEqual(await s.get(route), f.state.commenter);
  f.state.commenter = undefined;
  const failed = await s.read(route);
  assert.equal(failed.status, 502);
  assert.deepEqual(await failed.json(), {
    error:
      "Ducky could not read your GitHub account. GitHub answered with an error.",
  });
  assert.equal(
    (await s.read(`projects/${crypto.randomUUID()}/commenter`)).status,
    404,
  );
});

test("A review is posted only as the account and to the readers of the form", async (t) => {
  const f = fixture();
  const s = await serve(t, f);
  const shown = f.state.commenter!;
  const value = await s.request({ comments: shown });
  const refused = async (body: unknown, status: number, error: RegExp) => {
    const answer = await s.launch(body);
    assert.equal(answer.status, status);
    assert.match(answer.body.error, error);
  };
  for (const change of [
    { profile: "challenger" },
    { profile: "perf-improver" },
    { profile: "review-fixer" },
    { revision: undefined },
  ] as const)
    await refused(
      await s.request({ comments: shown, ...change }),
      400,
      /Only a review of a pull request/,
    );
  f.state.commenter = undefined;
  await refused(
    value,
    502,
    /could not read your GitHub account\. GitHub answered/,
  );
  for (const change of [
    { account: "sample-other" },
    { audience: "public" },
  ] as const) {
    f.state.commenter = { ...shown, ...change };
    await refused(value, 409, /account or the visibility.*changed/);
  }
  assert.equal(f.state.writes.length, 0);
  f.state.commenter = shown;
  const { status, body } = await s.launch(value);
  assert.equal(status, 200);
  assert.equal(body.assignment.status, "started");
  assert.equal(f.state.writes.length, 1);
  assert.ok(f.state.writes[0].at(-1)!.startsWith(value.prompt + "\n"));
  // The other review that can post has the same checks.
  f.state.commenter = { ...shown, account: "sample-other" };
  const measuring = await s.request({
    ...{ comments: shown, profile: "perf-reviewer", worktreeId: undefined },
  });
  await refused(measuring, 409, /account or the visibility.*changed/);
  f.state.commenter = shown;
  assert.equal((await s.launch(measuring)).status, 200);
  const { length } = f.state.writes;
  assert.ok(f.state.writes[length - 1].at(-1)!.startsWith(measuring.prompt));
  // The answer of a launch that started does not depend on the account.
  f.state.commenter = undefined;
  assert.equal((await s.launch(value)).status, 200);
  assert.equal(f.state.writes.length, length);
});

test("An old answer does not confirm a launch", async (t) => {
  const f = fixture();
  const { agents } = f.orca.rows[1];
  agents.push(f.orcaAgent("ended"));
  const s = await serve(t, f);
  // The page read this agent, which ends before the launch.
  const value = await s.request({ orchestrator: "orca" });
  await s.get("snapshot");
  agents.pop();
  f.state.lists = false;
  f.state.fails = true;
  const { body } = await s.launch(value);
  assert.equal(body.assignment.status, "uncertain");
  f.state.orcaDown = true;
  for (let failures = 0; failures < 2; failures++) {
    const { agents } = await s.get("snapshot");
    assert.deepEqual(
      agents.map((a: { id: string }) => a.id),
      ["ended"],
    );
    await s.project();
  }
  f.state.orcaDown = false;
  agents.push(f.orcaAgent("real"));
  const [saved] = (await s.project()).assignments!;
  assert.deepEqual([saved.agentId, saved.status], ["real", "started"]);
});
