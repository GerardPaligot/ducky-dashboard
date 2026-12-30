import "../testing/setup.ts";
import { folder } from "../testing/folder.ts";
import { checkout as path, paseoProviders } from "./fixture.ts";
import { enable } from "./prepared.fixture.ts";
import { fakeServices } from "./services.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  globalPrompt,
  launchPrompt,
  eligibleAgents,
} from "../shared/launch.ts";
import { agentPR } from "../shared/links.ts";
import { type LaunchRequest } from "../shared/schema/launch.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type GlobalRequest } from "../shared/schema/runs.ts";
import { type TaskSource } from "../shared/schema/tasks.ts";
import { DatabaseSync } from "node:sqlite";
import { openProjects } from "./storage/projects.ts";
import { type Orchestrator } from "./orchestrators/index.ts";
import { createOrca } from "../services/orca/server.ts";
import { createPaseo } from "../services/paseo/server.ts";
import { createDucky } from "./server.ts";
import { agentEntry, linked } from "../browser/lib/work.ts";

process.env.PASEO_HOME = folder("paseo-home");
const project = { projectId: "android", name: "Android", kind: "git", path };
const ws = {
  workspaceId: "workspace",
  name: "Keyboard",
  project: "Android",
  cwd: path,
};
const isolated = {
  ...ws,
  workspaceId: "isolated",
  cwd: "/ducky-test/isolated",
  isolation: "worktree",
  background: false,
};
const catalog = {
  async readOpenPR() {
    return undefined;
  },
  async readTaskDetail(id: string) {
    return { id, title: "Task", url: "", description: "Private description" };
  },
  async readTaskPRs() {
    return { prs: [], partial: false };
  },
  checkTasks: async ({ tasks }: { tasks: TaskSource }) =>
    tasks.id ? { name: "Input" } : {},
  async searchTasks() {
    return [{ id: "12", name: "Input", kind: "project" }];
  },
  async readProjectSources() {
    return {
      tasks: [{ id: "456", title: "Unassigned", url: "" }],
      prs: [],
      errors: {},
    };
  },
};

test("Only a same-origin dashboard can launch or stop exact Paseo agents", async (t) => {
  const id = "11b59fa8-1613-4267-a76a-b0ef99abf455";
  const calls: string[][] = [];

  let offline = false;
  let modelFailure = false;
  let unconfirmed = false;
  let workspace = isolated;
  const model = {
    id: "gpt-test",
    model: "GPT test",
    thinkingOptionIds: ["low", "high"],
    defaultThinkingOptionId: "low",
  };
  const server = createDucky({
    ...fakeServices,
    ...catalog,
    orchestrators: [
      createPaseo(async (args) => {
        if (offline) throw Error("secret");
        if (args[0] === "provider") {
          if (args[1] !== "models") return paseoProviders(args);
          if (modelFailure) throw Error("secret");
          assert.deepEqual(args, ["provider", "models", "codex", "--json"]);
          return [{ ...model, description: "secret" }];
        }
        if (args[0] === "project") return [project];
        if (args[0] === "workspace") {
          if (args[1] === "ls") return [ws];
          calls.push(args);
          return workspace;
        }
        if (args[0] === "daemon") return { serverId: "local/host" };
        if (args[0] !== "ls") {
          calls.push(args);
          if (unconfirmed) throw Error("secret");
          return { agentId: id };
        }
        return [
          {
            id,
            workspaceId: "workspace",
            name: "Check PR #42",
            status: "running",
            provider: "codex",
            cwd: path,
            updatedAt: new Date().toISOString(),
            labels: { asana: "123", private: "secret" },
          },
        ];
      }),
    ],
    async readSources() {
      return { tasks: [], prs: [], errors: {} };
    },
  }).local;
  server.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const origin = "http://127.0.0.1:" + address.port;
  const get = () => fetch(origin + "/api/snapshot").then((r) => r.json());
  const { csrf, agents: hidden } = await get();
  assert.ok(csrf);
  assert.deepEqual(hidden, []);
  const post = (body: unknown, from = origin, token = csrf) =>
    fetch(origin + "/api/action", {
      method: "POST",
      headers: {
        origin: from,
        "content-type": "application/json",
        "X-Ducky-Token": token,
      },
      body: JSON.stringify(body),
    });
  const request: GlobalRequest = {
    requestId: crypto.randomUUID(),
    taskId: "123",
    orchestrator: "paseo",
    provider: "codex",
    profile: "auto",
    model: model.id,
    reasoning: "high",
    instructions: "Fix issue",
  };
  const start = {
    ...{ ...request, type: "start", prompt: globalPrompt(request) },
    sourceId: path,
  };
  const early = await post(start);
  assert.equal(early.status, 403);
  assert.equal((await early.json()).error, "Add this project to Ducky first.");
  assert.deepEqual(
    await (
      await fetch(origin + "/api/models?orchestrator=paseo&provider=codex")
    ).json(),
    [model],
  );
  assert.equal(
    (await fetch(origin + "/api/models?orchestrator=paseo&provider=-other"))
      .status,
    400,
  );
  assert.equal((await post({ type: "stop", id })).status, 404);
  assert.ok(
    (
      await fetch(origin + "/api/projects", {
        method: "POST",
        headers: {
          origin,
          "content-type": "application/json",
          "x-ducky-token": csrf,
        },
        body: JSON.stringify({ sourceId: path }),
      })
    ).ok,
  );
  const { agents } = await get();
  assert.equal(agents[0].url, "paseo://h/local%2Fhost/agent/" + id);
  assert.equal(agents[0].taskId, "123");
  assert.equal(agents[0].workspace.name, "Keyboard");
  assert.equal(agents[0].prNumber, 42);
  assert.ok(!JSON.stringify(agents).includes("secret"));
  const stop = { type: "stop", id };
  assert.equal((await post(stop, "https://example.org")).status, 403);
  assert.equal((await post(stop, origin, "bad")).status, 403);
  assert.equal((await post({ ...stop, id: "--all" })).status, 400);
  assert.equal((await post({ ...stop, id: id.slice(0, 8) })).status, 404);
  assert.equal((await post({ type: "send", id, prompt: "Check" })).status, 400);
  assert.equal(
    (await fetch(origin + "/assets/%2e%2e%2fpackage.json")).status,
    404,
  );
  assert.equal(calls.length, 0);
  modelFailure = true;
  const unavailable = await post(start);
  assert.equal(unavailable.status, 502);
  assert.ok(!(await unavailable.text()).includes("secret"));
  modelFailure = false;
  for (const change of [
    { model: "--host" },
    { model: "missing" },
    { model: undefined },
    { reasoning: "off" },
    { prompt: "forged" },
    { profile: "reviewer" },
  ])
    assert.ok(!(await post({ ...start, ...change })).ok);
  const nowhere = await post({ ...start, sourceId: undefined });
  assert.equal(nowhere.status, 400);
  assert.equal((await nowhere.json()).error, "Choose a project.");
  assert.equal(calls.length, 0);
  assert.deepEqual(await (await post(start)).json(), { id });
  assert.deepEqual(await (await post(start)).json(), { id });
  assert.equal((await post({ ...start, reasoning: "low" })).status, 409);
  assert.equal(calls.length, 2);
  const [create, run] = calls;
  assert.equal(run[0], "run");
  assert.equal(run[run.indexOf("--model") + 1], model.id);
  assert.equal(run[run.indexOf("--thinking") + 1], "high");
  assert.equal(run.at(-1), start.prompt);
  assert.equal(create[create.indexOf("--path") + 1], path);
  assert.equal(create[create.indexOf("--project") + 1], project.projectId);
  assert.equal(create[create.indexOf("--base") + 1], "origin/develop");
  assert.equal(create[create.indexOf("--isolation") + 1], "worktree");
  assert.equal(run[run.indexOf("--workspace") + 1], isolated.workspaceId);
  assert.ok(run.includes("asana=123"));
  assert.match(run.at(-1)!, /^\$dstack:auto .*Fix issue/s);
  assert.ok((await post(stop)).ok);
  assert.deepEqual(calls[2], ["stop", "--json", id]);
  unconfirmed = true;
  const retry = { ...start, requestId: crypto.randomUUID() };
  assert.equal((await post(retry)).status, 502);
  assert.equal((await post(retry)).status, 409);
  workspace = { ...isolated, project: "Other" };
  const misplaced = { ...start, requestId: crypto.randomUUID() };
  assert.equal((await post(misplaced)).status, 502);
  assert.equal((await post(misplaced)).status, 409);
  assert.deepEqual(
    calls.slice(5).map((args) => args[0]),
    ["workspace"],
  );
  offline = true;
  assert.deepEqual((await get()).errors, {});
  const result = await get();
  assert.ok(result.errors.paseo);
  assert.ok(!JSON.stringify(result).includes("secret"));
  assert.equal((await post(stop)).status, 502);
  assert.equal(calls.length, 6);
});

test("Only workspaces of projects in Ducky can be linked or accessed, including after a server restart", async (t) => {
  const dbPath = join(folder("projects"), "settings.db");
  const created: string[][] = [];
  const other = {
    ...ws,
    workspaceId: "other",
    project: "Excluded",
    cwd: "/ducky-test/other",
  };
  const newPath = "/ducky-test/new";
  const workspaces = [ws, other];
  const services = {
    ...fakeServices,
    ...catalog,
    dbPath,
    orchestrators: [
      createPaseo(async (args: string[]) => {
        if (args[0] === "project")
          return [
            project,
            {
              ...project,
              name: "Excluded",
              projectId: "excluded",
              path: "/ducky-test/excluded",
            },
          ];
        if (args[0] === "workspace") {
          if (args[1] === "ls") return workspaces;
          assert.equal(args[1], "create");
          created.push(args);
          const row = {
            ...isolated,
            workspaceId: "newId",
            name: "A workspace",
            cwd: newPath,
          };
          workspaces.push(row);
          return row;
        }
        if (args[0] === "daemon") throw Error();
        assert.equal(args[0], "ls");
        return workspaces.map((w) => ({
          id: "agent-" + w.workspaceId,
          workspaceId: w.workspaceId,
          name: "Paseo",
          provider: "codex",
          cwd: path,
          updatedAt: "",
          status: "running",
        }));
      }),
    ],
    async readSources() {
      return { tasks: [], prs: [], errors: {} };
    },
  };
  async function start() {
    const server = createDucky(services).local.listen(0, "127.0.0.1");
    t.after(() => server.close());
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const origin = "http://127.0.0.1:" + address.port;
    const get = (url = "/api/snapshot") => fetch(origin + url);
    const { csrf } = await (await get()).json();
    const post = (url: string, body: unknown, token = csrf) =>
      fetch(origin + "/api/" + url, {
        method: "POST",
        headers: {
          origin,
          "content-type": "application/json",
          "x-ducky-token": token,
        },
        body: JSON.stringify(body),
      });
    return { get, post, server };
  }
  const { get, post, server } = await start();
  const binding = {
    sourceId: path,
    workspaceId: path,
    tasks: { tracker: "asana", kind: "task", id: "12" },
  };
  assert.equal((await post("projects", { sourceId: path }, "bad")).status, 403);
  assert.equal((await post("projects", { sourceId: "unknown" })).status, 400);
  assert.ok((await post("projects", { sourceId: path })).ok);
  const snapshot = await (await get()).json();
  assert.equal(snapshot.agents.length, 1);
  assert.equal(snapshot.agents[0].url, undefined);
  assert.equal(snapshot.agents[0].workspace.id, path);
  assert.equal(
    (await post("action", { type: "stop", id: "agent-other" })).status,
    404,
  );
  assert.equal(
    (await post("projects", { ...binding, workspaceId: other.cwd })).status,
    400,
  );
  const imported = await (await post("projects", binding)).json();
  assert.equal(imported.project.name, "Input");
  assert.equal(
    (await (await post("projects", binding)).json()).project.id,
    imported.project.id,
  );
  const link = "/api/projects/" + imported.project.id;
  const detail = await (await get(link)).json();
  assert.equal(detail.tasks[0].title, "Unassigned");
  assert.equal(detail.agents.length, 1);
  const create = {
    sourceId: path,
    tasks: { tracker: "asana", kind: "project", id: "42" },
    orchestrator: "paseo",
    workspaceName: "A workspace",
  };
  const replies = await Promise.all([
    post("projects", create),
    post("projects", create),
  ]);
  assert.ok(replies.some((r) => r.ok));
  assert.ok((await post("projects", create)).ok);
  assert.equal(
    (
      await post("projects", {
        ...create,
        orchestrator: "paseo",
        workspaceName: "Other",
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await post("projects", {
        ...create,
        tasks: { tracker: "asana", kind: "project", id: "99" },
        orchestrator: "paseo",
        workspaceName: "--flag",
      })
    ).status,
    400,
  );
  assert.equal(created.length, 1);
  assert.ok(created[0].includes("--no-background"));
  assert.ok(created[0].includes("--project"));
  assert.ok(created[0].includes("android"));
  assert.equal((await (await get(link)).json()).agents.length, 1);
  server.close();
  await once(server, "close");
  const again = await start();
  const restored = await (await again.get()).json();
  assert.equal(restored.projects.length, 2);
  assert.equal(
    (await (await again.get(link)).json()).projects[0].tasks.kind,
    "task",
  );
  assert.equal(
    restored.projects.find(
      (p: { workspaceId: string }) => p.workspaceId === newPath,
    ).tasks.kind,
    "project",
  );
  assert.equal(restored.agents.length, 2);
  assert.ok((await again.post("projects/remove", { sourceId: path })).ok);
  const empty = await (await again.get()).json();
  assert.deepEqual(empty.agents, []);
  assert.deepEqual(empty.projects, []);
  assert.equal((await again.get(link)).status, 404);
  assert.ok((await again.post("projects", { sourceId: path })).ok);
  assert.equal((await again.get(link)).status, 200);
});

test("existing Ducky SQLite project bindings survive the source kind migration", () => {
  const path = join(folder("legacy"), "settings.db");
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE selection (id TEXT PRIMARY KEY) STRICT;
    INSERT INTO selection VALUES ('android');
    CREATE TABLE projects (
      id TEXT PRIMARY KEY, paseoProjectId TEXT NOT NULL, asanaProjectId TEXT NOT NULL,
      workspaceId TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      workspaceName TEXT NOT NULL, repository TEXT NOT NULL,
      UNIQUE (paseoProjectId, asanaProjectId)
    ) STRICT;
    INSERT INTO projects VALUES ('old','android','42','ws','Old project','Input','example/app');
  `);
  db.close();
  const projects = openProjects(path);
  try {
    assert.deepEqual(projects.list(), [
      {
        id: "old",
        sourceId: "android",
        tasks: { tracker: "asana", kind: "project", id: "42" },
        workspaceId: "ws",
        name: "Old project",
        workspaceName: "Input",
        repository: "example/app",
        services: {
          agents: {},
          tasks: { source: { tracker: "asana", kind: "project", id: "42" } },
          code: { repository: "example/app" },
        },
      },
    ]);
  } finally {
    projects.close();
  }
});

test("Task launches survive restart, retries, missing confirmations and project changes", async (t) => {
  const dbPath = join(folder("launch"), "projects.sqlite");
  const host = process.env.PASEO_HOST;
  delete process.env.PASEO_HOST;
  t.after(() => {
    if (host !== undefined) process.env.PASEO_HOST = host;
  });
  const home = folder("agent");
  const dir = join(home, "agents", "tmp-isolated");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "agent1.json"),
    JSON.stringify({
      id: "agent1",
      requiresAttention: true,
      attentionReason: "finished",
      config: "Private",
    }),
  );
  let removed = false;
  const runs: string[][] = [];
  const creates: string[][] = [];
  const rows: unknown[] = [];
  const revision = "b".repeat(40);
  const services = {
    ...fakeServices,
    ...catalog,
    dbPath,
    async readProjectSources(
      _source: TaskSource,
      _repository: string,
      assignmentIds: string[] = [],
    ) {
      if (!removed) return catalog.readProjectSources();
      return {
        tasks: [...new Set(assignmentIds)].map((id) => ({
          id,
          title: "Moved",
          url: "",
          linkedOnly: true,
        })),
        prs: [],
        errors: {},
      };
    },
    async readTaskPRs() {
      return {
        partial: false,
        prs: [
          {
            number: 7,
            title: "PR",
            url: "",
            ci: "passed" as const,
            review: "approved" as const,
            branch: "feature",
            headRefOid: revision,
          },
        ],
      };
    },
    async readSources(ids: string[] = []) {
      return {
        tasks: ids.map((id) => ({
          id,
          title: "Linked",
          url: "",
          linkedOnly: true,
        })),
        prs: [],
        errors: {},
      };
    },
    orchestrators: [
      createPaseo(async (args: string[]) => {
        if (args[0] === "provider") {
          if (args[1] !== "models") return paseoProviders(args);
          assert.deepEqual(args, [
            "provider",
            "models",
            "claude-personal",
            "--json",
          ]);
          return [
            {
              id: "opus[1m]",
              model: "Opus",
              thinkingOptionIds: ["off", "high"],
            },
          ];
        }
        if (args[0] === "project") return [project];
        if (args[0] === "workspace") {
          if (args[1] === "ls") return [ws, isolated];
          creates.push(args);
          return isolated;
        }
        if (args[0] === "daemon") return { serverId: "server", home };
        if (args[0] === "ls") return rows;
        assert.equal(args[0], "run");
        runs.push(args);
        if (runs.length > 1) throw Error("secret");
        return {
          agentId: "agent1",
          status: "created",
          provider: "claude",
          cwd: path,
        };
      }),
    ],
  };
  async function start() {
    const server = createDucky(services).local.listen(0, "127.0.0.1");
    t.after(() => server.close());
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const origin = "http://127.0.0.1:" + address.port;
    const get = (route: string) => fetch(origin + "/api/" + route);
    const { csrf } = await (await get("snapshot")).json();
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
    return { server, get, post };
  }
  const { get, post, server } = await start();
  assert.ok((await post("projects", { sourceId: path })).ok);
  const {
    project: { id: projectId },
  } = await (
    await post("projects", {
      sourceId: path,
      workspaceId: path,
      tasks: { tracker: "asana", kind: "project", id: "12" },
    })
  ).json();
  const link = "projects/" + projectId;
  const data = await (await get(link)).json();
  assert.equal((await get(link + "/tasks/999")).status, 404);
  assert.equal(
    (await (await get(link + "/tasks/456")).json()).task.description,
    undefined,
  );
  const request: LaunchRequest = {
    requestId: crypto.randomUUID(),
    projectId,
    taskId: "456",
    orchestrator: "paseo",
    provider: "claude",
    account: "claude-personal",
    profile: "reviewer",
    model: "opus[1m]",
    reasoning: "off",
    prNumber: 7,
    revision,
    instructions: "Private instruction",
  };
  const launch = { ...request, prompt: launchPrompt(request, data) };
  assert.ok(!launch.prompt.includes("Private description"));
  assert.ok(launch.prompt.includes("/pull/7 at " + revision));
  assert.ok(launch.prompt.includes("origin/HEAD"));
  const tree = {
    ...data,
    tasks: [
      { ...data.tasks[0], parentId: "567" },
      { id: "678", parentId: "456" },
    ],
  };
  assert.match(launchPrompt(request, tree), /Parent task 567\nChild tasks 678/);
  assert.equal(
    launchPrompt({ ...request, includeRelated: false }, tree),
    launch.prompt,
  );
  const interrogate = { ...request, profile: "challenger" as const };
  const review = launchPrompt(interrogate, {
    ...data,
    prs: [{ ...data.prs[0], number: 7, baseRefName: "release" }],
  });
  assert.match(review, /^\/dstack:interrogate Review/);
  assert.match(
    launchPrompt({ ...interrogate, provider: "codex" }, data),
    /^\$dstack:interrogate Review/,
  );
  assert.ok(review.includes("/pull/7 at " + revision));
  assert.match(review, /origin\/release\. Limit the review to the change/);
  assert.match(review, /proven by a run, sorted by severity/);
  assert.match(review, /Name each reviewer that could not run/);
  assert.match(review, /temporary worktrees\. Remove those worktrees/);
  assert.match(review, /Do not change the pull request, push or comment/);
  assert.match(review, /Stop if the revision changed/);
  assert.match(review, /Check the revision .* again before you report/);
  assert.match(
    launchPrompt(
      { ...interrogate, prNumber: undefined, revision: undefined },
      data,
    ),
    /^\/dstack:interrogate Challenge the assumptions and identify risks\. Do not edit code\.\n(?!.*proven by a run)/s,
  );
  assert.match(
    launchPrompt({ ...request, profile: "architect", provider: "codex" }, data),
    /^\$dstack:architect /,
  );
  for (const change of [
    { taskId: "999" },
    { provider: "other" },
    { model: "sonnet" },
    { reasoning: "ultra" },
    { prNumber: 8 },
    { revision: "a".repeat(40) },
    { prompt: "forged" },
    { prNumber: undefined },
    { instructions: "changed" },
  ])
    assert.ok(!(await post("launch", { ...launch, ...change })).ok);
  assert.equal(runs.length, 0);
  await Promise.all([post("launch", launch), post("launch", launch)]);
  const result = await (await post("launch", launch)).json();
  assert.equal(result.assignment.agentId, "agent1");
  assert.equal(result.assignment.model, request.model);
  assert.equal(result.assignment.reasoning, "off");
  assert.equal(
    (await post("launch", { ...launch, reasoning: "high" })).status,
    409,
  );
  assert.equal(
    (await post("launch", { ...launch, instructions: "different" })).status,
    409,
  );
  assert.equal(runs.length, 1);
  const run = runs[0];
  assert.ok(run.at(-1)!.startsWith(launch.prompt + "\n"));
  assert.equal(run[run.indexOf("--provider") + 1], "claude-personal");
  assert.equal(run[run.indexOf("--model") + 1], request.model);
  assert.equal(run[run.indexOf("--thinking") + 1], "off");
  assert.equal(creates.length, 1);
  const [create] = creates;
  assert.equal(create[create.indexOf("--project") + 1], project.projectId);
  assert.equal(create[create.indexOf("--path") + 1], path);
  assert.equal(create[create.indexOf("--isolation") + 1], "worktree");
  assert.ok(create.includes("--no-background"));
  assert.equal(run[run.indexOf("--workspace") + 1], isolated.workspaceId);
  assert.equal(result.assignment.workspaceId, isolated.cwd);
  assert.ok(!run.includes("--new-workspace"));
  assert.ok(run.includes("asana=456"));
  assert.ok(run.includes("ducky=" + request.requestId));
  assert.ok(create.includes("ducky/" + request.requestId));
  const second = {
    ...request,
    provider: "codex" as const,
    account: undefined,
    model: undefined,
    reasoning: undefined,
    profile: "auto" as const,
    requestId: crypto.randomUUID(),
  };
  const retry = { ...second, prompt: launchPrompt(second, data) };
  const failed = await (await post("launch", retry)).json();
  assert.equal(failed.assignment.status, "uncertain");
  assert.ok(!runs[1].includes("--model"));
  assert.ok(!runs[1].includes("--thinking"));
  assert.match(runs[1].at(-1)!, /^\$dstack:auto /);
  server.close();
  await once(server, "close");
  const again = await start();
  assert.equal(
    (await (await again.post("launch", retry)).json()).assignment.status,
    "uncertain",
  );
  assert.equal(runs.length, 2);
  assert.equal(creates.length, 2);
  assert.ok(creates[1].includes("ducky/" + second.requestId));
  rows.push(
    {
      id: "agent2",
      provider: "codex",
      workspaceId: "isolated",
      name: "Recovered",
      updatedAt: "",
      status: "running",
      cwd: path,
      labels: { asana: "456", ducky: second.requestId },
    },
    {
      id: "agent1",
      provider: "claude",
      workspaceId: "isolated",
      name: "Renamed",
      updatedAt: "",
      status: "closed",
      cwd: "/tmp/isolated",
    },
    {
      id: "unrelated",
      provider: "codex",
      workspaceId: "isolated",
      name: "Unrelated",
      updatedAt: "",
      status: "idle",
      cwd: path,
    },
  );
  removed = true;
  const global = await (await again.get("snapshot")).json();
  assert.equal(global.agents[1].unread, true);
  assert.equal(global.agents[1].taskId, "456");
  assert.deepEqual(global.agents[1].taskLinks, [
    { taskId: "456", via: "agent" },
  ]);
  assert.equal(global.tasks[0].linkedOnly, true);
  const restored = await (await again.get(link)).json();
  assert.equal(restored.agents[1].unread, true);
  assert.equal(restored.tasks[0].id, restored.agents[1].taskId);
  assert.equal(restored.tasks[0].linkedOnly, true);
  assert.equal((await again.get(link + "/tasks/456")).status, 404);
  assert.equal(restored.assignments.length, 2);
  assert.equal(restored.agents.length, 2);
  assert.equal(restored.agents[1].taskId, "456");
  assert.equal(restored.assignments[1].workspaceId, isolated.cwd);
  assert.equal(restored.agents[0].taskId, "456");
  assert.equal(restored.assignments[0].agentId, "agent2");
  assert.ok(!JSON.stringify(restored).includes("Private"));
  assert.equal(
    (await (await again.post("launch", retry)).json()).assignment.agentId,
    "agent2",
  );
  assert.ok((await again.post("projects/remove", { sourceId: path })).ok);
  assert.equal((await again.post("launch", retry)).status, 404);
  assert.equal(runs.length, 2);
});

test("PR-only feedback uses the exact preview for a fresh or eligible existing agent and never resends a turn", async (t) => {
  const root = folder("review");
  const cwd = join(realpathSync(root), "repo");
  memory.init(cwd, "https://github.com/example/app.git");
  memory.setDefault(cwd, "main");
  const revision = "b".repeat(40);
  const pr = {
    number: 7,
    title: "PR",
    url: "https://github.com/example/app/pull/7",
    ci: "passed" as const,
    review: "changes" as const,
    branch: "feature",
    headRefOid: revision,
    isCrossRepository: false,
  };
  const agent = {
    id: "agent1",
    workspaceId: ws.workspaceId,
    provider: "codex/current",
    updatedAt: "first",
    status: "closed",
    cwd,
    name: "Existing",
    backgroundWork: { count: 0 },
  };
  const writes: string[][] = [];
  let current = pr;
  const server = createDucky({
    ...fakeServices,
    ...catalog,
    orchestrators: [
      createPaseo(async (args) => {
        switch (args[0]) {
          case "provider":
            return paseoProviders(args);
          case "project":
            return [{ ...project, path: cwd }];
          case "workspace":
            if (args[1] === "create") return isolated;
            return [
              { ...ws, cwd },
              { ...ws, workspaceId: "other", cwd: "/ducky-test/other" },
            ];
          case "daemon":
            return { serverId: "local" };
          case "ls":
            return [agent, { ...agent, id: "other", workspaceId: "other" }];
          default:
            writes.push(args);
            if (args[0] === "run") return { agentId: "newAgent" };
            if (agent.updatedAt === "second") throw Error("unconfirmed");
            return { agentId: agent.id, status: "sent" };
        }
      }),
    ],
    async readTaskDetail() {
      throw Error("No task");
    },
    async readOpenPR(repo, n) {
      assert.equal(repo, "example/app");
      assert.equal(n, 7);
      return current;
    },
    async readProjectSources() {
      return { tasks: [], prs: [pr], errors: {} };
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
  const {
    project: { id: projectId },
  } = await (
    await post("projects", {
      sourceId: cwd,
      workspaceId: cwd,
      tasks: { tracker: "asana", kind: "project", id: "42" },
    })
  ).json();
  const data = await get("projects/" + projectId);
  assert.equal(data.agents[0].reusable, true);
  const request: LaunchRequest = {
    projectId,
    orchestrator: "paseo",
    provider: "codex",
    profile: "review-fixer",
    instructions: "Check accessibility",
    prNumber: 7,
    revision,
    requestId: crypto.randomUUID(),
  };
  const prompt = launchPrompt(request, data);
  assert.doesNotMatch(prompt, /Asana|Implement the task|dstack:auto/);
  assert.match(prompt, /gh.*comments.*review threads/);
  assert.match(prompt, /verified changes.*recheck.*Never force push/s);
  const reuse = { ...request, existingAgentId: agent.id, prompt };
  assert.equal(launchPrompt(reuse, data), prompt);
  for (const change of [
    { existingAgentId: "other" },
    { existingAgentId: "agent" },
    { model: "model" },
    { provider: "claude" },
    { profile: "auto" },
    { prNumber: 8 },
    { revision: undefined },
    { prompt: "forged" },
  ])
    assert.ok(!(await post("launch", { ...reuse, ...change })).ok);
  for (const status of [
    "running",
    "waiting",
    "initializing",
    "failed",
    "unknown",
  ]) {
    agent.status = status;
    assert.equal((await post("launch", reuse)).status, 409);
  }
  agent.status = "idle";
  agent.backgroundWork.count = 1;
  assert.equal((await post("launch", reuse)).status, 409);
  agent.backgroundWork.count = 0;
  current = { ...pr, isCrossRepository: true };
  assert.equal((await post("launch", reuse)).status, 409);
  current = { ...pr, headRefOid: "c".repeat(40) };
  assert.equal((await post("launch", reuse)).status, 409);
  current = pr;
  assert.equal(writes.length, 0);
  await Promise.all([post("launch", reuse), post("launch", reuse)]);
  const result = await (await post("launch", reuse)).json();
  assert.equal(result.assignment.agentId, agent.id);
  assert.equal(result.assignment.taskId, undefined);
  assert.equal(
    (await post("launch", { ...reuse, requestId: crypto.randomUUID() })).status,
    409,
  );
  assert.deepEqual(writes, [
    [
      "send",
      "--json",
      "--no-wait",
      "--behavior",
      "queue",
      "--",
      agent.id,
      prompt,
    ],
  ]);
  agent.status = "running";
  const updated = await get("projects/" + projectId);
  assert.equal(updated.agents[0].prNumber, 7);
  assert.equal(updated.agents[0].status, "running");
  const fresh = { ...request, requestId: crypto.randomUUID(), prompt };
  assert.equal(
    (await (await post("launch", fresh)).json()).assignment.agentId,
    "newAgent",
  );
  assert.equal(writes[1][0], "run");
  assert.equal(writes[1].at(-1), prompt);
  assert.ok(writes[1].includes("PR #7 · Address feedback"));
  agent.status = "closed";
  agent.updatedAt = "second";
  const second = { ...reuse, requestId: crypto.randomUUID() };
  for (let i = 0; i < 2; i++)
    assert.equal(
      (await (await post("launch", second)).json()).assignment.status,
      "uncertain",
    );
  assert.equal(writes.length, 3);
  agent.updatedAt = "third";
  writeFileSync(join(cwd, "foreign-work"), "dirty");
  assert.equal(
    (await post("launch", { ...reuse, requestId: crypto.randomUUID() })).status,
    409,
  );
  assert.equal(writes.length, 3);
});

async function bound(tools: Orchestrator[] = [], others: string[] = []) {
  const tmp = folder("binding");
  const toolsRepo = join(tmp, "tools");
  memory.init(toolsRepo, "https://github.com/example/tools.git");
  memory.setDefault(toolsRepo, "main");
  const projects = [
    { projectId: "checkout", kind: "git", path, name: "Checkout" },
    { projectId: "tools", kind: "git", path: toolsRepo, name: "Tools" },
  ];
  const workspaces = projects.map((p) => ({
    workspaceId: p.projectId + "-base",
    project: p.name,
    name: "Base",
    cwd: p.path,
  }));
  const inventory: Record<string, unknown>[] = [];
  const creates: string[] = [];
  const branches: string[] = [];
  const runs: string[] = [];
  const titles: string[] = [];
  const sends: string[] = [];
  const state = {
    errors: {},
    prs: true,
    tasks: true,
    moved: false,
    runFails: false,
    sendFails: false,
    prFails: false,
    unreadable: "",
  };
  const task = {
    id: "42",
    title: "Bound work",
    url: "https://app.asana.com/0/7/42",
    projects: [{ id: "7", name: "Tools backlog" }],
  };
  const other = {
    id: "99",
    title: "Other",
    url: "https://app.asana.com/0/8/99",
  };
  const makePR = (repo: string, taskId: string) => ({
    number: 7,
    title: "Fix " + repo,
    url: "https://github.com/" + repo + "/pull/7",
    branch: "topic",
    headRefOid: "a".repeat(40),
    baseRefName: "main",
    isCrossRepository: false,
    ci: "passed" as const,
    review: "changes" as const,
    taskIds: [taskId],
  });
  const toolsPR = makePR("example/tools", "42");
  // The real source answers every refresh from one cached array.
  const personal = [makePR("example/checkout", "99")];
  const dbPath = join(tmp, "ducky.sqlite");
  const server = createDucky({
    ...fakeServices,
    dbPath,
    orchestrators: [
      createPaseo(async (args) => {
        const option = (name: string) => args[args.indexOf(name) + 1];
        if (args[0] === "provider") return paseoProviders(args);
        if (args[0] === "project") return projects;
        if (args[0] === "workspace" && args[1] === "ls") return workspaces;
        if (args[0] === "ls") return inventory;
        if (args[0] === "daemon") return { serverId: "fixture" };
        if (args[0] === "workspace") {
          const p = projects.find((x) => x.projectId === option("--project"))!;
          creates.push(p.projectId);
          branches.push(option("--new-branch"));
          const created = {
            workspaceId: p.projectId + "-new",
            project: p.name,
            name: "Worktree",
            background: false,
            isolation: "worktree",
            cwd: join(tmp, "created-" + creates.length),
          };
          workspaces.push(created);
          return created;
        }
        if (args[0] === "send") {
          await new Promise((resolve) => setTimeout(resolve, 20));
          sends.push(args.at(-2)!);
          if (state.sendFails) throw Error("timed out");
          return { agentId: args.at(-2), status: "sent" };
        }
        const workspaceId = option("--workspace");
        runs.push(workspaceId);
        titles.push(option("--title"));
        inventory.push({
          id: "agent-test",
          name: "Working",
          provider: "codex",
          status: "running",
          workspaceId,
          updatedAt: "2026-01-01",
          cwd: toolsRepo,
          labels: Object.fromEntries(
            args
              .filter((_, i) => args[i - 1] === "--label")
              .map((label) => label.split("=")),
          ),
        });
        if (state.runFails) throw Error("timed out");
        return { agentId: "agent-test", workspaceId };
      }),
      ...tools,
    ],
    checkTasks: async ({ tasks }: { tasks: TaskSource }) =>
      tasks.id ? { name: "Tools backlog" } : {},
    searchTasks: async () => [],
    async readSources() {
      return {
        tasks: [task, other],
        prs: personal,
        errors: {},
      };
    },
    async readProjectSources(source: TaskSource) {
      if (source.tracker === "asana" && source.id === state.unreadable)
        return { tasks: [], prs: [], errors: { asana: "Unavailable" } };
      return {
        tasks: state.tasks ? [task] : [],
        prs: state.prs ? [toolsPR] : [],
        errors: state.errors,
      };
    },
    async readOpenPR() {
      if (state.prFails) throw Error("secret");
      return toolsPR;
    },
    async readAssignedPR() {
      if (state.prFails) throw Error("secret");
      return toolsPR;
    },
    async readTaskDetail() {
      return state.moved
        ? { ...task, projects: [{ id: "8", name: "Another backlog" }] }
        : task;
    },
    async readTaskPRs() {
      return { prs: [toolsPR], partial: false };
    },
  }).local;
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = "http://127.0.0.1:" + address.port;
  const get = (p: string) => fetch(base + "/api/" + p).then((r) => r.json());
  const { csrf } = await get("snapshot");
  const send = (p: string, value: unknown) =>
    fetch(base + "/api/" + p, {
      method: "POST",
      headers: {
        origin: base,
        "Content-Type": "application/json",
        "X-Ducky-Token": csrf,
      },
      body: JSON.stringify(value),
    });
  enable(dbPath, ...projects.map((p) => p.path), ...others);
  const binding = {
    tasks: { tracker: "asana", kind: "project", id: "7" },
    workspaceId: toolsRepo,
    sourceId: toolsRepo,
  };
  return {
    server,
    get,
    send,
    binding,
    workspaces,
    replacement: join(tmp, "replacement"),
    creates,
    branches,
    runs,
    titles,
    sends,
    inventory,
    state,
    toolsRepo,
    toolsPR,
  };
}

test("A run from outside a project runs in the project its task is bound to", async (t) => {
  const f = await bound();
  t.after(() => f.server.close());
  assert.equal((await f.send("projects", f.binding)).status, 200);
  const request: GlobalRequest = {
    requestId: crypto.randomUUID(),
    orchestrator: "paseo",
    provider: "codex",
    profile: "auto",
    taskId: "42",
    instructions: "",
  };
  const started = await f.send("action", {
    ...request,
    type: "start",
    prompt: globalPrompt(request),
  });
  assert.equal(started.status, 200);
  assert.deepEqual(f.creates, ["tools"]);
  assert.deepEqual(f.runs, ["tools-new"]);
  const unbound: Run = {
    ...request,
    requestId: crypto.randomUUID(),
    taskId: "99",
    sourceId: path,
  };
  assert.equal(
    (
      await f.send("action", {
        ...unbound,
        type: "start",
        prompt: globalPrompt(unbound),
      })
    ).status,
    200,
  );
  assert.equal(f.creates.at(-1), "checkout");
});

test("A run from outside a project keeps the bot of the project", async (t) => {
  const f = await bound();
  t.after(() => f.server.close());
  await f.send("projects", f.binding);
  const bot = {
    ...{ id: crypto.randomUUID(), sourceId: f.toolsRepo, name: "Builder" },
    ...{ picture: "bird", kind: "implementer", comments: false },
    settings: { orchestrator: "paseo", account: "codex", provider: "codex" },
    instructions: "Write the test first.",
  };
  const saved = await f.send("bots", { type: "save", bots: [bot] });
  assert.equal(saved.status, 200);
  const chosen = { id: bot.id, instructions: bot.instructions };
  const old = { ...myTask(), bot: { ...chosen, instructions: "Old." } };
  assert.equal((await f.send("action", startRun(old))).status, 409);
  assert.equal(f.runs.length, 0);
  const run = { ...myTask(), bot: chosen };
  assert.match(globalPrompt(run), /Write the test first\.$/);
  assert.equal((await f.send("action", startRun(run))).status, 200);
  const { assignments } = await f.get("snapshot");
  assert.equal(assignments[0].botId, bot.id);
});

test("A run with a bot is refused when its task has no project any more", async (t) => {
  const f = await bound();
  t.after(() => f.server.close());
  await f.send("projects", f.binding);
  // The bot is in the checkout where a run without a project starts.
  const bot = {
    ...{ id: crypto.randomUUID(), sourceId: path, name: "Builder" },
    ...{ picture: "bird", kind: "implementer", comments: false },
    settings: { orchestrator: "paseo", account: "codex", provider: "codex" },
    instructions: "",
  };
  const saved = await f.send("bots", { type: "save", bots: [bot] });
  assert.equal(saved.status, 200);
  const run = { ...myTask(), taskId: "99", sourceId: path };
  const chosen = { id: bot.id, instructions: "" };
  const refused = await f.send("action", startRun({ ...run, bot: chosen }));
  assert.equal(refused.status, 409);
  assert.match((await refused.json()).error, /no longer belongs to a project/);
  assert.equal(f.runs.length, 0);
  assert.equal((await f.send("action", startRun(run))).status, 200);
});

test("A run on a task without a project clears its earlier agent", async (t) => {
  const f = await bound();
  t.after(() => f.server.close());
  f.inventory.push({
    id: "earlier",
    name: "Earlier",
    provider: "codex",
    status: "failed",
    workspaceId: "checkout-base",
    updatedAt: "2026-01-01",
    cwd: path,
    labels: { asana: "99" },
  });
  const cleared = async () =>
    (await f.get("snapshot")).agents.find(
      (a: { id: string }) => a.id === "earlier",
    ).cleared;
  const run = { ...myTask(), taskId: "99", sourceId: path };
  assert.equal(await cleared(), undefined);
  assert.equal((await f.send("action", startRun(run))).status, 200);
  assert.equal(
    await cleared(),
    "you started dstack:auto on this task after it",
  );
});

test("Overview links a launched agent to its own repository's PR, not a same-numbered one", async (t) => {
  const f = await bound();
  t.after(() => f.server.close());
  const { project } = await (await f.send("projects", f.binding)).json();
  const detail = await f.get("projects/" + project.id);
  const request: LaunchRequest = {
    requestId: crypto.randomUUID(),
    projectId: project.id,
    orchestrator: "paseo",
    provider: "codex",
    profile: "review-fixer",
    prNumber: 7,
    revision: f.toolsPR.headRefOid,
    instructions: "",
  };
  const launched = await f.send("launch", {
    ...request,
    prompt: launchPrompt(request, detail),
  });
  assert.equal((await launched.json()).assignment.status, "started");
  for (const snapshot of [
    await f.get("projects/" + project.id),
    await f.get("snapshot"),
  ]) {
    const agent = snapshot.agents[0];
    const checkoutFirst = [
      ...snapshot.prs.filter((p: PR) => p.url.includes("example/checkout")),
      ...snapshot.prs.filter((p: PR) => !p.url.includes("example/checkout")),
    ];
    const pr = agentPR(agent, checkoutFirst);
    assert.equal(pr?.url, "https://github.com/example/tools/pull/7");
    assert.deepEqual(
      linked(agentEntry(agent), { ...snapshot, prs: checkoutFirst })
        .filter((e) => e.kind === "PR")
        .map((e) => e.value.url),
      ["https://github.com/example/tools/pull/7"],
    );
    assert.equal(agent.taskLinks[0].taskId, "42");
  }
});

test("Importing a replacement workspace rebinds an archived workspace's project", async (t) => {
  const f = await bound();
  t.after(() => f.server.close());
  const { project } = await (await f.send("projects", f.binding)).json();
  f.workspaces.splice(
    f.workspaces.findIndex((w) => w.workspaceId === "tools-base"),
    1,
  );
  f.workspaces.push({
    workspaceId: "tools-replacement",
    project: "Tools",
    name: "Replacement",
    cwd: f.replacement,
  });
  const [lost] = (await f.get("snapshot")).projects;
  assert(lost.outage.blocked && lost.outage.since);
  const rebound = await f.send("projects", {
    ...f.binding,
    workspaceId: f.replacement,
  });
  assert.equal(rebound.status, 200);
  const { projects } = await f.get("snapshot");
  assert.equal(projects.length, 1);
  assert.equal(projects[0].id, project.id);
  assert.equal(projects[0].workspaceId, f.replacement);
  assert.equal(projects[0].outage, undefined);
});

// The page sends the project beside the request.
type Run = GlobalRequest & { sourceId?: string };
const myTask = (): Run => ({
  requestId: crypto.randomUUID(),
  orchestrator: "paseo",
  provider: "codex",
  profile: "auto",
  taskId: "42",
  instructions: "",
});
const startRun = (request: Run) => ({
  ...request,
  type: "start",
  prompt: globalPrompt(request),
});

test("A run is refused, not sent to this checkout, when a binding cannot be read", async (t) => {
  const f = await bound();
  t.after(() => f.server.close());
  await f.send("projects", f.binding);
  f.state.tasks = false;
  f.state.errors = { asana: "Unavailable" };
  assert.equal((await f.send("action", startRun(myTask()))).status, 502);
  assert.deepEqual(f.creates, []);
  f.state.errors = {};
  const run = { ...myTask(), sourceId: path };
  assert.equal((await f.send("action", startRun(run))).status, 200);
  assert.deepEqual(f.creates, ["checkout"]);
});

test("A run from outside a project appears in the one of its task, even when Paseo did not confirm it", async (t) => {
  for (const runFails of [false, true]) {
    const f = await bound();
    t.after(() => f.server.close());
    const { project } = await (await f.send("projects", f.binding)).json();
    f.state.runFails = runFails;
    const started = await f.send("action", startRun(myTask()));
    assert.equal(started.status, runFails ? 502 : 200);
    const detail = await f.get("projects/" + project.id);
    assert.deepEqual(
      detail.agents.map((a: { id: string; taskId: string }) => [
        a.id,
        a.taskId,
      ]),
      [["agent-test", "42"]],
    );
    assert.equal(detail.assignments[0].status, "started");
  }
});

test("Two idle agents in one workspace cannot both be sent work", async (t) => {
  const f = await bound();
  t.after(() => f.server.close());
  const { project } = await (await f.send("projects", f.binding)).json();
  for (const id of ["one", "two"])
    f.inventory.push({
      id,
      name: id,
      provider: "codex",
      status: "idle",
      workspaceId: "tools-base",
      updatedAt: "2026-01-01",
      cwd: f.toolsRepo,
    });
  const detail = await f.get("projects/" + project.id);
  const reuse = (existingAgentId: string) => {
    const request: LaunchRequest = {
      requestId: crypto.randomUUID(),
      projectId: project.id,
      taskId: "42",
      orchestrator: "paseo",
      provider: "codex",
      profile: "auto",
      instructions: "",
      existingAgentId,
    };
    return f.send("launch", {
      ...request,
      prompt: launchPrompt(request, detail),
    });
  };
  const replies = await Promise.all([reuse("one"), reuse("two")]);
  assert.deepEqual(replies.map((r) => r.status).sort(), [200, 409]);
  // Paseo still lists the first agent as idle until its turn starts.
  assert.equal((await reuse(f.sends[0] === "one" ? "two" : "one")).status, 409);
  assert.equal(f.sends.length, 1);
  for (const agent of f.inventory) agent.updatedAt = "2026-01-02";
  assert.equal((await reuse("two")).status, 200);
});

test("A task's PR that the recent list omits can be fixed or reviewed", async (t) => {
  const f = await bound();
  t.after(() => f.server.close());
  const { project } = await (await f.send("projects", f.binding)).json();
  const detail = await f.get("projects/" + project.id);
  f.state.prs = false;
  const launch = (profile: LaunchRequest["profile"]) => {
    const request: LaunchRequest = {
      requestId: crypto.randomUUID(),
      projectId: project.id,
      orchestrator: "paseo",
      provider: "codex",
      profile,
      prNumber: 7,
      revision: f.toolsPR.headRefOid,
      instructions: "",
    };
    return f.send("launch", {
      ...request,
      prompt: launchPrompt(request, detail),
    });
  };
  assert.equal((await launch("review-fixer")).status, 200);
  assert.equal((await launch("challenger")).status, 200);
  f.toolsPR.taskIds = ["99"];
  assert.equal((await launch("review-fixer")).status, 404);
});

test("A PR can be reviewed without a task, even from a fork", async (t) => {
  const f = await bound();
  t.after(() => f.server.close());
  const { project } = await (await f.send("projects", f.binding)).json();
  f.toolsPR.isCrossRepository = true;
  const detail = await f.get("projects/" + project.id);
  const launch = (profile: LaunchRequest["profile"], change = {}) => {
    const request: LaunchRequest = {
      requestId: crypto.randomUUID(),
      projectId: project.id,
      orchestrator: "paseo",
      provider: "claude",
      account: "claude",
      profile,
      prNumber: 7,
      revision: f.toolsPR.headRefOid,
      instructions: "",
      ...change,
    };
    const prompt = launchPrompt(request, detail);
    return f.send("launch", { ...request, prompt });
  };
  for (const profile of ["reviewer", "challenger", "perf-reviewer"] as const) {
    const { assignment } = await (await launch(profile)).json();
    assert.equal(assignment.status, "started");
    assert.equal(assignment.profile, profile);
    assert.equal(assignment.prNumber, 7);
    assert.equal(assignment.taskId, undefined);
  }
  assert.deepEqual(f.titles, [
    "Bound work · Review the change",
    "Bound work · Challenge a design or a change",
    "Bound work · Review performance",
  ]);
  assert.equal((await launch("auto")).status, 400);
  assert.equal(
    (await launch("challenger", { revision: undefined })).status,
    400,
  );
  f.toolsPR.baseRefName = "release";
  assert.equal((await launch("challenger")).status, 409);
  f.toolsPR.headRefOid = "b".repeat(40);
  const stale = { revision: "a".repeat(40) };
  assert.equal((await launch("challenger", stale)).status, 409);
  assert.equal(f.titles.length, 3);
});

test("A Guardian reviews a PR from a fork with comments, and does nothing else on a PR", async (t) => {
  const f = await bound();
  t.after(() => f.server.close());
  const { project } = await (await f.send("projects", f.binding)).json();
  const comments = await fakeServices.readCommenter("example/tools");
  const launch = async (
    profile: LaunchRequest["profile"],
    change: Partial<LaunchRequest> = {},
  ) => {
    const request: LaunchRequest = {
      ...{ requestId: crypto.randomUUID(), projectId: project.id },
      ...{ orchestrator: "paseo", provider: "claude", account: "claude" },
      ...{ profile, prNumber: 7, instructions: "" },
      ...{ revision: f.toolsPR.headRefOid, ...change },
    };
    const detail = await f.get("projects/" + project.id);
    const prompt = launchPrompt(request, detail);
    const answer = await f.send("launch", { ...request, prompt });
    return { status: answer.status, body: await answer.json(), prompt };
  };
  const task = { taskId: "42", prNumber: undefined, revision: undefined };
  for (const [profile, change, reason] of [
    ["security-reviewer", task, /Select a linked pull request/],
    ["security-fixer", {}, /Choose a project PR to review or fix/],
    ["security-finder", {}, /Choose a project PR to review or fix/],
    ["security-fixer", { ...task, comments }, /Only a review/],
    ["security-finder", { ...task, comments }, /Only a review/],
  ] as const) {
    const refused = await launch(profile, change);
    assert.equal(refused.status, 400, profile);
    assert.match(refused.body.error, reason);
  }
  assert.deepEqual(f.titles, []);
  // Without an answer about its origin, it can be a fork.
  for (const isCrossRepository of [true, undefined]) {
    Object.assign(f.toolsPR, { isCrossRepository });
    const { body, prompt, status } = await launch("security-reviewer", {
      comments,
    });
    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(body.assignment.taskId, undefined);
    assert.match(
      prompt,
      /From a fork, or if unsure, only read and run no code/,
    );
    assert.match(prompt, /You may publish one review/);
  }
  for (const profile of ["security-fixer", "security-finder"] as const)
    assert.equal((await launch(profile, task)).status, 200);
  assert.deepEqual(f.titles.slice(0, 2), [
    "Bound work · Review the security",
    "Bound work · Review the security",
  ]);
});

test("A PR from a fork is never tested, looked at or simplified, because the agent runs its code", async (t) => {
  const f = await bound();
  t.after(() => f.server.close());
  const { project } = await (await f.send("projects", f.binding)).json();
  const uses = [
    ...(["tester", "test-checker"] as const),
    ...(["interface-reviewer", "simplifier"] as const),
  ];
  const launch = async (profile: (typeof uses)[number], taskId?: string) => {
    const detail = await f.get("projects/" + project.id);
    const request: LaunchRequest = {
      requestId: crypto.randomUUID(),
      projectId: project.id,
      orchestrator: "paseo",
      provider: "claude",
      account: "claude",
      ...{ profile, taskId, prNumber: 7 },
      revision: f.toolsPR.headRefOid,
      instructions: "",
    };
    const prompt = launchPrompt(request, detail);
    return f.send("launch", { ...request, prompt });
  };
  // Without an answer about its origin, it can be a fork.
  for (const isCrossRepository of [true, undefined]) {
    Object.assign(f.toolsPR, { isCrossRepository });
    for (const profile of uses)
      for (const taskId of [undefined, "42"]) {
        const refused = await launch(profile, taskId);
        assert.equal(refused.status, 409);
        assert.match((await refused.json()).error, /cannot start for a fork/);
      }
  }
  assert.deepEqual(f.titles, []);
  f.toolsPR.isCrossRepository = false;
  for (const profile of uses) assert.equal((await launch(profile)).status, 200);
  assert.deepEqual(f.titles, [
    "Bound work · Test the change",
    "Bound work · Check the tests",
    "Bound work · Review the interface",
    "Bound work · Find the code to remove",
  ]);
});

test("A PR from a fork gets no change without a task", async (t) => {
  const f = await bound();
  t.after(() => f.server.close());
  const { project } = await (await f.send("projects", f.binding)).json();
  const launch = async (profile: LaunchRequest["profile"]) => {
    const request: LaunchRequest = {
      ...{ requestId: crypto.randomUUID(), projectId: project.id },
      ...{ orchestrator: "paseo", provider: "claude", account: "claude" },
      ...{ profile, prNumber: 7, instructions: "" },
      revision: f.toolsPR.headRefOid,
    };
    const detail = await f.get("projects/" + project.id);
    const prompt = launchPrompt(request, detail);
    return f.send("launch", { ...request, prompt });
  };
  for (const isCrossRepository of [true, undefined]) {
    Object.assign(f.toolsPR, { isCrossRepository });
    for (const [profile, reason] of [
      ["ci-fixer", /from a fork/],
      ["perf-improver", /from a fork/],
      ["docs-updater", /branch in this repository/],
    ] as const) {
      const refused = await launch(profile);
      assert.equal(refused.status, 409);
      assert.match((await refused.json()).error, reason);
    }
  }
  assert.deepEqual(f.titles, []);
  f.toolsPR.isCrossRepository = false;
  for (const profile of ["perf-improver", "docs-updater"] as const)
    assert.equal((await launch(profile)).status, 200);
  assert.deepEqual(f.titles, [
    "Bound work · Improve performance",
    "Bound work · Update the documentation",
  ]);
});

test("Reusing an agent for a PR keeps the task it was labelled with", async (t) => {
  const f = await bound();
  t.after(() => f.server.close());
  const { project } = await (await f.send("projects", f.binding)).json();
  f.inventory.push({
    id: "one",
    name: "one",
    provider: "codex",
    status: "idle",
    workspaceId: "tools-base",
    updatedAt: "2026-01-01",
    cwd: f.toolsRepo,
    labels: { asana: "99" },
  });
  const detail = await f.get("projects/" + project.id);
  const request: LaunchRequest = {
    requestId: crypto.randomUUID(),
    projectId: project.id,
    orchestrator: "paseo",
    provider: "codex",
    profile: "review-fixer",
    prNumber: 7,
    revision: f.toolsPR.headRefOid,
    instructions: "",
    existingAgentId: "one",
  };
  const sent = await f.send("launch", {
    ...request,
    prompt: launchPrompt(request, detail),
  });
  assert.equal((await sent.json()).assignment.status, "started");
  assert.equal((await f.get("snapshot")).agents[0].taskId, "99");
});

test("A project whose repository moved can be bound again", async (t) => {
  const f = await bound();
  t.after(() => f.server.close());
  const { project } = await (await f.send("projects", f.binding)).json();
  memory.setOrigin(f.toolsRepo, "https://github.com/new-owner/tools.git");
  const [moved] = (await f.get("snapshot")).projects;
  assert.match(moved.outage.reason, /new-owner\/tools/);
  assert.equal((await f.send("projects", f.binding)).status, 200);
  const { projects } = await f.get("snapshot");
  assert.equal(projects[0].id, project.id);
  assert.equal(projects[0].repository, "new-owner/tools");
  assert.equal(projects[0].outage, undefined);
});

test("Recreating an archived workspace uses a new branch", async (t) => {
  const f = await bound();
  t.after(() => f.server.close());
  const create = {
    tasks: { tracker: "asana", kind: "project", id: "7" },
    sourceId: f.toolsRepo,
    orchestrator: "paseo",
    workspaceName: "Tools work",
  };
  assert.equal((await f.send("projects", create)).status, 200);
  f.workspaces.pop();
  assert.equal((await f.send("projects", create)).status, 200);
  assert.equal(f.branches.length, 2);
  assert.notEqual(f.branches[0], f.branches[1]);
});

test("Overview offers the same idle agents for reuse as their project", async (t) => {
  const f = await bound();
  t.after(() => f.server.close());
  const { project } = await (await f.send("projects", f.binding)).json();
  f.inventory.push({
    id: "one",
    name: "PR #7",
    provider: "codex",
    status: "idle",
    workspaceId: "tools-base",
    updatedAt: "2026-01-01",
    cwd: f.toolsRepo,
  });
  for (const route of ["projects/" + project.id, "snapshot"])
    assert.deepEqual(
      eligibleAgents(await f.get(route), project.id).map((a) => a.id),
      ["one"],
    );
  // A number in a title is one of the repository where the agent works.
  // This checkout has no linked project that could name it.
  f.inventory.push({ ...f.inventory[0], id: "two", cwd: path });
  const { agents } = await f.get("snapshot");
  assert.deepEqual(
    agents.map((a: { prRepository?: string }) => a.prRepository),
    ["example/tools", "example/android"],
  );
});

test("A bound parent task starts in its project, not in this checkout", async (t) => {
  const f = await bound();
  t.after(() => f.server.close());
  await f.send("projects", {
    ...f.binding,
    tasks: { tracker: "asana", kind: "task", id: "42" },
  });
  // The tree of a parent task holds its subtasks, not the parent.
  f.state.tasks = false;
  assert.equal((await f.send("action", startRun(myTask()))).status, 200);
  assert.deepEqual(f.creates, ["tools"]);
});

test("A run is refused when only one of several bindings can be read", async (t) => {
  const f = await bound();
  t.after(() => f.server.close());
  await f.send("projects", f.binding);
  await f.send("projects", {
    tasks: { tracker: "asana", kind: "project", id: "8" },
    workspaceId: path,
    sourceId: path,
  });
  assert.equal((await f.send("action", startRun(myTask()))).status, 409);
  f.state.unreadable = "8";
  assert.equal((await f.send("action", startRun(myTask()))).status, 502);
  assert.deepEqual(f.creates, []);
});

// An Orca that knows this checkout and one repository of its own.
function withOrca() {
  const own = folder("orca-own");
  memory.init(own, "https://github.com/example/own.git");
  const row = (repoId: string, cwd: string, extra: object = {}) => ({
    hostId: "local",
    workspaceKind: "git",
    repoId,
    repo: repoId,
    path: cwd,
    agents: [] as object[],
    ...extra,
  });
  const main = { isMainWorktree: true };
  const rows = [row("checkout", path, main), row("own", own, main)];
  const state = { down: false, confirms: true };
  const chat = (id: string) => ({
    paneKey: id,
    orcaSessionId: id,
    state: "working",
    agentType: "codex",
    updatedAt: 1_700_000_000_000,
  });
  const tool = createOrca(async (args) => {
    if (state.down || args[1] === "installed") throw Error("private");
    if (args[1] === "ps") return { truncated: false, worktrees: rows };
    if (args[0] === "account") return { accounts: [], activeAccountId: null };
    if (args[1] === "list") return { truncated: false, agents: [] };
    if (args[0] === "chat") return { applied: true };
    const cwd = folder("orca-new");
    const branch = args[args.indexOf("--branch") + 1];
    rows.push(row("checkout", cwd, { branch, agents: [chat("launched")] }));
    if (!state.confirms) throw Error("timed out");
    return {
      launch: {
        worktreeId: "checkout::" + cwd,
        outcome: { kind: "structured", sessionId: "launched" },
      },
    };
  });
  return { own, state, tool };
}

test("A task bound in a tool that is down does not start in this checkout", async (t) => {
  const orca = withOrca();
  const f = await bound([orca.tool], [orca.own]);
  t.after(() => f.server.close());
  const binding = await f.send("projects", {
    tasks: { tracker: "asana", kind: "project", id: "7" },
    workspaceId: orca.own,
    sourceId: orca.own,
  });
  assert.equal(binding.status, 200);
  orca.state.down = true;
  const refused = await f.send("action", startRun(myTask()));
  assert.equal(refused.status, 502);
  assert.match((await refused.json()).error, /Orca/);
  assert.deepEqual(f.creates, []);
  // A task that is in no binding still starts.
  f.state.tasks = false;
  const run = { ...myTask(), sourceId: path };
  assert.equal((await f.send("action", startRun(run))).status, 200);
  assert.deepEqual(f.creates, ["checkout"]);
});

test("An Orca run from outside a project stays linked to its task", async (t) => {
  for (const confirms of [true, false]) {
    const orca = withOrca();
    orca.state.confirms = confirms;
    const f = await bound([orca.tool]);
    t.after(() => f.server.close());
    const request: Run = {
      ...myTask(),
      orchestrator: "orca",
      taskId: "99",
      sourceId: path,
    };
    const started = await f.send("action", startRun(request));
    assert.equal(started.status, confirms ? 200 : 502);
    const { agents } = await f.get("snapshot");
    assert.deepEqual(
      agents.map((a: { id: string; taskId: string }) => [a.id, a.taskId]),
      [["launched", "99"]],
    );
  }
});

const idle = (cwd: string, extra: object = {}) => ({
  id: "one",
  name: "one",
  provider: "codex",
  status: "idle",
  workspaceId: "tools-base",
  updatedAt: "2026-01-01",
  cwd,
  ...extra,
});

async function reuseOne(
  f: Awaited<ReturnType<typeof bound>>,
  projectId: string,
  extra: Partial<LaunchRequest>,
) {
  const request: LaunchRequest = {
    requestId: crypto.randomUUID(),
    projectId,
    orchestrator: "paseo",
    provider: "codex",
    profile: "auto",
    instructions: "",
    existingAgentId: "one",
    ...extra,
  };
  const detail = await f.get("projects/" + projectId);
  return f.send("launch", {
    ...request,
    prompt: launchPrompt(request, detail),
  });
}

test("An unconfirmed message keeps other agents out of the checkout", async (t) => {
  const f = await bound();
  t.after(() => f.server.close());
  const { project } = await (await f.send("projects", f.binding)).json();
  f.inventory.push(idle(f.toolsRepo), idle(f.toolsRepo, { id: "two" }));
  f.state.sendFails = true;
  const first = await reuseOne(f, project.id, { taskId: "42" });
  assert.equal((await first.json()).assignment.status, "uncertain");
  f.state.sendFails = false;
  const two = { taskId: "42", existingAgentId: "two" };
  assert.equal((await reuseOne(f, project.id, two)).status, 409);
  assert.deepEqual(f.sends, ["one"]);
  // The first agent has moved on, so the checkout is known again.
  f.inventory[0].updatedAt = "2026-01-02";
  assert.equal((await reuseOne(f, project.id, two)).status, 200);
});

test("PR feedback keeps the task an agent was given before", async (t) => {
  const f = await bound();
  t.after(() => f.server.close());
  const { project } = await (await f.send("projects", f.binding)).json();
  f.inventory.push(idle(f.toolsRepo));
  await reuseOne(f, project.id, { taskId: "42" });
  f.inventory[0].updatedAt = "2026-01-02";
  const sent = await reuseOne(f, project.id, {
    profile: "review-fixer",
    prNumber: 7,
    revision: f.toolsPR.headRefOid,
  });
  assert.equal((await sent.json()).assignment.status, "started");
  for (const route of ["snapshot", "projects/" + project.id]) {
    const [agent] = (await f.get(route)).agents;
    assert.deepEqual([agent.taskId, agent.prNumber], ["42", 7]);
  }
});

test("An assigned PR leaves Overview with its project and reports a failed lookup", async (t) => {
  const f = await bound();
  t.after(() => f.server.close());
  const { project } = await (await f.send("projects", f.binding)).json();
  f.inventory.push(idle(f.toolsRepo));
  await reuseOne(f, project.id, {
    profile: "review-fixer",
    prNumber: 7,
    revision: f.toolsPR.headRefOid,
  });
  const urls = async () =>
    (await f.get("snapshot")).prs.map((p: PR) => p.url.split("/")[4]);
  assert.deepEqual(await urls(), ["tools", "checkout"]);
  f.state.prFails = true;
  const failed = await f.get("snapshot");
  assert.ok(failed.errors.github);
  assert.doesNotMatch(JSON.stringify(failed), /secret/);
  f.state.prFails = false;
  await f.send("projects/remove", { sourceId: f.toolsRepo });
  assert.deepEqual(await urls(), ["checkout"]);
});

test("Removing a project leaves the others in Ducky", async (t) => {
  const f = await bound();
  t.after(() => f.server.close());
  const removed = await f.send("projects/remove", { sourceId: path });
  assert.equal(removed.status, 200);
  const { sources } = await f.get("snapshot");
  assert.deepEqual(
    sources.map((s: { name: string }) => s.name),
    ["Tools"],
  );
});

test("Overview can reuse an agent that Ducky launched in its own worktree", async (t) => {
  const f = await bound();
  t.after(() => f.server.close());
  const { project } = await (await f.send("projects", f.binding)).json();
  assert.equal((await f.send("action", startRun(myTask()))).status, 200);
  f.inventory[0].status = "idle";
  for (const route of ["projects/" + project.id, "snapshot"])
    assert.deepEqual(
      eligibleAgents(await f.get(route), project.id).map((a) => a.id),
      ["agent-test"],
    );
});

test("An agent opened through a symlink can be reused like any other", async (t) => {
  const f = await bound();
  t.after(() => f.server.close());
  const { project } = await (await f.send("projects", f.binding)).json();
  const link = f.replacement + "-link";
  symlinkSync(f.toolsRepo, link);
  f.inventory.push(idle(link));
  const detail = await f.get("projects/" + project.id);
  assert.deepEqual(
    eligibleAgents(detail, project.id).map((a) => a.id),
    ["one"],
  );
});

test("An Asana outage is not reported as a missing task", async (t) => {
  const f = await bound();
  t.after(() => f.server.close());
  const { project } = await (await f.send("projects", f.binding)).json();
  const route = "projects/" + project.id + "/tasks/42";
  f.state.unreadable = "7";
  assert.deepEqual(await f.get(route), { error: "Unavailable" });
  f.inventory.push(idle(f.toolsRepo));
  const launched = await reuseOne(f, project.id, { taskId: "42" });
  assert.equal(launched.status, 502);
  assert.deepEqual(f.sends, []);
  f.state.unreadable = "";
  f.state.tasks = false;
  // The list can be some minutes old, so the task says where it is.
  assert.equal((await f.get(route)).task.id, "42");
  f.state.moved = true;
  assert.match((await f.get(route)).error, /not in this project/);
});

test("Upgrading keeps a project that already used its path as its Paseo id", () => {
  const projects = openProjects(":memory:");
  projects.enable("old");
  projects.enable("/work/local");
  projects.adoptPaths(
    new Map([
      ["old", "/work/app"],
      ["/work/local", "/work/local"],
    ]),
    new Map(),
  );
  assert.deepEqual([...projects.enabled()].sort(), [
    "/work/app",
    "/work/local",
  ]);
  projects.close();
});

test("Runs saved before Ducky recorded their task keep their confirmation", () => {
  const file = join(folder("runs"), "db.sqlite");
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE globalRuns (
    requestId TEXT PRIMARY KEY, digest TEXT NOT NULL, agentId TEXT
  ) STRICT;
  INSERT INTO globalRuns VALUES ('old', 'digest', 'agent');`);
  db.close();
  for (let start = 0; start < 2; start++) {
    const projects = openProjects(file);
    assert.deepEqual(
      { ...projects.globalRun("old") },
      { digest: "digest", agentId: "agent" },
    );
    assert.equal(
      projects.reserveGlobal(
        {
          requestId: "old",
          orchestrator: "paseo",
          provider: "codex",
          profile: "auto",
          instructions: "",
          taskId: "42",
        },
        "digest",
        new Date().toISOString(),
      ),
      false,
    );
    assert.deepEqual(
      projects.globalRuns().map((run) => [run.agentId, run.taskId]),
      [["agent", null]],
    );
    projects.close();
  }
});
