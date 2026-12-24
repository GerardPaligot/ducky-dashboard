import { checkout, paseoProviders, unwatched } from "./fixture.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prAgents } from "../browser/lib/work.ts";
import { launchPrompt } from "../shared/launch.ts";
import {
  type LaunchRequest,
  type OrchestratorId,
  type PR,
  type Snapshot,
} from "../shared/schema.ts";
import { createOrca } from "./orchestrators/orca.ts";
import { createPaseo } from "./orchestrators/paseo.ts";
import { createDucky } from "./server.ts";

process.env.PASEO_HOME = mkdtempSync(join(tmpdir(), "ducky-paseo-home-"));
delete process.env.PASEO_HOST;

const tools = ["paseo", "orca"] as const;

// A real checkout with a worktree on the branch of a pull request, that both tools know.
function fixture(followed?: string) {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), "ducky-worktrees-")));
  const root = followed ?? join(tmp, "app");
  const tree = join(tmp, "topic");
  const hidden = join(tmp, "hidden");
  const git = (cwd: string, ...args: string[]) =>
    execFileSync(
      "git",
      ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args],
      { cwd, stdio: "pipe", encoding: "utf8" },
    ).trim();
  const commit = () => git(tree, "commit", "-q", "--allow-empty", "-m", "Work");
  execFileSync("git", ["init", "-q", "-b", "main", root]);
  mkdirSync(hidden);
  git(
    root,
    "config",
    "remote.origin.url",
    "https://github.com/example/app.git",
  );
  git(root, "commit", "-q", "--allow-empty", "-m", "Start");
  git(root, "update-ref", "refs/remotes/origin/main", "HEAD");
  git(
    root,
    "symbolic-ref",
    "refs/remotes/origin/HEAD",
    "refs/remotes/origin/main",
  );
  git(root, "worktree", "add", "-q", "-b", "topic", tree);
  commit();
  const pr: PR = {
    number: 7,
    title: "Topic",
    url: "https://github.com/example/app/pull/7",
    branch: "topic",
    baseRefName: "main",
    headRefOid: git(tree, "rev-parse", "HEAD"),
    isCrossRepository: false,
    ci: "failed",
    review: "changes",
    taskIds: ["42"],
  };
  const state = {
    paseoDown: false,
    // A tool can take a moment to list the agent it started.
    lists: true,
    fails: false,
    // Holds each start until it resolves.
    gate: undefined as Promise<void> | undefined,
    writes: [] as string[][],
    // What GitHub has for a branch, listed or not.
    branchPRs: async (_repository: string, _branch: string) => [] as string[],
    // The branches that the last read of each view asked for.
    asked: { project: [] as string[], overview: [] as string[] },
  };
  const start = async (args: string[], list: (id: string) => void) => {
    state.writes.push(args);
    const id = "new-" + state.writes.length;
    await (state.gate ?? new Promise((resolve) => setTimeout(resolve, 20)));
    if (state.lists) list(id);
    if (state.fails) throw Error("timed out");
    return id;
  };

  const paseoAgent = (id: string, extra: object = {}) => ({
    id,
    name: "Paseo " + id,
    provider: "codex",
    status: "idle",
    workspaceId: "tree",
    updatedAt: "2026-01-01",
    cwd: tree,
    ...extra,
  });
  const paseo = {
    agents: [] as object[],
    projects: [
      { projectId: "app", name: "App", kind: "git", path: root },
      { projectId: "hidden", name: "Hidden", kind: "git", path: hidden },
    ],
    workspaces: [
      { workspaceId: "base", name: "Base", project: "App", cwd: root },
      { workspaceId: "tree", name: "Topic", project: "App", cwd: tree },
      { workspaceId: "far", name: "Far", project: "Hidden", cwd: hidden },
    ],
    async run(args: string[]) {
      if (state.paseoDown) throw Error("secret");
      if (args[0] === "provider") return paseoProviders(args);
      if (args[0] === "project") return paseo.projects;
      if (args[0] === "workspace" && args[1] === "ls") return paseo.workspaces;
      if (args[0] === "daemon") throw Error();
      if (args[0] === "ls") return paseo.agents;
      if (args[0] === "workspace") {
        state.writes.push(args);
        return {
          workspaceId: "created",
          project: "App",
          name: "Created",
          background: false,
          isolation: "worktree",
          cwd: join(tmp, "created"),
        };
      }
      if (args[0] === "send") {
        await start(args, () => {});
        return { agentId: args.at(-2), status: "sent" };
      }
      const workspaceId = args[args.indexOf("--workspace") + 1];
      const label = args[args.indexOf("--label") + 1].split("=");
      const agentId = await start(args, (id) =>
        paseo.agents.push(
          paseoAgent(id, {
            status: "running",
            workspaceId,
            labels: Object.fromEntries([label]),
          }),
        ),
      );
      return { agentId, workspaceId };
    },
  };

  const kinds = new Map<string, string>();
  const orcaAgent = (id: string, working = false) => {
    kinds.set(id, "chat");
    return {
      paneKey: "pane:" + id,
      orcaSessionId: id,
      state: working ? "working" : "done",
      agentType: "codex",
      conversationName: "Orca " + id,
      updatedAt: 1_700_000_000_000,
    };
  };
  const row = (path: string, extra: object = {}) => ({
    hostId: "local",
    workspaceKind: "git",
    repoId: "repo-1",
    repo: "app",
    path,
    agents: [] as object[],
    ...extra,
  });
  const orca = {
    accounts: [] as object[],
    active: null as string | null,
    // The account that Orca had active at each start.
    used: [] as (string | null)[],
    rows: [row(root, { isMainWorktree: true }), row(tree)],
    async run(args: string[]) {
      if (args[0] === "account") {
        if (args[1] === "select") orca.active = args.at(-1)!;
        return { accounts: orca.accounts, activeAccountId: orca.active };
      }
      if (args[1] === "ps") return { truncated: false, worktrees: orca.rows };
      if (args[0] === "agent" && args[1] === "list")
        return {
          truncated: false,
          agents: [...kinds].map(([orcaSessionId, kind]) => ({
            orcaSessionId,
            kind,
          })),
        };
      if (args[1] === "send") {
        await start(args, () => {});
        return { status: "accepted" };
      }
      orca.used.push(orca.active);
      const sessionId = await start(args, (id) =>
        orca.rows[1].agents.push(orcaAgent(id, true)),
      );
      const launch = {
        worktreeId: "repo-1::" + tree,
        outcome: { kind: "structured", sessionId },
      };
      return args[0] === "worktree" ? { launch } : launch;
    },
  };
  return {
    root,
    tree,
    git,
    commit,
    pr,
    state,
    paseo,
    paseoAgent,
    orca,
    orcaAgent,
  };
}

type Fixture = ReturnType<typeof fixture>;

async function serve(t: TestContext, f: Fixture) {
  const sources = () =>
    structuredClone({
      tasks: [{ id: "42", title: "Task", url: "" }],
      prs: [f.pr],
      issues: [],
      errors: {},
    });
  const server = createDucky({
    orchestrators: [createPaseo(f.paseo.run), createOrca(f.orca.run)],
    readOpenPR: async (_, number) =>
      number === f.pr.number ? structuredClone(f.pr) : undefined,
    readTaskDetail: async (id) => ({ id, title: "Task", url: "" }),
    readTaskPRs: async () => ({ prs: [structuredClone(f.pr)], partial: false }),
    checkIssues: async () => {},
    getAsanaProject: async (id, asanaKind) => ({
      id,
      name: "Input",
      asanaKind,
    }),
    searchAsanaProjects: async () => [],
    readProjectSources: async (_source, _repository, _ids, hints) => {
      f.state.asked.project = hints?.branches ?? [];
      return sources();
    },
    readSources: async (_ids, hints) => {
      f.state.asked.overview = hints?.branches ?? [];
      return sources();
    },
    ...unwatched,
    readBranchPRs: (...args) => f.state.branchPRs(...args),
    readTrace: async () => "",
  }).local.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const origin = "http://127.0.0.1:" + address.port;
  const read = (route: string) => fetch(origin + "/api/" + route);
  const get = (route: string) => read(route).then((r) => r.json());
  const { csrf } = await get("snapshot");
  const post = async (route: string, body: unknown) => {
    const response = await fetch(origin + "/api/" + route, {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/json",
        "x-ducky-token": csrf,
      },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  await post("selection", { ids: [f.root], listed: [f.root] });
  const bind = async (workspaceId: string, id: string): Promise<string> => {
    const { body } = await post("projects", {
      sourceId: f.root,
      workspaceId,
      tasks: { tracker: "asana", kind: "project", id },
    });
    return body.project.id;
  };
  const projectId = await bind(f.tree, "7");
  const project = (id = projectId): Promise<Snapshot> => get("projects/" + id);
  const offer = (tool: OrchestratorId, id = projectId) =>
    get(`projects/${id}/worktree?pr=7&orchestrator=${tool}`);
  const request = async (extra: Partial<LaunchRequest> = {}) => {
    const value: LaunchRequest = {
      requestId: crypto.randomUUID(),
      orchestrator: "paseo",
      projectId,
      taskId: "42",
      provider: "codex",
      profile: "reviewer",
      instructions: "",
      prNumber: 7,
      revision: f.pr.headRefOid,
      worktreeId: f.tree,
      ...extra,
    };
    return {
      ...value,
      prompt: launchPrompt(value, await project(value.projectId)),
    };
  };
  const launch = (value: unknown) => post("launch", value);
  return { get, read, bind, projectId, project, offer, request, launch };
}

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
      f.state.writes,
      orchestrator === "paseo"
        ? [
            [
              ...["run", "--json", "--no-wait", "--provider", "codex"],
              ...["--workspace", "tree", "--label", "ducky=" + value.requestId],
              ...["--label", "asana=42", "--title", "Asana 42 · reviewer"],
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
      f.git(f.tree, "add", ".");
    },
  ],
  [
    "it is behind the pull request",
    "paseo",
    "It is not at the latest commit of the pull request.",
    (f) => f.git(f.tree, "reset", "-q", "--hard", "HEAD~1"),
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
      f.git(f.tree, "checkout", "-q", "--detach");
      f.git(f.root, "checkout", "-q", "topic");
    },
  ],
  [
    "no worktree is on the branch",
    "orca",
    "No worktree is on this branch.",
    (f) => f.git(f.tree, "checkout", "-q", "--detach"),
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
    "Ducky could not check Paseo.",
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
  f.git(f.tree, "checkout", "-q", "--detach");
  f.git(f.root, "worktree", "add", "-q", moved, "topic");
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
  f.git(f.tree, "checkout", "-q", "--detach");
  f.git(f.root, "checkout", "-q", "topic");
  f.git(f.root, "worktree", "add", "-q", "--detach", linked);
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
  f.git(f.tree, "branch", "-m", f.pr.branch);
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

test("The author keeps its pull request but cannot be reused while a reviewer works", async (t) => {
  // Overview reads the branches of the followed checkout only.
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
  // Not the followed checkout, so only the linked project knows the branch.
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
  assert.deepEqual(f.state.asked, {
    project: ["topic", "topic"],
    overview: ["topic", "topic", "topic"],
  });
  const { agents }: Snapshot = await s.get("snapshot");
  const main = agents.find((a) => a.id === "main");
  assert.deepEqual([main?.branch, main?.branchRepository], ["main", undefined]);
  // Even a pull request from the default branch gets none of its agents.
  f.pr.branch = "main";
  assert.equal((await listed("snapshot")).main, 0);
  // Ducky links the branch when it cannot tell which one is the default.
  f.git(f.root, "symbolic-ref", "--delete", "refs/remotes/origin/HEAD");
  assert.equal((await listed("snapshot")).main, 1);
});

test("An agent on the branch of an unlisted pull request does not join the one of its task", async (t) => {
  const f = fixture();
  // The task has one listed pull request, from another branch.
  f.pr.branch = "mine";
  f.paseo.agents.push(f.paseoAgent("guest", { labels: { asana: "42" } }));
  const s = await serve(t, f);
  const views = ["snapshot", "projects/" + s.projectId];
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
      "Could not check the pull requests of some agents. Check gh auth status.",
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
