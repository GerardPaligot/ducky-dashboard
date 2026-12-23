import { unwatched } from "../fixture.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { launchPrompt } from "../../shared/launch.ts";
import {
  type Agent,
  type LaunchRequest,
  type Snapshot,
} from "../../shared/schema.ts";
import { createDucky } from "../server.ts";
import { createPaseo } from "./paseo.ts";
import { createOrca, orca } from "./orca.ts";

process.env.PASEO_HOME = mkdtempSync(join(tmpdir(), "ducky-paseo-home-"));
delete process.env.PASEO_HOST;

const notInstalled = () => Object.assign(Error(), { code: "ENOENT" });

function fixture() {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), "ducky-orca-")));
  const root = join(tmp, "app");
  execFileSync("git", ["init", "-q", root]);
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: root, stdio: "pipe" });
  git("remote", "add", "origin", "https://github.com/example/app.git");
  git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  const directory = (name: string) => {
    mkdirSync(join(tmp, name));
    return join(tmp, name);
  };

  const paseo = {
    down: undefined as Error | undefined,
    agents: [] as Record<string, unknown>[],
    writes: [] as string[][],
    projects: [{ projectId: "android", name: "App", kind: "git", path: root }],
    async run(args: string[]) {
      if (paseo.down) throw paseo.down;
      if (args[0] === "project") return paseo.projects;
      if (args[0] === "workspace" && args[1] === "ls")
        return [
          { workspaceId: "workspace", name: "Base", project: "App", cwd: root },
        ];
      if (args[0] === "daemon") throw Error();
      if (args[0] === "ls") return paseo.agents;
      paseo.writes.push(args);
      return { agentId: args.at(-2), status: "sent" };
    },
  };

  const row = (path: string, extra: object = {}) => ({
    hostId: "local",
    workspaceKind: "git",
    repoId: "repo-1",
    repo: "app",
    path,
    branch: "refs/heads/topic",
    displayName: "Orca workspace",
    agents: [] as Record<string, unknown>[],
    ...extra,
  });
  const main = row(root, { isMainWorktree: true, displayName: "main" });
  const state = {
    down: undefined as Error | undefined,
    truncated: false,
    rows: [main],
    kinds: new Map<string, string>(),
    writes: [] as string[][],
    outcome: "structured",
    async run(args: string[]) {
      if (state.down) throw state.down;
      if (args[1] === "ps")
        return { truncated: state.truncated, worktrees: state.rows };
      if (args[0] === "agent" && args[1] === "list")
        return {
          truncated: false,
          agents: [...state.kinds].map(([orcaSessionId, kind]) => ({
            orcaSessionId,
            kind,
          })),
        };
      if (args[1] === "models")
        return {
          models: [
            { id: "gpt-test", label: "GPT test", efforts: [{ value: "high" }] },
          ],
        };
      state.writes.push(args);
      if (args[1] === "send") return { status: "accepted" };
      if (args[1] === "activate") return {};
      const branch = args[args.indexOf("--branch") + 1];
      const path = directory("created-" + state.writes.length);
      const created = row(path, { branch: "refs/heads/" + branch });
      state.rows.push(created);
      return {
        // A launch can succeed without the worktree details.
        worktree: args.includes("--agent")
          ? undefined
          : { id: "repo-1::" + path, path, displayName: "Created" },
        launch: {
          worktreeId: "repo-1::" + path,
          outcome:
            state.outcome === "structured"
              ? { kind: "structured", handle: "h", sessionId: "launched" }
              : { kind: "terminal", handle: "h" },
        },
      };
    },
  };
  const orcaAgent = (id: string, extra: object = {}) => {
    state.kinds.set(id, "chat");
    return {
      paneKey: "pane:" + id,
      orcaSessionId: id,
      state: "done",
      agentType: "codex",
      conversationName: "Orca " + id,
      updatedAt: 1_700_000_000_000,
      mainAgent: { state: "done", outcome: "success" },
      activity: { unread: false },
      ...extra,
    };
  };
  const paseoAgent = (id: string, extra: object = {}) => ({
    id,
    name: "Paseo " + id,
    provider: "codex",
    status: "idle",
    workspaceId: "workspace",
    updatedAt: "2026-01-01",
    cwd: root,
    ...extra,
  });
  return {
    tmp,
    root,
    directory,
    row,
    main,
    paseo,
    state,
    orcaAgent,
    paseoAgent,
  };
}

type Fixture = ReturnType<typeof fixture>;

async function serve(t: TestContext, f: Fixture, dbPath?: string) {
  const data = {
    tasks: [{ id: "42", title: "Task", url: "" }],
    prs: [],
    errors: {},
  };
  const server = createDucky({
    dbPath,
    orchestrators: [createPaseo(f.paseo.run), createOrca(f.state.run)],
    async readOpenPR() {
      return undefined;
    },
    async readTaskDetail(id) {
      return { id, title: "Task", url: "" };
    },
    async readTaskPRs() {
      return { prs: [], partial: false };
    },
    async checkIssues() {},
    async getAsanaProject(id, asanaKind) {
      return { id, name: "Input", asanaKind };
    },
    async searchAsanaProjects() {
      return [];
    },
    async readProjectSources() {
      return structuredClone(data);
    },
    async readSources() {
      return { tasks: [], prs: [], issues: [], errors: {} };
    },
    ...unwatched,
    async readTrace() {
      return "";
    },
  }).local.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const origin = "http://127.0.0.1:" + address.port;
  const get = (route: string) =>
    fetch(origin + "/api/" + route).then((r) => r.json());
  const { csrf } = await get("snapshot");
  const post = (route: string, body: unknown) =>
    fetch(origin + "/api/" + route, {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/json",
        "x-ducky-token": csrf,
      },
      body: JSON.stringify(body),
    });
  const bind = async () => {
    assert.ok(
      (await post("selection", { ids: [f.root], listed: [f.root] })).ok,
    );
    const reply = await post("projects", {
      sourceId: f.root,
      workspaceId: f.root,
      tasks: { tracker: "asana", kind: "project", id: "7" },
    });
    return (await reply.json()).project.id as string;
  };
  const request = async (projectId: string, extra: Partial<LaunchRequest>) => {
    const value: LaunchRequest = {
      requestId: crypto.randomUUID(),
      orchestrator: "orca",
      projectId,
      taskId: "42",
      provider: "codex",
      profile: "auto",
      instructions: "",
      ...extra,
    };
    const detail: Snapshot = await get("projects/" + projectId);
    return { ...value, prompt: launchPrompt(value, detail) };
  };
  const close = async () => {
    server.close();
    await once(server, "close");
  };
  return { get, post, bind, request, close };
}

const ids = (snapshot: Snapshot) => snapshot.agents.map((a) => a.id).sort();

test("Paseo and Orca agents in the same checkout share one project", async (t) => {
  const f = fixture();
  f.paseo.agents.push(f.paseoAgent("one"));
  f.main.agents.push(f.orcaAgent("two"));
  const s = await serve(t, f);
  assert.deepEqual((await s.get("snapshot")).agents, []);
  const project = await s.bind();
  const snapshot: Snapshot = await s.get("snapshot");
  assert.equal(snapshot.sources?.length, 1);
  assert.deepEqual(snapshot.sources?.[0].orchestrators, ["paseo", "orca"]);
  assert.deepEqual(snapshot.sources?.[0].workspaces, [
    { id: f.root, name: "Base" },
  ]);
  assert.deepEqual(
    snapshot.agents.map((a) => [a.id, a.orchestrator, a.canStop, a.canOpen]),
    [
      ["one", "paseo", true, false],
      ["two", "orca", false, true],
    ],
  );
  assert.deepEqual(ids(await s.get("projects/" + project)), ["one", "two"]);
});

test("A working agent in either tool blocks reuse of its checkout", async (t) => {
  for (const busy of ["orca", "paseo"] as const) {
    const f = fixture();
    const idle = busy === "orca" ? "paseo" : "orca";
    const other = f.orcaAgent("two", { state: "working" });
    f.paseo.agents.push(
      f.paseoAgent("one", { status: busy === "paseo" ? "running" : "idle" }),
    );
    f.main.agents.push(busy === "orca" ? other : f.orcaAgent("two"));
    const s = await serve(t, f);
    const project = await s.bind();
    const reuse = async () =>
      s.post(
        "launch",
        await s.request(project, {
          orchestrator: idle,
          existingAgentId: idle === "paseo" ? "one" : "two",
        }),
      );
    for (const route of ["snapshot", "projects/" + project])
      assert.deepEqual(
        (await s.get(route)).agents.map((a: Agent) => a.reusable),
        [false, false],
      );
    assert.equal((await reuse()).status, 409);
    assert.deepEqual([f.paseo.writes, f.state.writes], [[], []]);
    f.paseo.agents[0].status = "idle";
    other.state = "done";
    f.main.agents[0].state = "done";
    const sent = await (await reuse()).json();
    assert.equal(sent.assignment.status, "started");
    assert.equal(sent.assignment.workspaceId, f.root);
    const writes = idle === "paseo" ? f.paseo.writes : f.state.writes;
    assert.equal(writes.length, 1);
    if (idle === "orca") assert.equal(writes[0][2], "orca_session_id:two");
  }
});

test("A working agent that Ducky cannot place still blocks reuse of its checkout", async (t) => {
  const cases: [string, "paseo" | "orca", (f: Fixture) => void][] = [
    [
      "duplicate Paseo project name",
      "orca",
      (f) => {
        f.paseo.projects.push({
          projectId: "twin",
          name: "App",
          kind: "git",
          path: f.directory("twin"),
        });
        f.paseo.agents.push(f.paseoAgent("busy", { status: "running" }));
      },
    ],
    [
      "Paseo agent without a workspace",
      "paseo",
      (f) =>
        f.paseo.agents.push(
          f.paseoAgent("busy", { status: "running", workspaceId: null }),
        ),
    ],
    [
      "Orca folder workspace",
      "paseo",
      (f) => {
        const folder = f.row(f.root, { workspaceKind: "folder" });
        folder.agents.push(f.orcaAgent("busy", { state: "working" }));
        f.state.rows.push(folder);
      },
    ],
  ];
  for (const [name, orchestrator, occupy] of cases) {
    const f = fixture();
    f.paseo.agents.push(f.paseoAgent("one"));
    f.main.agents.push(f.orcaAgent("two"));
    const s = await serve(t, f);
    const project = await s.bind();
    const existingAgentId = orchestrator === "paseo" ? "one" : "two";
    const reuse = async () =>
      s.post(
        "launch",
        await s.request(project, { orchestrator, existingAgentId }),
      );
    occupy(f);
    assert.equal((await reuse()).status, 409, name);
    assert.deepEqual([f.paseo.writes, f.state.writes], [[], []], name);
  }
});

test("One tool down leaves the other usable, except for reuse", async (t) => {
  const f = fixture();
  f.paseo.agents.push(f.paseoAgent("one"));
  f.main.agents.push(f.orcaAgent("two"));
  const s = await serve(t, f);
  const project = await s.bind();
  f.paseo.down = Error("secret");
  const snapshot: Snapshot = await s.get("snapshot");
  assert.deepEqual(ids(snapshot), ["two"]);
  assert.deepEqual(Object.keys(snapshot.errors), ["paseo"]);
  assert.ok(!JSON.stringify(snapshot).includes("secret"));
  const reuse = await s.post(
    "launch",
    await s.request(project, { existingAgentId: "two" }),
  );
  assert.equal(reuse.status, 409);
  assert.match((await reuse.json()).error, /Paseo/);
  assert.equal(f.state.writes.length, 0);
  const launched = await s.post("launch", await s.request(project, {}));
  assert.equal((await launched.json()).assignment.status, "started");
  f.paseo.down = notInstalled();
  const absent: Snapshot = await s.get("snapshot");
  assert.deepEqual(absent.errors, {});
  assert.deepEqual(absent.sources?.[0].orchestrators, ["orca"]);
});

test("An Orca launch runs once with the requested repository, model and prompt", async (t) => {
  const f = fixture();
  const s = await serve(t, f);
  const project = await s.bind();
  const launch = await s.request(project, {
    model: "gpt-test",
    reasoning: "high",
  });
  const first = await (await s.post("launch", launch)).json();
  await s.post("launch", launch);
  assert.equal(first.assignment.agentId, "launched");
  assert.equal(first.assignment.workspaceId, join(f.tmp, "created-1"));
  assert.equal(f.state.writes.length, 1);
  assert.deepEqual(f.state.writes[0], [
    "worktree",
    "create",
    "--repo",
    "id:repo-1",
    "--name",
    "Asana 42 · auto",
    "--branch",
    "ducky/" + launch.requestId,
    "--base-branch",
    "origin/main",
    "--no-parent",
    "--agent",
    "codex",
    "--surface",
    "chat",
    "--model",
    "gpt-test",
    "--effort",
    "high",
    "--prompt",
    launch.prompt,
  ]);
  assert.equal(f.paseo.writes.length, 0);
});

test("An unconfirmed Orca launch is recovered through its branch", async (t) => {
  const f = fixture();
  const s = await serve(t, f);
  const project = await s.bind();
  f.state.outcome = "terminal";
  const launch = await s.request(project, {});
  const reply = await (await s.post("launch", launch)).json();
  assert.equal(reply.assignment.status, "uncertain");
  const created = f.state.rows[1];
  // Orca adds a suffix when the branch name is taken, and reports no task.
  created.branch += "-2";
  created.agents.push(f.orcaAgent("recovered", { state: "working" }));
  const detail: Snapshot = await s.get("projects/" + project);
  assert.equal(detail.assignments?.[0].status, "started");
  assert.equal(detail.assignments?.[0].agentId, "recovered");
  assert.equal(detail.agents[0].taskId, "42");
});

test("An unconfirmed Orca launch stays unconfirmed while two chats could be it", async (t) => {
  const f = fixture();
  const s = await serve(t, f);
  const project = await s.bind();
  f.state.outcome = "terminal";
  await s.post("launch", await s.request(project, {}));
  f.state.rows[1].agents.push(f.orcaAgent("other"), f.orcaAgent("launched"));
  const detail: Snapshot = await s.get("projects/" + project);
  assert.equal(detail.assignments?.[0].status, "uncertain");
  assert.equal(detail.assignments?.[0].agentId, undefined);
});

test("Orca agents cannot be stopped, and open activates their checkout", async (t) => {
  const f = fixture();
  f.main.agents.push(f.orcaAgent("two", { state: "working" }));
  const s = await serve(t, f);
  await s.bind();
  const stop = await s.post("action", { type: "stop", id: "two" });
  assert.equal(stop.status, 409);
  assert.equal(
    (await stop.json()).error,
    "Orca does not support stopping an agent from Ducky.",
  );
  assert.equal(f.state.writes.length, 0);
  assert.equal(
    (await s.post("action", { type: "open", id: "missing" })).status,
    404,
  );
  assert.ok((await s.post("action", { type: "open", id: "two" })).ok);
  assert.deepEqual(f.state.writes, [
    ["worktree", "activate", "--worktree", "path:" + f.root],
  ]);
});

test("Orca rows map to statuses and leave out checkouts Ducky cannot use", async (t) => {
  const f = fixture();
  f.main.agents.push(
    f.orcaAgent("working", { state: "working" }),
    f.orcaAgent("blocked", { state: "blocked" }),
    f.orcaAgent("waiting", { state: "waiting" }),
    f.orcaAgent("unknown", { state: "compacting" }),
    f.orcaAgent("failed", {
      mainAgent: { state: "done", outcome: "failure" },
      activity: { unread: true },
    }),
    f.orcaAgent("done", { activity: { unread: true } }),
  );
  const hidden = (id: string, extra: object) => {
    const row = f.row(f.directory(id), extra);
    row.agents.push(f.orcaAgent(id));
    return row;
  };
  const terminal = f.row(f.directory("terminal"));
  terminal.agents.push(f.orcaAgent("terminal"));
  f.state.kinds.set("terminal", "terminal");
  const missing = f.row(join(f.tmp, "gone"));
  missing.agents.push(f.orcaAgent("gone"));
  f.state.rows.push(
    terminal,
    missing,
    hidden("archived", { isArchived: true }),
    hidden("remote", { hostId: "ssh:box" }),
    hidden("folder", { workspaceKind: "folder" }),
  );
  const s = await serve(t, f);
  assert.ok(
    (await s.post("selection", { ids: [f.root], listed: [f.root] })).ok,
  );
  const snapshot: Snapshot = await s.get("snapshot");
  assert.deepEqual(
    Object.fromEntries(
      snapshot.agents.map((a) => [a.id, [a.status, a.unread]]),
    ),
    {
      working: ["running", false],
      blocked: ["waiting", false],
      waiting: ["waiting", false],
      unknown: ["running", false],
      failed: ["failed", true],
      done: ["done", true],
      terminal: ["done", false],
    },
  );
  assert.equal(
    snapshot.agents.find((a) => a.id === "terminal")?.reusable,
    false,
  );
  assert.equal(snapshot.sources?.[0].workspaceCount, 2);
  f.state.truncated = true;
  assert.deepEqual(Object.keys((await s.get("snapshot")).errors), ["orca"]);
});

async function upgrade(t: TestContext, conflict: boolean) {
  const f = fixture();
  const dbPath = join(f.tmp, "projects.sqlite");
  const requestId = crypto.randomUUID();
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE selection (id TEXT PRIMARY KEY) STRICT;
    INSERT INTO selection VALUES ('android');
    CREATE TABLE projects (
      id TEXT PRIMARY KEY, paseoProjectId TEXT NOT NULL, asanaProjectId TEXT NOT NULL,
      workspaceId TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      workspaceName TEXT NOT NULL, repository TEXT NOT NULL,
      UNIQUE (paseoProjectId, asanaProjectId)
    ) STRICT;
    INSERT INTO projects VALUES ('11111111-1111-4111-8111-111111111111','android','7','workspace','Input','Base','example/app');
    CREATE TABLE assignments (
      requestId TEXT PRIMARY KEY,
      projectId TEXT NOT NULL REFERENCES projects(id),
      digest TEXT NOT NULL,
      record TEXT NOT NULL
    ) STRICT;
  `);
  // The same checkout is already bound under its path, so adoption conflicts.
  if (conflict)
    db.prepare("INSERT INTO projects VALUES (?,?,?,?,?,?,?)").run(
      "22222222-2222-4222-8222-222222222222",
      f.root,
      "7",
      f.root,
      "Newer",
      "Base",
      "example/app",
    );
  db.prepare("INSERT INTO assignments VALUES (?,?,?,?)").run(
    requestId,
    "11111111-1111-4111-8111-111111111111",
    "digest",
    JSON.stringify({
      requestId,
      projectId: "11111111-1111-4111-8111-111111111111",
      profile: "auto",
      provider: "codex",
      createdAt: "",
      status: "started",
      agentId: "one",
      workspaceId: "workspace",
    }),
  );
  db.close();
  const read = () => {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    const rows = {
      selection: db.prepare("SELECT id FROM selection").all(),
      projects: db
        .prepare("SELECT sourceId,workspaceId FROM projects ORDER BY id")
        .all()
        .map((row) => [row.sourceId, row.workspaceId]),
      record: JSON.parse(
        String(db.prepare("SELECT record FROM assignments").get()?.record),
      ),
    };
    db.close();
    return rows;
  };

  // Saving Settings before Paseo answers must not drop the old selection.
  f.paseo.down = Error();
  const offline = await serve(t, f, dbPath);
  assert.ok(
    (await offline.post("selection", { ids: [], listed: [f.root] })).ok,
  );
  await offline.close();
  assert.deepEqual(
    read().selection.map((r) => r.id),
    ["android"],
  );
  assert.ok(existsSync(dbPath + ".before-orca"));

  f.paseo.down = undefined;
  for (let restart = 0; restart < 2; restart++) {
    const s = await serve(t, f, dbPath);
    const snapshot: Snapshot = await s.get("snapshot");
    assert.deepEqual(
      snapshot.projects?.map((p) => [p.name, p.sourceId, p.workspaceId]),
      [[conflict ? "Newer" : "Input", f.root, f.root]],
    );
    await s.close();
    const rows = read();
    assert.deepEqual(
      rows.selection.map((r) => r.id),
      [f.root],
    );
    // A conflicting row keeps its old ids.
    assert.deepEqual(
      rows.projects,
      conflict
        ? [
            ["android", "workspace"],
            [f.root, f.root],
          ]
        : [[f.root, f.root]],
    );
    assert.equal(rows.record.workspaceId, f.root);
  }
}

test("An old database keeps its selection, project and assignment", (t) =>
  upgrade(t, false));

test("A path already bound does not break upgrading an old database", (t) =>
  upgrade(t, true));

test("Orca commands run without the caller chat's variables", async (t) => {
  const bin = mkdtempSync(join(tmpdir(), "ducky-cli-"));
  const env = process.env;
  t.after(() => {
    process.env = env;
  });
  process.env = {
    ...env,
    ORCA_CLI_COMMAND: join(bin, "orca"),
    ORCA_USER_DATA_PATH: "/data",
    ORCA_TERMINAL_HANDLE: "chat",
    ORCA_WORKSPACE_ID: "caller",
    ORCA_ENVIRONMENT: "remote",
  };
  writeFileSync(
    join(bin, "orca"),
    `#!/usr/bin/env node
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith("ORCA_")))
console.log(JSON.stringify({ok: true, result: {env, args: process.argv.slice(2)}}))
`,
    { mode: 0o755 },
  );
  assert.deepEqual(await orca(["agent", "list"]), {
    env: {
      ORCA_CLI_COMMAND: join(bin, "orca"),
      ORCA_USER_DATA_PATH: "/data",
    },
    args: ["agent", "list", "--environment", "local", "--json"],
  });
});
