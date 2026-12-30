import "../../testing/setup.ts";
import { folder } from "../../testing/folder.ts";
import { paseoProviders } from "../../server/fixture.ts";
import { fakeServices } from "../../server/services.fixture.ts";
import { unfilled } from "../../server/workflows.fixture.ts";
import { memory } from "../../server/repositories.fixture.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { globalPrompt, launchPrompt } from "../../shared/launch.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type LaunchRequest } from "../../shared/schema/launch.ts";
import { type GlobalRequest } from "../../shared/schema/runs.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { createDucky } from "../../server/server.ts";
import { createPaseo } from "../paseo/server.ts";
import { NotStarted } from "../../server/orchestrators/index.ts";
import { createOrca, orca } from "./server.ts";

process.env.PASEO_HOME = folder("paseo-home");
delete process.env.PASEO_HOST;

const notInstalled = () => Object.assign(Error(), { code: "ENOENT" });

function fixture() {
  const tmp = folder("orca");
  const root = join(tmp, "app");
  memory.init(root, "https://github.com/example/app.git");
  memory.setDefault(root, "main");
  const directory = (name: string) => {
    mkdirSync(join(tmp, name));
    return join(tmp, name);
  };

  const paseo = {
    down: undefined as Error | undefined,
    signedOut: [] as string[],
    broken: [] as string[],
    diagnosed: [] as string[],
    agents: [] as Record<string, unknown>[],
    writes: [] as string[][],
    projects: [{ projectId: "android", name: "App", kind: "git", path: root }],
    async run(args: string[]) {
      if (paseo.down) throw paseo.down;
      if (args[1] === "diagnostic") {
        paseo.diagnosed.push(args[2]);
        if (paseo.broken.includes(args[2])) {
          if (args[2] !== "opencode-local") throw Error("timed out");
          // Paseo can also answer with the reason in place of the tool.
          return {
            provider: args[2],
            diagnostic: "My opencode-local\n  Error: timed out",
          };
        }
      }
      if (args[0] === "provider") return paseoProviders(args, paseo.signedOut);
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
    renames: [] as string[][],
    outcome: "structured",
    accounts: [] as Record<string, unknown>[],
    active: null as string | null,
    selects: true,
    session: () => "launched",
    // The account each launch or message found active, in order.
    used: [] as (string | null)[],
    during: undefined as (() => void) | undefined,
    creating: undefined as Promise<void> | undefined,
    async run(args: string[]) {
      if (state.down) throw state.down;
      if (args[0] === "account") {
        if (args[1] === "select" && state.selects) {
          const wanted = args[args.indexOf("--account") + 1];
          state.active = wanted === "system" ? null : wanted;
        }
        return {
          accounts: state.accounts,
          activeAccountId: state.active,
          systemDefaultEmail: "work@example.com",
        };
      }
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
      if (args[0] === "chat") {
        state.renames.push(args);
        return { name: "", applied: true };
      }
      state.writes.push(args);
      if (args[1] === "activate") return {};
      state.used.push(state.active);
      if (args[1] === "create") await state.creating;
      await new Promise((resolve) => setTimeout(resolve, 5));
      state.used.push(state.active);
      state.during?.();
      if (args[1] === "send") return { status: "accepted" };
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
              ? { kind: "structured", handle: "h", sessionId: state.session() }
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
    ...fakeServices,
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
    checkTasks: async ({ tasks }) => (tasks.id ? { name: "Input" } : {}),
    searchTasks: async () => [],
    async readProjectSources() {
      return structuredClone(data);
    },
    async readSources() {
      return { tasks: [], prs: [], errors: {} };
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
  const accounts = (query: Record<string, string>) =>
    fetch(origin + "/api/accounts?" + new URLSearchParams(query));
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
  return { get, post, bind, request, close, accounts };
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
  await s.get("snapshot");
  f.paseo.down = Error("secret");
  // One failure says nothing, and the agents of the tool stay.
  const once: Snapshot = await s.get("snapshot");
  assert.deepEqual([ids(once), once.errors], [["one", "two"], {}]);
  const snapshot: Snapshot = await s.get("snapshot");
  assert.deepEqual(ids(snapshot), ["one", "two"]);
  // The last known agents of the other tool stay, but cannot be reused.
  assert.equal(snapshot.agents.find((a) => a.id === "one")?.reusable, false);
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
  // It answered before, so it may only be updating.
  const updating: Snapshot = await s.get("snapshot");
  assert.match(updating.errors.paseo ?? "", /paseo was not found/);
  assert.deepEqual(ids(updating), ["one", "two"]);
  const fresh = await serve(t, f);
  assert.ok((await fresh.post("projects", { sourceId: f.root })).ok);
  const absent: Snapshot = await fresh.get("snapshot");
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
  assert.doesNotMatch(JSON.stringify(f.state.writes), /Bearer [\w-]{43}/);
  assert.deepEqual(f.state.writes[0].map(unfilled), [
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
    f.orcaAgent("stopped", {
      mainAgent: { state: "done", outcome: "failure" },
      interrupted: true,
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
  assert.ok((await s.post("projects", { sourceId: f.root })).ok);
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
      // The owner stopped it, so nothing starts it again.
      stopped: ["done", false],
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
  await s.get("snapshot");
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

  // Removing a project before Paseo answers must not drop the old selection.
  f.paseo.down = Error();
  const offline = await serve(t, f, dbPath);
  assert.ok((await offline.post("projects/remove", { sourceId: f.root })).ok);
  // Its old ID is not a path, and still names it.
  const { sources }: Snapshot = await offline.get("snapshot");
  assert.deepEqual(
    sources?.map((s) => [s.id, s.outage?.blocked]),
    [["android", true]],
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
  const bin = folder("cli");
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

const personal = { id: "personal", email: "me@example.com" };

const claude = { provider: "claude" as const };

test("A launch without a default asks for an account when the tool has several", async (t) => {
  const f = fixture();
  f.state.accounts = [personal];
  const s = await serve(t, f);
  const project = await s.bind();
  for (const orchestrator of ["paseo", "orca"] as const) {
    const refused = await s.post(
      "launch",
      await s.request(project, { ...claude, orchestrator }),
    );
    assert.equal(refused.status, 409);
    assert.match((await refused.json()).error, /Choose a Claude Code account/);
  }
  assert.deepEqual([f.paseo.writes, f.state.writes], [[], []]);
});

test("Each tool lists its accounts for a provider under its own names", async (t) => {
  const f = fixture();
  f.paseo.signedOut = ["claude-personal"];
  f.state.accounts = [
    { ...personal, displayName: "Personal" },
    { id: "one", email: "two@example.com", organizationName: "One" },
    {
      id: "two",
      email: "two@example.com",
      organizationName: "Two",
      needsSignIn: true,
    },
  ];
  const s = await serve(t, f);
  const read = async (orchestrator: string, provider: string) =>
    (await (await s.accounts({ orchestrator, provider })).json()).accounts;
  assert.deepEqual(await read("paseo", "claude"), [
    { id: "claude", name: "My claude", usable: true },
    { id: "claude-personal", name: "My claude-personal", usable: false },
  ]);
  assert.deepEqual(await read("paseo", "codex"), [
    { id: "codex", name: "My codex", usable: true },
  ]);
  assert.deepEqual(await read("orca", "claude"), [
    {
      id: "system",
      name: "System default (work@example.com)",
      usable: true,
    },
    { id: "personal", name: "Personal (me@example.com)", usable: true },
    { id: "one", name: "two@example.com · One", usable: true },
    { id: "two", name: "two@example.com · Two", usable: false },
  ]);
});

test("A project's default account survives a restart and is never replaced", async (t) => {
  const f = fixture();
  const dbPath = join(f.tmp, "accounts.sqlite");
  const first = await serve(t, f, dbPath);
  const project = await first.bind();
  const value = {
    sourceId: f.root,
    orchestrator: "paseo",
    provider: "claude",
    account: "claude-personal",
  };
  assert.equal(
    (await first.post("accounts", { ...value, account: "missing" })).status,
    409,
  );
  assert.equal(
    (await first.post("accounts", { ...value, sourceId: "/other" })).status,
    403,
  );
  assert.ok((await first.post("accounts", value)).ok);
  await first.close();
  const s = await serve(t, f, dbPath);
  const place = {
    orchestrator: "paseo",
    provider: "claude",
    project: f.root,
  };
  const read = async () => (await s.accounts(place)).json();
  assert.equal((await read()).preferred, "claude-personal");
  const launch = async () =>
    s.post(
      "launch",
      await s.request(project, { ...claude, orchestrator: "paseo" }),
    );
  f.paseo.signedOut = ["claude-personal"];
  assert.equal((await launch()).status, 409);
  assert.equal((await read()).preferred, "claude-personal");
  assert.deepEqual(f.paseo.writes, []);
  f.paseo.signedOut = [];
  await launch();
  const run = f.paseo.writes.find((args) => args[0] === "workspace");
  assert.ok(run);
  assert.ok((await s.post("accounts", { ...value, account: null })).ok);
  assert.equal((await read()).preferred, undefined);
});

test("Simultaneous Orca launches each run on their own account", async (t) => {
  const f = fixture();
  f.state.accounts = [personal];
  let sessions = 0;
  f.state.session = () => "launched-" + ++sessions;
  const s = await serve(t, f);
  const project = await s.bind();
  const wanted = ["personal", "system", "personal", "system"];
  const launches = await Promise.all(
    wanted.map((account) => s.request(project, { ...claude, account })),
  );
  const replies = await Promise.all(
    launches.map(async (l) => (await s.post("launch", l)).json()),
  );
  for (const reply of replies) {
    assert.equal(reply.assignment.status, "started");
    assert.equal(reply.accountChanged, undefined);
  }
  // Launches reach Orca in any order, so match each one by its branch.
  f.state.writes.forEach((args, i) => {
    const branch = args[args.indexOf("--branch") + 1];
    const n = launches.findIndex((l) => branch === "ducky/" + l.requestId);
    const active = wanted[n] === "system" ? null : wanted[n];
    assert.deepEqual(f.state.used.slice(i * 2, i * 2 + 2), [active, active]);
    assert.ok(!args.join(" ").includes(personal.email));
  });
  assert.equal(f.state.writes.length, 4);
});

test("Nothing starts when Orca does not confirm the account, and the launch can be retried", async (t) => {
  const f = fixture();
  f.state.accounts = [personal];
  f.state.selects = false;
  const s = await serve(t, f);
  const project = await s.bind();
  const launch = await s.request(project, { ...claude, account: "personal" });
  const refused = await s.post("launch", launch);
  assert.equal(refused.status, 409);
  assert.match((await refused.json()).error, /did not confirm/);
  assert.deepEqual(f.state.writes, []);
  const detail: Snapshot = await s.get("projects/" + project);
  assert.deepEqual(detail.assignments, []);
  f.state.selects = true;
  const retried = await (await s.post("launch", launch)).json();
  assert.equal(retried.assignment.status, "started");
  assert.equal(f.state.writes.length, 1);
});

test("An unanswered Orca launch keeps its account active until it had time to start", async (t) => {
  const f = fixture();
  f.state.accounts = [personal];
  f.state.outcome = "lost";
  const s = await serve(t, f);
  const project = await s.bind();
  const launch = async (account: string) =>
    s.post("launch", await s.request(project, { ...claude, account }));
  const lost = await (await launch("personal")).json();
  assert.equal(lost.assignment.status, "uncertain");
  f.state.outcome = "structured";
  const refused = await launch("system");
  assert.equal(refused.status, 409);
  assert.match((await refused.json()).error, /may still be starting/);
  assert.equal(f.state.active, "personal");
  const same = await (await launch("personal")).json();
  assert.equal(same.assignment.status, "started");
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 6 * 60_000 });
  const later = await (await launch("system")).json();
  assert.equal(later.assignment.status, "started");
  assert.equal(f.state.active, null);
});

test("An unreadable account list starts nothing and gives the reason", async (t) => {
  const f = fixture();
  const s = await serve(t, f);
  const project = await s.bind();
  const launch = await s.request(project, { account: "system" });
  f.state.accounts = [{ secret: "me@example.com" }];
  const refused = await s.post("launch", launch);
  assert.equal(refused.status, 502);
  const { error } = await refused.json();
  assert.match(error, /could not read the Codex accounts in Orca/);
  assert.ok(!error.includes("@"));
  assert.deepEqual(f.state.writes, []);
});

test("An agent shows its Orca account only while Ducky could confirm it", async (t) => {
  for (const changes of [false, true]) {
    const f = fixture();
    f.state.accounts = [personal];
    if (changes)
      f.state.during = () => {
        f.state.active = null;
      };
    const s = await serve(t, f);
    const project = await s.bind();
    const reply = await (
      await s.post(
        "launch",
        await s.request(project, { ...claude, account: "personal" }),
      )
    ).json();
    assert.equal(reply.assignment.status, "started");
    assert.equal(reply.accountChanged, changes || undefined);
    f.state.rows
      .at(-1)!
      .agents.push(f.orcaAgent("launched", { agentType: "claude" }));
    f.main.agents.push(f.orcaAgent("by-hand", { agentType: "claude" }));
    for (const route of ["snapshot", "projects/" + project]) {
      const { agents }: Snapshot = await s.get(route);
      const account = (id: string) => agents.find((a) => a.id === id)?.account;
      assert.equal(account("launched"), changes ? undefined : "personal");
      assert.equal(account("by-hand"), undefined);
      assert.ok(!JSON.stringify(agents).includes("@"));
    }
  }
});

test("An agent on a second Paseo account can be reused and keeps its account", async (t) => {
  const f = fixture();
  f.paseo.agents.push(
    f.paseoAgent("one", { provider: "claude-personal/opus" }),
    f.paseoAgent("local", { provider: "opencode-local/x", status: "closed" }),
  );
  const s = await serve(t, f);
  const project = await s.bind();
  const { agents }: Snapshot = await s.get("projects/" + project);
  assert.deepEqual(
    agents.map((a) => [a.provider, a.account]),
    [
      ["claude/opus", "claude-personal"],
      ["opencode-local/x", undefined],
    ],
  );
  const reuse = {
    ...claude,
    orchestrator: "paseo" as const,
    existingAgentId: "one",
  };
  const moved = await s.request(project, { ...reuse, account: "claude" });
  assert.equal((await s.post("launch", moved)).status, 400);
  const sent = await s.post("launch", await s.request(project, reuse));
  assert.equal((await sent.json()).assignment.status, "started");
  assert.equal(f.paseo.writes[0][0], "send");
});

test("A reused Orca agent gets its message on its own account", async (t) => {
  const f = fixture();
  f.state.accounts = [personal];
  const dbPath = join(f.tmp, "reuse.sqlite");
  const s = await serve(t, f, dbPath);
  const project = await s.bind();
  const db = new DatabaseSync(dbPath);
  db.prepare("INSERT INTO agentAccounts VALUES ('two','personal')").run();
  db.close();
  f.main.agents.push(f.orcaAgent("two", { agentType: "claude" }));
  const reuse = { ...claude, existingAgentId: "two" };
  const sent = await s.post("launch", await s.request(project, reuse));
  assert.equal((await sent.json()).assignment.status, "started");
  assert.deepEqual(f.state.used, ["personal", "personal"]);
});

test("A Paseo provider that cannot be checked does not block the other accounts", async (t) => {
  const f = fixture();
  const s = await serve(t, f);
  const project = await s.bind();
  const read = () => s.accounts({ orchestrator: "paseo", provider: "codex" });
  const launch = async (account?: string) =>
    s.post(
      "launch",
      await s.request(project, { orchestrator: "paseo", account }),
    );
  f.paseo.broken = ["opencode-local"];
  // It may be a second Codex account, so the first one is not taken silently.
  assert.deepEqual((await (await read()).json()).accounts, [
    { id: "codex", name: "My codex", usable: true },
    {
      id: "opencode-local",
      name: "My opencode-local",
      usable: false,
      unread: true,
    },
  ]);
  assert.equal((await launch()).status, 409);
  assert.equal((await launch("opencode-local")).status, 409);
  assert.deepEqual(f.paseo.writes, []);
  await launch("codex");
  assert.equal(f.paseo.writes[0][0], "workspace");
  // Once Ducky knows that it is another tool, its failures do not matter.
  f.paseo.broken = [];
  await read();
  f.paseo.broken = ["opencode-local"];
  assert.equal((await (await read()).json()).accounts.length, 1);
  f.paseo.broken = ["codex", "claude", "claude-personal", "opencode-local"];
  assert.equal((await read()).status, 502);
});

test("An agent whose provider cannot be checked does not slow every refresh", async (t) => {
  const f = fixture();
  f.paseo.broken = ["removed"];
  f.paseo.agents.push(f.paseoAgent("old", { provider: "removed/x" }));
  const s = await serve(t, f);
  await s.bind();
  for (let i = 0; i < 3; i++) {
    const { agents }: Snapshot = await s.get("snapshot");
    assert.equal(agents[0].account, undefined);
  }
  assert.deepEqual(f.paseo.diagnosed, ["removed"]);
});

function reusable(f: Fixture, dbPath: string) {
  const db = new DatabaseSync(dbPath);
  db.prepare("INSERT INTO agentAccounts VALUES ('two','personal')").run();
  db.close();
  const agent = f.orcaAgent("two", { agentType: "claude" });
  f.main.agents.push(agent);
  return agent;
}

test("A message that waited for another launch is not sent once its agent or checkout is busy", async (t) => {
  const changes: Record<
    string,
    (agent: ReturnType<typeof reusable>, f: Fixture) => void
  > = {
    nothing: () => {},
    working: (agent) => (agent.state = "working"),
    "worked since": (agent) => agent.updatedAt++,
    "changed files": (_, f) => writeFileSync(join(f.root, "new.txt"), ""),
  };
  for (const [name, change] of Object.entries(changes)) {
    const f = fixture();
    f.state.accounts = [personal];
    const dbPath = join(f.tmp, "wait.sqlite");
    const s = await serve(t, f, dbPath);
    const project = await s.bind();
    const agent = reusable(f, dbPath);
    const launch = await s.request(project, { ...claude, account: "system" });
    const message = await s.request(project, {
      ...claude,
      existingAgentId: "two",
    });
    let created = () => {};
    f.state.creating = new Promise((resolve) => (created = resolve));
    const reserved = async (count: number) => {
      for (;;) {
        const { assignments }: Snapshot = await s.get("projects/" + project);
        if (assignments?.length === count) return;
      }
    };
    const first = s.post("launch", launch);
    await reserved(1);
    const second = s.post("launch", message);
    await reserved(2);
    change(agent, f);
    created();
    await first;
    const reply = await second;
    const sent = f.state.writes.filter((args) => args[1] === "send").length;
    const kept = name === "nothing";
    assert.deepEqual([reply.status, sent], kept ? [200, 1] : [409, 0], name);
    // Nothing was sent, so nothing can still be starting.
    if (!kept) {
      await reserved(1);
      const next = await s.post(
        "launch",
        await s.request(project, { ...claude, account: "system" }),
      );
      assert.equal(next.status, 200, name);
    }
  }
});

test("A reused Orca agent whose account is gone or changes is never reported on it", async (t) => {
  for (const gone of [true, false]) {
    const f = fixture();
    f.state.accounts = gone ? [] : [personal];
    f.state.during = () => (f.state.active = null);
    const dbPath = join(f.tmp, "gone.sqlite");
    const s = await serve(t, f, dbPath);
    const project = await s.bind();
    reusable(f, dbPath);
    const reply = await s.post(
      "launch",
      await s.request(project, { ...claude, existingAgentId: "two" }),
    );
    assert.equal(reply.status, gone ? 409 : 200);
    assert.equal(f.state.writes.length, gone ? 0 : 1);
    if (gone) continue;
    assert.equal((await reply.json()).accountChanged, true);
    const { agents }: Snapshot = await s.get("snapshot");
    assert.equal(agents.find((a) => a.id === "two")?.account, undefined);
  }
});

test("A run from outside a project uses the account of the one of its task and can be retried after a refusal", async (t) => {
  const f = fixture();
  f.state.accounts = [personal];
  const s = await serve(t, f);
  await s.bind();
  const place = { orchestrator: "orca", provider: "claude" };
  const value = { ...place, sourceId: f.root, account: "personal" };
  assert.ok((await s.post("accounts", value)).ok);
  const choices = await (await s.accounts({ ...place, run: "42" })).json();
  assert.deepEqual([choices.sourceId, choices.preferred], [f.root, "personal"]);
  const start = (requestId: string) => {
    const run: GlobalRequest = {
      ...claude,
      requestId,
      orchestrator: "orca",
      account: "personal",
      taskId: "42",
      profile: "auto",
      instructions: "",
    };
    return s.post("action", {
      ...run,
      type: "start",
      prompt: globalPrompt(run),
    });
  };
  const account = async () => {
    f.state.rows
      .at(-1)!
      .agents.push(f.orcaAgent("launched", { agentType: "claude" }));
    const { agents }: Snapshot = await s.get("snapshot");
    return agents.find((a) => a.id === "launched")?.account;
  };
  const id = crypto.randomUUID();
  f.state.selects = false;
  assert.equal((await start(id)).status, 409);
  assert.deepEqual(f.state.writes, []);
  f.state.selects = true;
  assert.deepEqual(await (await start(id)).json(), { id: "launched" });
  assert.equal(await account(), "personal");
  f.state.during = () => (f.state.active = null);
  assert.deepEqual(await (await start(crypto.randomUUID())).json(), {
    id: "launched",
    accountChanged: true,
  });
  assert.equal(await account(), undefined);
});

test("A launch that waited in Orca starts nothing when it is no longer wanted", async () => {
  const f = fixture();
  f.state.accounts = [personal];
  const orca = createOrca(f.state.run);
  const [source] = (await orca.inventory())!.projects;
  let created = () => {};
  f.state.creating = new Promise((resolve) => (created = resolve));
  const start = (requestId: string, ready?: () => Promise<void>) =>
    orca.launch(
      source,
      "origin/main",
      "ducky/" + requestId,
      { ...claude, requestId, account: "system", name: "", prompt: "Do it." },
      ready,
    );
  let wanted = true;
  const first = start("one");
  const second = start("two", async () => {
    if (!wanted) throw new NotStarted("Paused.");
  });
  const refused = assert.rejects(second, NotStarted);
  wanted = false;
  created();
  await first;
  await refused;
  assert.equal(f.state.writes.length, 1);
});

test("Orca confirms the new name of a conversation, or the change fails", async () => {
  const asked: string[][] = [];
  let answer: unknown;
  const { rename } = createOrca(async (args) => {
    asked.push(args);
    return answer;
  });
  const name = '--The "big" 🦆';
  answer = { name, applied: true };
  await rename("one", name);
  assert.deepEqual(asked, [
    ["chat", "rename", "--session=one", "--name=" + name],
  ]);
  for (answer of [{}, { name, applied: false }])
    await assert.rejects(rename("one", name));
});

test("Orca lists the local worktrees of one repository and removes one by its path", async () => {
  const f = fixture();
  const other = { repoId: "repo-2" };
  f.state.rows.push(
    f.row("/ducky-test/one"),
    f.row("/ducky-test/archived", { isArchived: true }),
    f.row("/ducky-test/far", { hostId: "server" }),
    f.row("/ducky-test/folder", { workspaceKind: "folder" }),
    f.row("/ducky-test/app", { ...other, isMainWorktree: true }),
    f.row("/ducky-test/two", other),
  );
  const tool = createOrca(async (args) => {
    if (args[1] !== "rm") return f.state.run(args);
    f.state.writes.push(args);
    return {};
  });
  assert.deepEqual(await tool.worktrees(f.root), ["/ducky-test/one"]);
  assert.deepEqual(await tool.worktrees("/ducky-test/unknown"), []);
  await tool.removeWorktree("/ducky-test/one");
  assert.deepEqual(f.state.writes, [
    ["worktree", "rm", "--worktree", "path:/ducky-test/one"],
  ]);
  // A cut list could hide the tool that owns a worktree.
  f.state.truncated = true;
  await assert.rejects(tool.worktrees(f.root));
  f.state.down = notInstalled();
  assert.deepEqual(await tool.worktrees(f.root), []);
});

test("Orca opens a file in its worktree and brings the owner there", async () => {
  const asked: string[][] = [];
  const tool = createOrca(async (args) => {
    asked.push(args);
    return {};
  });
  await tool.openFile!("/ducky-test/one", "specs/plan.md");
  assert.deepEqual(asked, [
    [
      ...["file", "open", "specs/plan.md"],
      ...["--worktree", "path:/ducky-test/one", "--focus"],
    ],
  ]);
  assert.equal(createPaseo(async () => ({})).openFile, undefined);
});

test("Orca names the account of each number, and its own sign-in is the system one", async () => {
  const at = 1_800_000_000_000;
  const iso = (time: number) => new Date(time).toISOString();
  const used = (usedPercent: number, resetsAt: number | null = at) => ({
    ...{ usedPercent, resetsAt, windowMinutes: 300, resetDescription: "" },
  });
  const reading = (accountId: string | null, more: object) => ({
    ...{ session: null, weekly: null, updatedAt: at, status: "ok" },
    ...{ usageMetadata: { readingAccount: { accountId } }, ...more },
  });
  let answer: unknown;
  const asked: string[][] = [];
  const { quotas } = createOrca(async (args) => {
    asked.push(args);
    if (answer instanceof Error) throw answer;
    return answer;
  });
  answer = {
    claude: { accounts: [{ id: "one", email: "me@example.com" }] },
    rateLimits: {
      claude: reading("one", {
        ...{ session: used(22), weekly: used(8, at + 1) },
        fableWeekly: used(100),
      }),
      codex: reading(null, { monthly: used(99, null) }),
      gemini: { session: "another shape" },
      inactiveClaudeAccounts: [
        {
          accountId: "claude-system-default",
          rateLimits: reading(null, { monthly: used(100, null) }),
        },
      ],
    },
  };
  assert.deepEqual(await quotas!(), [
    {
      ...{ provider: "claude", account: "one", at: iso(at) },
      windows: [
        { kind: "session", used: 22, resetsAt: iso(at) },
        { kind: "week", used: 8, resetsAt: iso(at + 1) },
      ],
    },
    {
      ...{ provider: "claude", account: "system", at: iso(at) },
      windows: [{ kind: "month", used: 100, resetsAt: undefined }],
    },
    {
      ...{ provider: "codex", account: "system", at: iso(at) },
      windows: [{ kind: "month", used: 99, resetsAt: undefined }],
    },
  ]);
  assert.deepEqual(asked, [["account", "list"]]);
  // Nobody says whose number it is, or there is none.
  answer = {
    rateLimits: {
      claude: { ...reading("one", { session: used(9) }), usageMetadata: {} },
      codex: reading(null, {}),
    },
  };
  assert.deepEqual(await quotas!(), []);
  for (answer of [
    {},
    { rateLimits: { claude: reading("one", { session: { percent: 3 } }) } },
    { rateLimits: { claude: { session: used(9) } } },
    Error("private"),
  ])
    await assert.rejects(quotas!());
  answer = Object.assign(Error(), { code: "ENOENT" });
  assert.deepEqual(await quotas!(), []);
});
