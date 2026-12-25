import { paseoProviders } from "./fixture.ts";
import { fakeServices } from "./services.fixture.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { notComparable } from "../browser/lib/work.ts";
import { launchPrompt } from "../shared/launch.ts";
import { type LaunchRequest } from "../shared/schema/launch.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { createOrca } from "./orchestrators/orca.ts";
import { createPaseo } from "./orchestrators/paseo.ts";
import { createDucky } from "./server.ts";

process.env.PASEO_HOME = mkdtempSync(join(tmpdir(), "ducky-paseo-home-"));
delete process.env.PASEO_HOST;

const git = (cwd: string, ...args: string[]) =>
  execFileSync(
    "git",
    ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args],
    { cwd, stdio: "pipe", encoding: "utf8" },
  ).trim();

// A real checkout whose origin is a real repository, and two tools that create
// a workspace for each launch.
function fixture() {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), "ducky-comparisons-")));
  const origin = join(tmp, "origin.git");
  const root = join(tmp, "app");
  git(tmp, "init", "-q", "--bare", "-b", "main", origin);
  // Moves the default branch of origin, which the checkout does not know yet.
  const push = (): string => {
    const tree = git(origin, "hash-object", "-w", "-t", "tree", "/dev/null");
    let parent: string[] = [];
    try {
      parent = ["-p", git(origin, "rev-parse", "--verify", "main")];
    } catch {}
    const commit = git(origin, "commit-tree", tree, ...parent, "-m", "Work");
    git(origin, "update-ref", "refs/heads/main", commit);
    return commit;
  };
  const first = push();
  git(tmp, "clone", "-q", origin, root);
  // Ducky needs a GitHub address, so a fake ssh serves the local repository.
  git(root, "remote", "set-url", "origin", "git@github.com:example/app.git");
  git(root, "config", "ssh.variant", "simple");
  const online = (value: boolean) =>
    git(
      root,
      "config",
      "core.sshCommand",
      value ? `git-upload-pack '${origin}'; :` : "false",
    );
  online(true);

  const state = {
    paseoDown: false,
    // Whether a tool lists the agents it started.
    lists: true,
    fails: false,
    // How Paseo fails to create a worktree.
    broken: undefined as Error | undefined,
    // Holds each start until it resolves.
    gate: undefined as Promise<void> | undefined,
    creates: [] as { tool: OrchestratorId; base: string; branch: string }[],
    // Every command that is not a read.
    writes: 0,
  };
  const option = (args: string[], name: string) => args[args.indexOf(name) + 1];
  const create = (tool: OrchestratorId, base: string, branch: string) => {
    state.creates.push({ tool, base, branch });
    const path = join(tmp, `${tool}-${state.creates.length}`);
    mkdirSync(path);
    return path;
  };

  const paseo = {
    signedOut: [] as string[],
    agents: [] as object[],
    workspaces: [
      { workspaceId: "base", name: "Base", project: "App", cwd: root },
    ],
    async run(args: string[]) {
      if (state.paseoDown) throw Error("secret");
      if (args[0] === "provider") return paseoProviders(args, paseo.signedOut);
      if (args[0] === "project")
        return [{ projectId: "app", name: "App", kind: "git", path: root }];
      if (args[0] === "workspace" && args[1] === "ls") return paseo.workspaces;
      if (args[0] === "daemon") throw Error();
      if (args[0] === "ls") return paseo.agents;
      state.writes++;
      if (args[0] === "workspace") {
        if (state.broken) throw state.broken;
        const cwd = create(
          "paseo",
          option(args, "--base"),
          option(args, "--new-branch"),
        );
        const workspace = {
          workspaceId: cwd,
          name: "Created",
          project: "App",
          cwd,
        };
        paseo.workspaces.push(workspace);
        return { ...workspace, background: false, isolation: "worktree" };
      }
      await state.gate;
      const workspaceId = option(args, "--workspace");
      const agentId = "agent-" + state.writes;
      if (state.lists)
        paseo.list(agentId, workspaceId, option(args, "--label"));
      if (state.fails) throw Error("timed out");
      return { agentId, workspaceId };
    },
    list(id: string, workspaceId: string, label: string) {
      paseo.agents.push({
        id,
        name: "Paseo " + id,
        provider: "codex",
        status: "running",
        workspaceId,
        updatedAt: "2026-01-01",
        cwd: workspaceId,
        labels: Object.fromEntries([label.split("=")]),
      });
    },
  };

  const row = (path: string, extra: object) => ({
    hostId: "local",
    workspaceKind: "git",
    repoId: "repo-1",
    repo: "app",
    path,
    agents: [] as object[],
    ...extra,
  });
  const orca = {
    signedOut: false,
    rows: [row(root, { isMainWorktree: true })],
    async run(args: string[]) {
      if (args[0] === "account")
        return {
          accounts: [
            {
              id: "work",
              email: "work@example.com",
              needsSignIn: orca.signedOut,
            },
          ],
          activeAccountId: "work",
        };
      if (args[1] === "ps") return { truncated: false, worktrees: orca.rows };
      if (args[1] === "list") return { truncated: false, agents: [] };
      state.writes++;
      const branch = option(args, "--branch");
      const path = create("orca", option(args, "--base-branch"), branch);
      const created = row(path, { branch: "refs/heads/" + branch });
      orca.rows.push(created);
      await state.gate;
      const sessionId = "agent-" + state.writes;
      if (state.lists) orca.list(sessionId, created);
      if (state.fails) throw Error("timed out");
      return {
        launch: {
          worktreeId: "repo-1::" + path,
          outcome: { kind: "structured", sessionId },
        },
      };
    },
    list(id: string, at: { agents: object[] }) {
      at.agents.push({
        paneKey: "pane:" + id,
        orcaSessionId: id,
        state: "working",
        agentType: "codex",
        updatedAt: 1_700_000_000_000,
      });
    },
  };
  const dbPath = join(tmp, "test.sqlite");
  return { root, first, push, online, state, paseo, orca, dbPath };
}

type Fixture = ReturnType<typeof fixture>;

async function open(t: TestContext, f: Fixture) {
  const sources = () => ({
    tasks: ["42", "43"].map((id) => ({ id, title: "Task", url: "" })),
    prs: [],
    issues: [],
    errors: {},
  });
  const server = createDucky({
    ...fakeServices,
    dbPath: f.dbPath,
    orchestrators: [createPaseo(f.paseo.run), createOrca(f.orca.run)],
    readOpenPR: async () => undefined,
    readTaskDetail: async (id) => ({ id, title: "Task", url: "" }),
    readTaskPRs: async () => ({ prs: [], partial: false }),
    checkIssues: async () => {},
    getAsanaProject: async (id, asanaKind) => ({
      id,
      name: "Input",
      asanaKind,
    }),
    searchAsanaProjects: async () => [],
    readProjectSources: async () => sources(),
    readSources: async () => sources(),
    readTrace: async () => "",
  }).local.listen(0, "127.0.0.1");
  const close = () =>
    new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  t.after(() => server.listening && close());
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const origin = "http://127.0.0.1:" + address.port;
  const get = async (route: string) => {
    const response = await fetch(origin + "/api/" + route);
    return { status: response.status, body: await response.json() };
  };
  const { csrf } = (await get("snapshot")).body;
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
  return { get, post, close };
}

async function serve(t: TestContext, f: Fixture) {
  const { get, post, close } = await open(t, f);
  await post("selection", { ids: [f.root], listed: [f.root] });
  await post("projects", {
    sourceId: f.root,
    workspaceId: f.root,
    tasks: { tracker: "asana", kind: "project", id: "7" },
  });
  // After a restart, the project is there already.
  const projectId: string = (await get("snapshot")).body.projects[0].id;
  const project = async (): Promise<Snapshot> =>
    (await get("projects/" + projectId)).body;
  // Reading a project links agents to launches, so a request reads it only here.
  const data = await project();
  const start = () => get(`projects/${projectId}/start`);
  const comparison = { id: crypto.randomUUID(), commit: f.first };
  const request = (extra: Partial<LaunchRequest> = {}) => {
    const value: LaunchRequest = {
      requestId: crypto.randomUUID(),
      orchestrator: "paseo",
      projectId,
      taskId: "42",
      provider: "codex",
      profile: "auto",
      instructions: "",
      comparison,
      ...extra,
    };
    return { ...value, prompt: launchPrompt(value, data) };
  };
  const launch = (value: unknown) => post("launch", value);
  return { get, post, close, project, start, comparison, request, launch };
}

const full = {
  status: 409,
  body: { error: "Both agents of this comparison already started." },
};

// Waits until the tools received this many launches, or the test times out.
async function created(t: TestContext, f: Fixture, count: number) {
  while (f.state.creates.length < count && !t.signal.aborted)
    await new Promise((resolve) => setTimeout(resolve, 5));
}

test("Both agents start from the same commit even when origin moves between them", async (t) => {
  const f = fixture();
  const s = await serve(t, f);
  const [a, b] = [s.request(), s.request({ orchestrator: "orca" })];
  assert.equal((await s.launch(a)).body.assignment.status, "started");
  const moved = f.push();
  assert.equal((await s.start()).body.commit, moved);
  assert.equal(git(f.root, "rev-parse", "origin/main"), moved);
  assert.equal((await s.launch(b)).body.assignment.status, "started");
  assert.deepEqual(f.state.creates, [
    { tool: "paseo", base: f.first, branch: "ducky/" + a.requestId },
    { tool: "orca", base: f.first, branch: "ducky/" + b.requestId },
  ]);
  assert.deepEqual(
    (await s.project()).assignments!.map((r) => [
      r.requestId,
      r.comparison,
      r.instructions,
    ]),
    [
      [b.requestId, s.comparison, ""],
      [a.requestId, s.comparison, ""],
    ],
  );
});

test("A comparison takes two different bots with the same job", async (t) => {
  const f = fixture();
  const s = await serve(t, f);
  const settings = {
    orchestrator: "paseo",
    account: "codex",
    provider: "codex",
  };
  const bots = ["A", "B"].map((name) => ({
    ...{ id: crypto.randomUUID(), sourceId: f.root, name, picture: "cat" },
    ...{ job: "auto", settings, instructions: "Bot " + name, comments: false },
  }));
  assert.equal((await s.post("bots", { type: "save", bots })).status, 200);
  const [a, b] = bots.map(({ id, instructions }) => ({ id, instructions }));
  assert.equal((await s.launch(s.request({ bot: a }))).status, 200);
  const again = await s.launch(s.request({ bot: a }));
  assert.equal(again.status, 409);
  assert.match(again.body.error, /two different bots/);
  assert.equal((await s.launch(s.request({ bot: b }))).status, 200);
  assert.deepEqual(
    (await s.project()).assignments!.map((x) => x.botId),
    [b.id, a.id],
  );
});

test("A launch without a comparison still starts from the default branch", async (t) => {
  const f = fixture();
  const s = await serve(t, f);
  const { status } = await s.launch(s.request({ comparison: undefined }));
  assert.equal(status, 200);
  assert.equal(f.state.creates[0].base, "origin/main");
});

test("An agent that could not start is retried without starting the other again", async (t) => {
  const f = fixture();
  // The account signs out after the form checked it, so only the adapter refuses.
  const run = f.orca.run;
  let reads = 0;
  f.orca.run = async (args) => {
    if (args[0] === "account") f.orca.signedOut = ++reads === 2;
    return run(args);
  };
  const s = await serve(t, f);
  const [a, b] = [s.request(), s.request({ orchestrator: "orca" })];
  const [first, second] = await Promise.all([s.launch(a), s.launch(b)]);
  assert.equal(first.body.assignment.status, "started");
  assert.equal(second.status, 409);
  assert.match(second.body.error, /signed out in Orca/);
  assert.deepEqual(
    (await s.project()).assignments!.map((r) => [r.requestId, r.status]),
    [[a.requestId, "started"]],
  );
  const retried = await s.launch(b);
  assert.equal(retried.body.assignment.status, "started");
  assert.deepEqual(
    f.state.creates.map((c) => c.tool),
    ["paseo", "orca"],
  );
  // The same request again answers from its record.
  assert.deepEqual(await s.launch(b), {
    status: 200,
    body: { assignment: retried.body.assignment },
  });
  assert.equal(f.state.creates.length, 2);
});

test("A third agent is refused", async (t) => {
  const f = fixture();
  const s = await serve(t, f);
  await s.launch(s.request());
  await s.launch(s.request());
  assert.deepEqual(await s.launch(s.request()), full);
  assert.equal(f.state.creates.length, 2);
  // The places belong to one comparison only.
  const other = { id: crypto.randomUUID(), commit: f.first };
  assert.equal((await s.launch(s.request({ comparison: other }))).status, 200);
});

test("Two requests at once for the last place start one agent", async (t) => {
  const f = fixture();
  const s = await serve(t, f);
  await s.launch(s.request());
  const answers = await Promise.all([
    s.launch(s.request()),
    s.launch(s.request({ orchestrator: "orca" })),
  ]);
  assert.deepEqual(answers.map((r) => r.status).sort(), [200, 409]);
  assert.deepEqual(
    answers.find((r) => r.status === 409),
    full,
  );
  assert.equal(f.state.creates.length, 2);
});

test("An unconfirmed launch gives its place back after five minutes", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const f = fixture();
  const s = await serve(t, f);
  await s.launch(s.request());
  Object.assign(f.state, { lists: false, fails: true });
  const lost = await s.launch(s.request());
  assert.equal(lost.body.assignment.status, "uncertain");
  Object.assign(f.state, { lists: true, fails: false });
  t.mock.timers.tick(5 * 60_000 - 1000);
  assert.deepEqual(await s.launch(s.request()), full);
  t.mock.timers.tick(1000);
  assert.equal((await s.launch(s.request())).status, 200);
  assert.deepEqual(await s.launch(s.request()), full);
  assert.equal(f.state.creates.length, 3);
});

test("An unconfirmed launch keeps its place while a tool lists its agent", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const f = fixture();
  const s = await serve(t, f);
  await s.launch(s.request());
  f.state.fails = true;
  const lost = await s.launch(s.request({ orchestrator: "orca" }));
  assert.equal(lost.body.assignment.status, "uncertain");
  // With a second chat in the worktree, Ducky cannot tell which one it started.
  f.orca.list("other", f.orca.rows[1]);
  t.mock.timers.tick(6 * 60_000);
  const [record] = (await s.project()).assignments!;
  assert.equal(record.status, "uncertain");
  assert.deepEqual(await s.launch(s.request()), full);
});

test("A place is not given away while the tool that may have its agent is down", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const f = fixture();
  const s = await serve(t, f);
  await s.launch(s.request({ orchestrator: "orca" }));
  Object.assign(f.state, { lists: false, fails: true });
  await s.launch(s.request());
  Object.assign(f.state, { lists: true, fails: false });
  t.mock.timers.tick(6 * 60_000);
  const value = s.request({ orchestrator: "orca" });
  f.state.paseoDown = true;
  const refused = await s.launch(value);
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /could not check Paseo/);
  f.state.paseoDown = false;
  assert.equal((await s.launch(value)).status, 200);
});

const timeout = 20_000;

test(
  "A launch that waits for its turn in Orca keeps its place",
  { timeout },
  async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const f = fixture();
    const s = await serve(t, f);
    let release = () => {};
    f.state.gate = new Promise((resolve) => (release = resolve));
    Object.assign(f.state, { lists: false, fails: true });
    const orchestrator = "orca";
    const first = s.launch(s.request({ orchestrator }));
    await created(t, f, 1);
    const second = s.launch(s.request({ orchestrator }));
    while ((await s.project()).assignments!.length < 2);
    t.mock.timers.tick(6 * 60_000);
    assert.deepEqual(await s.launch(s.request()), full);
    release();
    assert.equal((await first).body.assignment.status, "uncertain");
    assert.equal((await second).body.assignment.status, "uncertain");
    // The wait does not count in the time that Orca has to list the agents.
    assert.deepEqual(await s.launch(s.request()), full);
    t.mock.timers.tick(5 * 60_000);
    Object.assign(f.state, { lists: true, fails: false });
    assert.equal((await s.launch(s.request())).status, 200);
  },
);

test(
  "A launch that a refresh confirmed stays confirmed when its answer is lost",
  { timeout },
  async (t) => {
    const f = fixture();
    const s = await serve(t, f);
    let release = () => {};
    f.state.gate = new Promise((resolve) => (release = resolve));
    Object.assign(f.state, { lists: false, fails: true });
    const answer = s.launch(s.request({ orchestrator: "orca" }));
    await created(t, f, 1);
    f.orca.list("late", f.orca.rows[1]);
    assert.equal((await s.project()).assignments![0].agentId, "late");
    release();
    const { assignment } = (await answer).body;
    assert.deepEqual(
      [assignment.status, assignment.agentId],
      ["started", "late"],
    );
  },
);

test("A worktree that Paseo refuses to create leaves the place free", async (t) => {
  const f = fixture();
  const s = await serve(t, f);
  await s.launch(s.request({ orchestrator: "orca" }));
  const value = s.request();
  f.state.broken = Error("secret");
  const refused = await s.launch(value);
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /started nothing/);
  assert.doesNotMatch(refused.body.error, /secret/);
  assert.equal((await s.project()).assignments!.length, 1);
  f.state.broken = undefined;
  assert.equal((await s.launch(value)).body.assignment.status, "started");
  assert.deepEqual(await s.launch(s.request()), full);
});

test("A worktree that Paseo did not confirm in time keeps the place", async (t) => {
  const f = fixture();
  const s = await serve(t, f);
  await s.launch(s.request({ orchestrator: "orca" }));
  f.state.broken = Object.assign(Error("secret"), { killed: true });
  const lost = await s.launch(s.request());
  assert.equal(lost.body.assignment.status, "uncertain");
  f.state.broken = undefined;
  assert.deepEqual(await s.launch(s.request()), full);
});

test("Agents that work in one checkout cannot be compared, whatever their workspaces", async (t) => {
  const f = fixture();
  const s = await serve(t, f);
  const paths = ["one", "two"].map((name) => join(f.root, "..", name));
  for (const [i, path] of paths.entries()) {
    git(f.root, "worktree", "add", "-q", "--detach", path);
    mkdirSync(join(path, "src"));
    f.paseo.workspaces.push({
      ...{ workspaceId: "ws-" + i, name: "W", project: "App", cwd: path },
    });
    f.paseo.list("agent-" + i, "ws-" + i, "ducky=" + i);
  }
  const reasons = async (...folders: string[]) => {
    for (const [i, cwd] of folders.entries())
      Object.assign(f.paseo.agents[i], { cwd });
    const { agents }: Snapshot = (await s.get("snapshot")).body;
    return agents.map((a) => notComparable(a, agents, { sourceId: f.root }));
  };
  const [one, two] = paths;
  assert.deepEqual(await reasons(one, join(two, "src")), [
    undefined,
    undefined,
  ]);
  for (const reason of await reasons(one, join(one, "src")))
    assert.match(reason!, /shares its worktree/);
  const [apart, main] = await reasons(one, f.root);
  assert.equal(apart, undefined);
  assert.match(main!, /main checkout/);
});

test("Both agents get the same task, commit, profile, instructions and related IDs", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const f = fixture();
  const commit = f.push();
  const s = await serve(t, f);
  assert.equal((await s.start()).body.commit, commit);
  Object.assign(f.state, { lists: false, fails: true });
  const instructions = "Use spaces.";
  await s.launch(s.request({ instructions }));
  // Even a launch that lost its place decides what the other one gets.
  t.mock.timers.tick(6 * 60_000);
  const { id } = s.comparison;
  for (const extra of [
    { taskId: "43" },
    { comparison: { id, commit } },
    { profile: "custom" as const },
    { instructions: "Use tabs." },
    { includeRelated: false },
  ]) {
    const { status, body } = await s.launch(
      s.request({ instructions, ...extra }),
    );
    assert.equal(status, 409, JSON.stringify(extra));
    assert.match(body.error, /need the same task/);
  }
  assert.equal(f.state.creates.length, 1);
  Object.assign(f.state, { lists: true, fails: false });
  const same = s.request({ instructions, includeRelated: true });
  assert.equal((await s.launch(same)).status, 200);
});

test("A commit outside the default branch is refused", async (t) => {
  const f = fixture();
  const s = await serve(t, f);
  git(f.root, "commit", "-q", "--allow-empty", "-m", "Local");
  const { id } = s.comparison;
  for (const commit of [git(f.root, "rev-parse", "HEAD"), "a".repeat(40)]) {
    const { status, body } = await s.launch(
      s.request({ comparison: { id, commit } }),
    );
    assert.equal(status, 409);
    assert.match(body.error, /not on the default branch/);
  }
  assert.equal(f.state.writes, 0);
  assert.deepEqual((await s.project()).assignments, []);
});

test("A comparison needs a task and a profile that writes code from it", async (t) => {
  const f = fixture();
  const s = await serve(t, f);
  const pr = { prNumber: 7, revision: "a".repeat(40) };
  for (const extra of [
    { profile: "architect" as const },
    { ...pr },
    { ...pr, taskId: undefined },
    { ...pr, worktreeId: f.root },
    { existingAgentId: "agent-1" },
  ])
    assert.equal(
      (await s.launch(s.request(extra))).status,
      400,
      JSON.stringify(extra),
    );
  assert.equal(f.state.writes, 0);
});

test("The start of a comparison is the latest commit of origin", async (t) => {
  const f = fixture();
  const s = await serve(t, f);
  const commit = f.push();
  assert.deepEqual(await s.start(), {
    status: 200,
    body: { commit, base: "main", latest: true },
  });
  f.push();
  f.online(false);
  assert.deepEqual(await s.start(), {
    status: 200,
    body: { commit, base: "main", latest: false },
  });
  git(f.root, "symbolic-ref", "--delete", "refs/remotes/origin/HEAD");
  assert.deepEqual(await s.start(), {
    status: 409,
    body: { error: "Set origin/HEAD before launching a worktree." },
  });
});

test("The kept result can change, be removed and survive a restart", async (t) => {
  const f = fixture();
  const s = await serve(t, f);
  const start = async () =>
    (await s.launch(s.request())).body.assignment.agentId as string;
  const [a, b] = [await start(), await start()];
  const { writes } = f.state;
  const taskId = "42";
  const ok = { status: 200, body: { ok: true } };
  const kept = async (from = s) => [
    (await from.get("snapshot")).body.kept,
    (await from.project()).kept,
  ];
  assert.deepEqual(await kept(), [{}, {}]);
  assert.deepEqual(await s.post("kept", { taskId, agentId: a }), ok);
  assert.deepEqual(await kept(), [{ 42: a }, { 42: a }]);
  assert.deepEqual(await s.post("kept", { taskId, agentId: b }), ok);
  await s.close();
  const again = await serve(t, f);
  assert.deepEqual(await kept(again), [{ 42: b }, { 42: b }]);

  assert.equal(
    (await again.post("kept", { taskId, agentId: "missing" })).status,
    404,
  );
  assert.equal((await again.post("kept", { taskId })).status, 400);
  f.state.paseoDown = true;
  assert.equal((await again.post("kept", { taskId, agentId: a })).status, 502);
  assert.deepEqual((await again.get("snapshot")).body.kept, { 42: b });
  // Removing the mark needs no tool, because the agent can be gone.
  assert.deepEqual(await again.post("kept", { taskId, agentId: null }), ok);
  assert.deepEqual((await again.get("snapshot")).body.kept, {});
  assert.equal(f.state.writes, writes);
});
