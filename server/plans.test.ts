import "../testing/setup.ts";
import { approvedPart, unfilled } from "./workflows.fixture.ts";
import { folder } from "../testing/folder.ts";
import { newDatabase } from "../testing/database.ts";
import { fakeServices, usualTools } from "./services.fixture.ts";
import { link } from "./prepared.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { launchPrompt } from "../shared/launch.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { type Commenter } from "../shared/schema/comments.ts";
import {
  type ApprovedLaunch,
  type LaunchRequest,
} from "../shared/schema/launch.ts";
import { type Condition } from "../shared/schema/plans.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { type Task } from "../shared/schema/tasks.ts";
import { type LaunchInput, type Orchestrator } from "./orchestrators/index.ts";
import { type InventoryAgent } from "./orchestrators/inventory.ts";
import { type Message } from "./push.ts";
import { NotStarted } from "./refusal.ts";
import { createDucky } from "./server.ts";
import { type Services } from "./services.ts";
import { backUp, restore } from "./storage/backups.ts";
import { openPlans } from "./storage/plans.ts";
import { withServices } from "../shared/services.ts";

const awaited = "agent-before";
const phone = "https://ducky.example.com";

// A project whose GitHub is a folder, one agent at work, and a tool that records
// what it is asked to start.
async function world(
  t: TestContext,
  // `watched`: Ducky already took its first look, so what follows is news.
  { shared = false, watched = false } = {},
) {
  const github = folder("github");
  memory.init(github);
  memory.commit(github, "base");
  const root = folder("app");
  memory.init(root, "git@github.com:example/app.git");
  memory.connect(root, github);
  memory.fetch(root);
  memory.setDefault(root, "main");
  let fetches = 0;
  // A fetch waits until this resolves.
  let hold: Promise<void> | undefined;
  memory.onAsk((name, cwd) => {
    if (cwd !== root || !/^(fetch|refresh)Branch$/.test(name)) return;
    fetches++;
    return hold;
  });

  const agent = (id: string, more: Partial<InventoryAgent> = {}) => ({
    id,
    title: "Work of " + id,
    parsableTitle: "",
    provider: "codex",
    updatedAt: "2026-01-01T00:00:00Z",
    status: "running" as InventoryAgent["status"],
    cwd: root,
    path: root,
    reusable: false,
    ...more,
  });
  const issue = (number: number, more: Partial<Task> = {}): Task => ({
    id: "example/app#" + number,
    title: "Issue " + number,
    url: "",
    ...more,
  });
  const state = {
    agents: [agent(awaited)],
    completed: true as boolean | Error,
    down: false,
    // The command of the tool is not found.
    absent: false,
    // Only some tasks could be read.
    errors: {} as Snapshot["errors"],
    // A launch waits for its turn, as in Orca.
    queue: undefined as (() => Promise<void>) | undefined,
    accountUnread: false,
    models: ["gpt-test"],
    tasks: Array.from({ length: 11 }, (_, i) => issue(i + 1)),
    // Set to make the reads of single tasks fail.
    tasksDown: false,
    taskReads: 0,
    reading: undefined as (() => void) | undefined,
    // How many times the overview was read.
    overviews: 0,
    merge: { title: "Change", state: "OPEN", base: "main" } as Awaited<
      ReturnType<Services["readMerge"]>
    >,
    githubDown: false,
    openPR: undefined as PR | undefined,
    commenter: undefined as Commenter | undefined,
    answer: undefined as (() => Promise<void>) | undefined,
    started: [] as (LaunchInput & { head: string })[],
    sent: [] as Message[],
  };
  const tool: Orchestrator = {
    id: "paseo",
    glance: async () => [],
    async inventory() {
      if (state.down) throw Error("private");
      if (state.absent) return null;
      const worktrees = state.started.map((s) => ({
        path: "/ducky-test/" + s.requestId,
        root,
        name: "New",
        handle: s.requestId,
      }));
      return {
        projects: [{ root, name: "App", handle: "app", git: true }],
        workspaces: [
          { path: root, root, name: "Main", handle: "main" },
          ...worktrees,
        ],
        agents: state.agents,
        busy: [],
      };
    },
    tools: usualTools,
    accounts: async () => [
      {
        id: "codex",
        name: "Codex",
        usable: !state.accountUnread,
        unread: state.accountUnread,
      },
    ],
    models: async () =>
      state.models.map((id) => ({
        id,
        model: id,
        thinkingOptionIds: ["low", "high"],
      })),
    createWorkspace: () => Promise.reject(Error()),
    launchIn: () => Promise.reject(Error()),
    send: () => Promise.reject(Error()),
    rename: async () => {},
    worktrees: async () => [],
    removeWorktree: () => Promise.reject(Error()),
    async launch(_, base, branch, input, ready) {
      await state.queue?.();
      await ready?.();
      state.started.push({ ...input, head: memory.id(root, base) });
      await state.answer?.();
      const path = "/ducky-test/" + input.requestId;
      state.agents.push(
        agent("new-" + input.requestId, {
          path,
          cwd: path,
          launchId: input.requestId,
        }),
      );
      return {
        agentId: "new-" + input.requestId,
        workspaceId: path,
        account: input.account,
      };
    },
    answer: () => Promise.reject(Error()),
    async completed() {
      if (state.completed instanceof Error) throw state.completed;
      return state.completed;
    },
  };
  const services: Services = {
    ...fakeServices,
    shared,
    dbPath: newDatabase(join(folder("db"), "ducky.sqlite")),
    orchestrators: [tool],
    async readOpenPR() {
      if (state.githubDown) throw Error("private");
      return state.openPR;
    },
    async readCommenter() {
      if (!state.commenter) throw Error("private");
      return state.commenter;
    },
    async readMerge() {
      if (state.githubDown) throw Error("private");
      return state.merge;
    },
    async readTaskDetail(id) {
      state.taskReads++;
      if (state.tasksDown) throw Error("private");
      return state.tasks.find((task) => task.id === id)!;
    },
    async readTaskPRs() {
      return { prs: state.openPR ? [state.openPR] : [], partial: false };
    },
    checkTasks: () => Promise.reject(Error()),
    searchTasks: async () => [],
    async readProjectSources() {
      state.reading?.();
      return {
        tasks: structuredClone(state.tasks),
        prs: [],
        errors: state.errors,
      };
    },
    async readSources() {
      state.overviews++;
      return {
        tasks: structuredClone(state.tasks),
        prs: [],
        errors: {},
      };
    },
    async sendPush(_, message) {
      state.sent.push(message);
      return true;
    },
  };

  async function open() {
    const { local, remote, observe } = createDucky(services, phone);
    local.listen(0, "127.0.0.1");
    t.after(() => local.close());
    await once(local, "listening");
    const address = local.address();
    assert.ok(address && typeof address === "object");
    const origin = "http://127.0.0.1:" + address.port;
    const read = async (query = ""): Promise<Snapshot> =>
      (await fetch(origin + "/api/snapshot" + query)).json();
    const { csrf } = await read();
    const post = async (path: string, body: unknown) => {
      const response = await fetch(origin + path, {
        method: "POST",
        headers: {
          origin,
          "content-type": "application/json",
          "x-ducky-token": csrf!,
        },
        body: JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    };
    return {
      local,
      remote,
      observe,
      read,
      post,
      // Without a refresh for the page. The page is read where a test is about it.
      plans: () => {
        const store = openPlans(services.dbPath!);
        const list = store.list();
        store.close();
        return { list };
      },
      close: async () => {
        local.closeAllConnections();
        local.close();
        await once(local, "close");
      },
    };
  }
  const first = await open();
  const [project] = link(services.dbPath!, [
    withServices({
      name: "app",
      repository: "example/app",
      sourceId: root,
      workspaceId: root,
      workspaceName: "Main",
      tasks: { tracker: "github" },
    }),
  ]);
  // The kept result is from before the link.
  if (shared) await first.read("?now");
  if (watched) await first.observe();

  function approved(more: Partial<LaunchRequest> = {}): ApprovedLaunch {
    const request: LaunchRequest = {
      requestId: crypto.randomUUID(),
      orchestrator: "paseo",
      projectId: project.id,
      taskId: "example/app#1",
      profile: "auto",
      provider: "codex",
      model: "gpt-test",
      reasoning: "high",
      account: "codex",
      instructions: "Keep it small.",
      ...more,
    };
    const data = {
      agents: [],
      errors: {},
      tasks: state.tasks,
      prs: state.openPR ? [state.openPR] : [],
      projects: [project],
    };
    return { ...request, prompt: launchPrompt(request, data) };
  }
  // Moves GitHub's default branch, as a merge does.
  function merge() {
    memory.commit(github, "merge");
    return memory.id(github, "main");
  }
  // Runs the change while a check waits for GitHub's default branch.
  async function duringFetch(
    observe: () => Promise<unknown>,
    change: () => void,
  ) {
    const before = fetches;
    let release = () => {};
    hold = new Promise((resolve) => (release = resolve));
    const done = observe();
    while (fetches === before)
      await new Promise((resolve) => setTimeout(resolve, 10));
    change();
    hold = undefined;
    release();
    await done;
  }
  const finish = (id = awaited) => {
    for (const a of state.agents) if (a.id === id) a.status = "done";
  };
  return {
    ...first,
    open,
    root,
    github,
    state,
    agent,
    issue,
    approved,
    merge,
    fetches: () => fetches,
    duringFetch,
    finish,
    dbPath: services.dbPath!,
  };
}

type World = Awaited<ReturnType<typeof world>>;

const onAgent: Condition = { type: "agent", id: awaited };
const onPR: Condition = { type: "pr", number: 7 };
const onTask: Condition = { type: "task", id: "example/app#2" };
// Two planned agents on one task would ask, so each one gets its own.
const onIssue = (n: number) => ({ taskId: "example/app#" + n });

async function plan(
  w: Pick<World, "post">,
  request: ApprovedLaunch,
  condition = onAgent,
  replaces?: string,
) {
  const answer = await w.post("/api/plans", {
    type: "create",
    request,
    condition,
    replaces,
  });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  return request.requestId;
}

function only(w: Pick<World, "plans">) {
  const { list } = w.plans();
  assert.equal(list.length, 1);
  return list[0];
}

test("A plan that still waits keeps the shared result, and one that starts does not", async (t) => {
  const w = await world(t, { shared: true });
  await plan(w, w.approved());
  await w.observe();
  const before = w.state.overviews;
  await w.observe();
  await w.read();
  assert.equal(w.state.overviews, before);
  w.finish();
  await w.observe();
  assert.equal(w.state.started.length, 1);
  assert.deepEqual(w.plans().list, []);
});

test("The task of a plan is read every five minutes while the agent before it works, and at once after it", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const w = await world(t);
  const { state } = w;
  await plan(w, w.approved());
  const readsAfter = async (minutes: number) => {
    t.mock.timers.tick(minutes * 60_000);
    state.taskReads = 0;
    await w.observe();
    return state.taskReads;
  };
  state.tasksDown = true;
  assert.equal(await readsAfter(0), 1);
  // Its agent has a question, which is not its end.
  state.agents[0].status = "waiting";
  assert.equal(await readsAfter(4), 0);
  assert.equal(await readsAfter(1), 1);
  assert.deepEqual(only(w).state, {
    kind: "waiting",
    note: "Ducky cannot check GitHub.",
  });
  // The start does not wait for the next read.
  state.tasksDown = false;
  w.finish();
  await w.observe();
  assert.equal(state.started.length, 1);
});

test("A planned agent starts once with what was approved, after the agent before it", async (t) => {
  const w = await world(t, { watched: true });
  const request = w.approved();
  await plan(w, request);
  const [waiting] = (await w.read()).plans!.list;
  assert.deepEqual(
    [waiting.title, waiting.awaited, waiting.state],
    ["Issue 1", "Work of " + awaited, { kind: "waiting" }],
  );
  await w.observe();
  assert.equal(w.state.started.length, 0);

  const head = w.merge();
  w.finish();
  await w.observe();
  await w.observe();
  assert.equal(w.state.started.length, 1);
  const [started] = w.state.started;
  assert.deepEqual(
    [
      unfilled(started.prompt),
      started.provider,
      started.model,
      started.reasoning,
    ],
    [request.prompt, "codex", "gpt-test", "high"],
  );
  assert.equal(started.account, "codex");
  assert.equal(started.head, head);

  const { activity, assignments, plans } = await w.read();
  assert.deepEqual(plans!.list, []);
  assert.deepEqual(
    activity!.filter((a) => a.kind.startsWith("plan")).map((a) => a.kind),
    ["plan-started"],
  );
  assert.equal(assignments![0].status, "started");
  await w.close();
  const again = await w.open();
  await again.observe();
  assert.equal(w.state.started.length, 1);
});

test("A plan survives a restart, and an unconfirmed start is never repeated", async (t) => {
  const w = await world(t, { watched: true });
  await plan(w, w.approved());
  await w.close();
  const next = await w.open();
  assert.equal(only(next).state.kind, "waiting");
  w.state.answer = () => Promise.reject(Error("private"));
  w.finish();
  await next.observe();
  const lost = only(next);
  assert.equal(lost.state.kind, "unconfirmed");
  w.state.answer = undefined;
  assert.equal(
    (await next.post("/api/plans", { type: "start", id: lost.id })).status,
    409,
  );
  await next.close();
  const last = await w.open();
  await last.observe();
  await last.observe();
  assert.equal(w.state.started.length, 1);
  assert.deepEqual(
    (await last.read())
      .activity!.map((a) => a.kind)
      .filter((k) => k.startsWith("plan")),
    ["plan-attention"],
  );
  // The agent appears late, so the plan is over.
  w.state.agents.push(w.agent("late", { launchId: lost.id }));
  await last.observe();
  await last.observe();
  assert.deepEqual(last.plans().list, []);
  assert.equal(w.state.started.length, 1);
});

test("A crash between the start and its answer never starts a second agent", async (t) => {
  const w = await world(t);
  const request = w.approved();
  const id = await plan(w, request);
  await w.close();
  // What a process that is killed during its launch leaves behind.
  const db = new DatabaseSync(w.dbPath);
  db.prepare("INSERT INTO assignments VALUES (?,?,?,?)").run(
    id,
    request.projectId,
    "digest",
    JSON.stringify({
      ...request,
      planned: true,
      createdAt: new Date().toISOString(),
      status: "uncertain",
    }),
  );
  db.close();
  w.finish();
  const next = await w.open();
  const refused = await next.post("/api/plans", { type: "cancel", id });
  assert.equal(refused.status, 409);
  await next.observe();
  await next.observe();
  assert.equal(only(next).state.kind, "unconfirmed");
  assert.equal(w.state.started.length, 0);
});

test("A plan from a restored database does not repeat its start", async (t) => {
  const w = await world(t);
  const id = await plan(w, w.approved());
  memory.branch(w.root, "ducky/" + id, "origin/main");
  w.finish();
  await w.observe();
  assert.equal(w.state.started.length, 0);
  assert.equal(only(w).state.kind, "unconfirmed");
});

test("An agent that failed, was stopped or is gone starts nothing", async (t) => {
  const cases: [string, (w: World) => void][] = [
    ["failed", (w) => (w.state.agents[0].status = "failed")],
    [
      "stopped",
      (w) => {
        w.state.agents[0].status = "idle";
        w.state.completed = false;
      },
    ],
    ["gone", (w) => (w.state.agents = [])],
  ];
  await Promise.all(
    cases.map(async ([word, change]) => {
      const w = await world(t);
      await plan(w, w.approved());
      change(w);
      await w.observe();
      const { state } = only(w);
      assert.ok(state.kind === "stopped", word);
      assert.match(state.reason, new RegExp(word));
      // It does not start later either.
      w.state.agents = [w.agent(awaited, { status: "done" })];
      w.state.completed = true;
      await w.observe();
      assert.equal(w.state.started.length, 0);
    }),
  );
});

test("A merged pull request starts the agent only when its merge is in the new worktree", async (t) => {
  const w = await world(t);
  await plan(w, w.approved(), onPR);
  await w.observe();
  assert.equal(w.state.started.length, 0);
  // GitHub says merged before its branch shows it.
  const commit = memory.commitOn(w.github, "main", "merge");
  w.state.merge = { ...w.state.merge, state: "MERGED", commit };
  await w.observe();
  assert.equal(w.state.started.length, 0);
  assert.ok("note" in only(w).state);
  memory.setRef(w.github, "refs/heads/main", commit);
  await w.observe();
  assert.deepEqual(
    w.state.started.map((s) => s.head),
    [commit],
  );
});

test("A pull request that is closed, or merged elsewhere, starts nothing", async (t) => {
  for (const merge of [
    { title: "Change", state: "CLOSED", base: "main" },
    { title: "Change", state: "MERGED", base: "next", commit: "a".repeat(40) },
  ] as const) {
    const w = await world(t);
    await plan(w, w.approved(), onPR);
    w.state.merge = merge;
    await w.observe();
    assert.equal(only(w).state.kind, "stopped");
    assert.equal(w.state.started.length, 0);
  }
});

test("Another default branch on GitHub starts nothing", async (t) => {
  const w = await world(t);
  await plan(w, w.approved());
  memory.checkout(w.github, { create: "trunk" });
  w.finish();
  await w.observe();
  const { state } = only(w);
  assert.ok(state.kind === "stopped");
  assert.match(state.reason, /trunk/);
  assert.equal(w.state.started.length, 0);
});

test("A completed task starts the agent, and one closed as not planned does not", async (t) => {
  for (const abandoned of [undefined, true]) {
    const w = await world(t);
    await plan(w, w.approved(), onTask);
    await w.observe();
    assert.equal(w.state.started.length, 0);
    w.state.tasks[1] = w.issue(2, { completed: true, abandoned });
    await w.observe();
    assert.equal(w.state.started.length, abandoned ? 0 : 1);
    if (abandoned) assert.equal(only(w).state.kind, "stopped");
  }
});

test("A source that does not answer keeps the plan waiting and says so", async (t) => {
  const w = await world(t);
  await plan(w, w.approved(), onPR);
  const commit = w.merge();
  w.state.merge = { ...w.state.merge, state: "MERGED", commit };
  const blocked = async () => {
    await w.observe();
    assert.equal(w.state.started.length, 0);
    const { state } = only(w);
    assert.ok(state.kind === "waiting" && state.note);
    assert.doesNotMatch(state.note, /private/);
  };
  w.state.githubDown = true;
  await blocked();
  w.state.githubDown = false;
  w.state.tasksDown = true;
  await blocked();
  w.state.tasksDown = false;
  w.state.down = true;
  await blocked();
  w.state.down = false;
  memory.connect(w.root, null);
  await blocked();
  memory.connect(w.root, w.github);
  await w.observe();
  assert.equal(w.state.started.length, 1);
});

test("A tool that cannot tell how an agent ended never meets the condition", async (t) => {
  const w = await world(t);
  await plan(w, w.approved());
  w.finish();
  w.state.completed = Error("private");
  await w.observe();
  const { state } = only(w);
  assert.ok(state.kind === "waiting" && state.note);
  assert.equal(w.state.started.length, 0);
  const refused = await w.post("/api/plans", {
    type: "create",
    request: w.approved({ taskId: "example/app#3" }),
    condition: onAgent,
  });
  assert.notEqual(refused.status, 200);
});

test("Work that changed since the approval needs the owner", async (t) => {
  const cases: [RegExp, (w: World) => unknown, Partial<LaunchRequest>?][] = [
    [/completed/, (w) => (w.state.tasks[0].completed = true)],
    [
      /not in Ducky any more/,
      (w) => w.post("/api/projects/remove", { sourceId: w.root }),
    ],
    [/model/, (w) => (w.state.models = ["other"])],
    [
      /prompt/,
      (w) => w.state.tasks.push(w.issue(8, { parentId: "example/app#1" })),
      { includeRelated: true },
    ],
    [
      /14 days/,
      (w) => {
        const db = new DatabaseSync(w.dbPath);
        db.prepare(
          "UPDATE plans SET record=json_set(record,'$.createdAt',?)",
        ).run(new Date(Date.now() - 15 * 86400000).toISOString());
        db.close();
      },
    ],
  ];
  await Promise.all(
    cases.map(async ([reason, change, more]) => {
      const w = await world(t, { watched: true });
      await plan(w, w.approved(more), onPR);
      await change(w);
      const commit = w.merge();
      w.state.merge = { ...w.state.merge, state: "MERGED", commit };
      await w.observe();
      const { state } = only(w);
      assert.ok(state.kind === "stopped", String(reason));
      assert.match(state.reason, reason);
      assert.equal(w.state.started.length, 0);
      const { activity } = await w.read();
      assert.equal(activity![0].kind, "plan-attention");
      assert.ok(activity![0].title);
    }),
  );
});

test("The owner can start, change or cancel a plan that needs them", async (t) => {
  const w = await world(t);
  const request = w.approved({ includeRelated: true });
  const id = await plan(w, request);
  w.state.tasks.push(w.issue(8, { parentId: "example/app#1" }));
  w.finish();
  await w.observe();
  assert.equal(only(w).state.kind, "stopped");
  const started = await w.post("/api/plans", { type: "start", id });
  assert.equal(started.body.assignment?.status, "started");
  // They approved this prompt, and nothing else.
  assert.equal(unfilled(w.state.started[0].prompt), request.prompt);
  assert.deepEqual(w.plans().list, []);
  assert.equal((await w.post("/api/plans", { type: "start", id })).status, 404);

  w.state.agents[0].status = "running";
  const old = await plan(w, w.approved());
  const next = w.approved({ instructions: "Another way." });
  await plan(w, next, onTask, old);
  assert.equal(only(w).id, next.requestId);
  await w.post("/api/plans", { type: "cancel", id: next.requestId });
  w.state.tasks[1].completed = true;
  await w.observe();
  assert.equal(w.state.started.length, 1);
});

test("Starting a plan clears only the agents that ended before the click", async (t) => {
  const w = await world(t);
  const id = await plan(w, w.approved());
  const failed = { status: "failed", taskId: "example/app#1" } as const;
  const during = w.agent("during", failed);
  w.state.agents.push(w.agent("before", failed), during);
  w.state.queue = async () => {
    during.updatedAt = new Date().toISOString();
    await new Promise((resolve) => setTimeout(resolve, 5));
  };
  const started = await w.post("/api/plans", { type: "start", id });
  assert.equal(started.body.assignment?.status, "started");
  const { agents } = await w.read();
  assert.deepEqual(
    agents.flatMap((a) => (a.cleared ? [a.id] : [])),
    ["before"],
  );
});

test("Cancelling or pausing while Ducky checks still prevents the start", async (t) => {
  for (const act of ["cancel", "pause"] as const) {
    const w = await world(t);
    const id = await plan(w, w.approved());
    w.finish();
    // The models are read last, just before the start.
    const { models } = w.state;
    Object.defineProperty(w.state, "models", {
      get() {
        const db = new DatabaseSync(w.dbPath);
        if (act === "cancel")
          db.prepare("DELETE FROM plans WHERE id=?").run(id);
        else db.exec("INSERT OR IGNORE INTO plansPaused VALUES (1)");
        db.close();
        return models;
      },
    });
    await w.observe();
    assert.equal(w.state.started.length, 0);
    const { list } = w.plans();
    assert.deepEqual(
      list.map((p) => p.state.kind),
      act === "cancel" ? [] : ["waiting"],
    );
  }
});

test("The pause outlives a restart and does not stop a click", async (t) => {
  const w = await world(t);
  const first = await plan(w, w.approved());
  await plan(w, w.approved({ taskId: "example/app#3" }));
  await w.post("/api/plans", { type: "pause", paused: true });
  w.finish();
  await w.close();
  const next = await w.open();
  await next.observe();
  assert.equal((await next.read()).plans!.paused, true);
  assert.equal(w.state.started.length, 0);
  await next.post("/api/plans", { type: "start", id: first });
  assert.equal(w.state.started.length, 1);
  await next.post("/api/plans", { type: "pause", paused: false });
  await next.observe();
  assert.equal(w.state.started.length, 2);
});

test("Three run at the same time, and more than ten can be planned", async (t) => {
  const w = await world(t);
  const requests = Array.from({ length: 11 }, (_, i) =>
    w.approved(onIssue(i + 1)),
  );
  for (const request of requests) await plan(w, request);
  w.finish();
  await w.observe();
  await w.observe();
  assert.equal(w.state.started.length, 3);
  const { list } = w.plans();
  assert.equal(list.length, 8);
  for (const { state } of list)
    assert.ok(state.kind === "waiting" && state.note);
  w.finish(w.state.agents[1].id);
  await w.observe();
  assert.equal(w.state.started.length, 4);
});

test("A start that certainly failed needs the owner", async (t) => {
  const w = await world(t);
  await plan(w, w.approved());
  w.state.answer = () => Promise.reject(new NotStarted("Nothing was started."));
  w.finish();
  await w.observe();
  await w.observe();
  assert.equal(w.state.started.length, 1);
  assert.deepEqual(only(w).state, {
    kind: "stopped",
    reason: "Nothing was started.",
  });
});

test("Review fixer, a fix of conflicts, a message to an agent and a finished condition cannot be planned", async (t) => {
  const w = await world(t);
  const create = async (request: ApprovedLaunch, condition: Condition) =>
    (await w.post("/api/plans", { type: "create", request, condition })).status;
  w.state.openPR = {
    number: 9,
    title: "Fix",
    url: "https://github.com/example/app/pull/9",
    branch: "fix",
    baseRefName: "main",
    headRefOid: "b".repeat(40),
    isCrossRepository: false,
    review: "changes",
    taskId: "example/app#1",
  };
  const onNine = { prNumber: 9, revision: "b".repeat(40) };
  assert.equal(
    await create(w.approved({ ...onNine, profile: "review-fixer" }), onAgent),
    400,
  );
  assert.equal(
    await create(w.approved({ ...onNine, profile: "conflict-fixer" }), onAgent),
    400,
  );
  assert.equal(
    await create(w.approved({ ...onNine, profile: "findings-fixer" }), onAgent),
    400,
  );
  assert.equal(
    await create(w.approved({ ...onNine, profile: "reviewer" }), onAgent),
    200,
  );
  assert.equal(
    await create(
      w.approved({
        existingAgentId: awaited,
        account: undefined,
        model: undefined,
        reasoning: undefined,
      }),
      onAgent,
    ),
    400,
  );
  const forged = { ...w.approved(), prompt: "Do something else." };
  assert.equal(await create(forged, onAgent), 409);
  w.finish();
  assert.equal(await create(w.approved(), onAgent), 409);
  assert.equal(w.state.started.length, 0);
});

test("What changes while Ducky gets the default branch still prevents the start", async (t) => {
  const cases: [string, (w: World) => void, string][] = [
    ["completed", (w) => (w.state.tasks[0].completed = true), "stopped"],
    ["works again", (w) => (w.state.agents[0].status = "running"), "waiting"],
  ];
  await Promise.all(
    cases.map(async ([name, change, kind]) => {
      const w = await world(t);
      await plan(w, w.approved());
      w.finish();
      await w.duringFetch(w.observe, () => change(w));
      assert.equal(w.state.started.length, 0, name);
      assert.equal(only(w).state.kind, kind, name);
    }),
  );
});

test("Plans that are ready together share the update of the default branch", async (t) => {
  const cost = async (count: number) => {
    const w = await world(t);
    for (let i = 0; i < count; i++) await plan(w, w.approved(onIssue(i + 1)));
    w.finish();
    const before = w.fetches();
    await w.observe();
    assert.equal(w.state.started.length, count);
    return w.fetches() - before;
  };
  // The first can begin before the others are ready. The rest share the next.
  assert.ok((await cost(3)) <= 2 * (await cost(1)));
});

test("A pause, or a long wait, while the tool makes the launch wait prevents the start", async (t) => {
  const w = await world(t);
  await plan(w, w.approved());
  w.finish();
  w.state.queue = async () => {
    await w.post("/api/plans", { type: "pause", paused: true });
  };
  await w.observe();
  assert.equal(w.state.started.length, 0);
  assert.equal(only(w).state.kind, "waiting");
  await w.post("/api/plans", { type: "pause", paused: false });

  const { now } = Date;
  t.after(() => (Date.now = now));
  w.state.queue = async () => {
    Date.now = () => now() + 61_000;
  };
  await w.observe();
  assert.equal(w.state.started.length, 0);
  assert.equal(only(w).state.kind, "waiting");
  // Nothing was started, so the next check can.
  w.state.queue = undefined;
  await w.observe();
  assert.equal(w.state.started.length, 1);
});

test("A temporary failure never ends a plan", async (t) => {
  const cases: [string, (w: World, broken: boolean) => void][] = [
    ["tool that is not found", (w, broken) => (w.state.absent = broken)],
    ["tool that does not answer", (w, broken) => (w.state.down = broken)],
    [
      "Git",
      (w, broken) => {
        const paths = [join(w.root, ".git"), join(w.root, ".away")];
        if (!broken) paths.reverse();
        renameSync(paths[0], paths[1]);
      },
    ],
    ["account", (w, broken) => (w.state.accountUnread = broken)],
    [
      "account in Orca",
      (w, broken) =>
        (w.state.queue = broken
          ? () => Promise.reject(new NotStarted("Try again.", true))
          : undefined),
    ],
    [
      "task list",
      (w, broken) =>
        (w.state.errors = broken ? { githubTasks: "GitHub is slow." } : {}),
    ],
  ];
  await Promise.all(
    cases.map(async ([name, set]) => {
      const w = await world(t);
      await plan(w, w.approved({ includeRelated: true }));
      w.finish();
      set(w, true);
      await w.observe();
      assert.equal(w.state.started.length, 0, name);
      const { state } = only(w);
      assert.ok(state.kind === "waiting" && state.note, name);
      set(w, false);
      await w.observe();
      assert.equal(w.state.started.length, 1, name);
    }),
  );
});

test("Another chat at rest in the same worktree does not free a place", async (t) => {
  const w = await world(t);
  for (const n of [1, 3, 4]) await plan(w, w.approved(onIssue(n)));
  w.finish();
  await w.observe();
  assert.equal(w.state.started.length, 3);
  for (const { requestId } of w.state.started)
    w.state.agents.unshift(
      w.agent("rest-" + requestId, { status: "done", launchId: requestId }),
    );
  await plan(w, w.approved(onIssue(5)), onTask);
  w.state.tasks[1].completed = true;
  await w.observe();
  assert.equal(w.state.started.length, 3);
  assert.equal(only(w).state.kind, "waiting");
});

test("A plan never shares a worktree, and a started one cannot be cancelled", async (t) => {
  const w = await world(t);
  const shared = {
    type: "create",
    request: w.approved({ worktreeId: w.root }),
    condition: onAgent,
  };
  assert.equal((await w.post("/api/plans", shared)).status, 400);
  const id = await plan(w, w.approved());
  w.finish();
  await w.observe();
  assert.equal(w.state.started.length, 1);
  const late = await w.post("/api/plans", { type: "cancel", id });
  assert.equal(late.status, 409);
});

test("A test of a pull request can be planned, unless it comes from a fork", async (t) => {
  const w = await world(t);
  const pull = {
    ...{ number: 9, title: "Fix", branch: "fix", baseRefName: "main" },
    url: "https://github.com/example/app/pull/9",
    ...{ headRefOid: "b".repeat(40), review: "changes" as const },
    taskId: "example/app#1",
  };
  const request = w.approved({
    ...{ prNumber: 9, revision: pull.headRefOid, profile: "tester" },
  });
  const create = () =>
    w.post("/api/plans", { type: "create", request, condition: onAgent });
  w.state.openPR = { ...pull, isCrossRepository: true };
  const refused = await create();
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /cannot start for a fork/);
  w.state.openPR = { ...pull, isCrossRepository: false };
  assert.equal((await create()).status, 200);
  w.finish();
  await w.observe();
  assert.equal(w.state.started.length, 1);
});

test("A task source that is down does not end a plan for a pull request", async (t) => {
  const w = await world(t);
  const url = "https://github.com/example/app/pull/9";
  const revision = "b".repeat(40);
  w.state.openPR = {
    number: 9,
    title: "Fix",
    url,
    branch: "fix",
    baseRefName: "main",
    headRefOid: revision,
    isCrossRepository: false,
    review: "changes",
  };
  const request = w.approved({
    taskId: undefined,
    prNumber: 9,
    revision,
    profile: "reviewer",
  });
  const db = new DatabaseSync(w.dbPath);
  db.exec("UPDATE projects SET taskSource='asana:project:42'");
  db.close();
  const linked = [{ id: "42", title: "Task", url: "", prUrls: [url] }];
  w.state.tasks = linked;
  await plan(w, request);
  w.finish();
  w.state.tasks = [];
  w.state.errors = { asana: "Asana is slow." };
  await w.observe();
  assert.deepEqual(only(w).state, {
    kind: "waiting",
    note: "Asana is slow.",
  });
  w.state.tasks = linked;
  w.state.errors = {};
  await w.observe();
  assert.equal(w.state.started.length, 1);
});

test("A plan for a pull request keeps its tasks after it closes", async (t) => {
  const w = await world(t);
  const url = "https://github.com/example/app/pull/9";
  const revision = "b".repeat(40);
  w.state.openPR = {
    ...{ number: 9, title: "Fix", url, branch: "fix", baseRefName: "main" },
    ...{ headRefOid: revision, isCrossRepository: false, review: "changes" },
    taskIds: ["example/app#2"],
  };
  w.state.tasks[2].prUrls = [url];
  const request = { prNumber: 9, revision, profile: "reviewer" } as const;
  await plan(w, w.approved({ ...request, taskId: undefined }));
  w.state.openPR = undefined;
  await w.observe();
  const { state, taskIds } = only(w);
  assert.deepEqual(state, {
    kind: "stopped",
    reason: "Its pull request is no longer open.",
  });
  assert.deepEqual(taskIds, ["example/app#2", "example/app#3"]);
});

test("A plan for a pull request checks no worktree to find its tasks", async (t) => {
  const w = await world(t);
  const revision = "b".repeat(40);
  w.state.openPR = {
    ...{ number: 9, title: "Fix", branch: "fix", baseRefName: "main" },
    url: "https://github.com/example/app/pull/9",
    ...{ headRefOid: revision, isCrossRepository: false, review: "changes" },
    taskIds: ["example/app#1"],
  };
  for (const a of w.state.agents)
    Object.assign(a, { status: "idle", reusable: true });
  memory.asked();
  const condition: Condition = { type: "task", id: "example/app#2" };
  const request = { prNumber: 9, revision, profile: "reviewer" } as const;
  await plan(w, w.approved(request), condition);
  const asked = memory.asked().filter(({ name }) => name === "uncommitted");
  assert.deepEqual(asked, []);
  assert.deepEqual(only(w).taskIds, ["example/app#1"]);
});

test("A task list that takes minutes to read does not prevent the start", async (t) => {
  const w = await world(t);
  await plan(w, w.approved());
  w.finish();
  const { now } = Date;
  t.after(() => (Date.now = now));
  // Only the first read is slow, as the next ones use its cache.
  w.state.reading = () => {
    w.state.reading = undefined;
    Date.now = () => now() + 90_000;
  };
  await w.observe();
  assert.equal(w.state.started.length, 1);
});

test("Agents that finished without a plan left do not hold later ones", async (t) => {
  const w = await world(t);
  for (const n of [1, 3, 4]) await plan(w, w.approved(onIssue(n)));
  w.finish();
  await w.observe();
  for (const a of w.state.agents) a.status = "done";
  await w.observe();
  const db = new DatabaseSync(w.dbPath);
  const rows = db.prepare("SELECT record FROM assignments").all();
  db.close();
  assert.deepEqual(
    rows.map((row) => JSON.parse(String(row.record)).ended),
    [true, true, true],
  );
});

test("A project without origin/HEAD says what to set", async (t) => {
  const w = await world(t);
  await plan(w, w.approved(), onPR);
  memory.setDefault(w.root, null);
  const commit = w.merge();
  w.state.merge = { ...w.state.merge, state: "MERGED", commit };
  await w.observe();
  const { state } = only(w);
  assert.ok(state.kind === "stopped");
  assert.match(state.reason, /origin\/HEAD/);
  assert.equal(w.state.started.length, 0);
});

test("A restore pauses the plans only when it cannot tell what started", async (t) => {
  const w = await world(t);
  await plan(w, w.approved());
  backUp(w.dbPath, "copy.sqlite");
  await w.close();
  rmSync(w.dbPath);
  restore(w.dbPath, "copy.sqlite");
  w.finish();
  const next = await w.open();
  await next.observe();
  const { plans } = await next.read();
  assert.equal(plans!.paused, true);
  assert.match(plans!.reason!, /restored from a copy/);
  assert.equal(w.state.started.length, 0);

  // The owner uses the switch, and the start is recorded without an answer of the tool.
  for (const paused of [true, false]) {
    await next.post("/api/plans", { type: "pause", paused });
    assert.equal((await next.read()).plans!.reason, undefined);
  }
  w.state.answer = () => Promise.reject(Error("private"));
  await next.observe();
  assert.equal(w.state.started.length, 1);
  await next.close();
  restore(w.dbPath, "copy.sqlite");
  const last = await w.open();
  await last.observe();
  const after = (await last.read()).plans!;
  assert.deepEqual([after.paused, after.reason], [false, undefined]);
  assert.equal(only(last).state.kind, "unconfirmed");
  assert.equal(w.state.started.length, 1);
});

test("A planned review posts comments only from the account that was approved", async (t) => {
  const w = await world(t);
  const revision = "b".repeat(40);
  w.state.openPR = {
    number: 9,
    title: "Fix",
    url: "https://github.com/example/app/pull/9",
    branch: "fix",
    baseRefName: "main",
    headRefOid: revision,
    isCrossRepository: false,
    review: "changes",
    taskId: "example/app#1",
  };
  const comments = { account: "sample-owner", audience: "private" } as const;
  w.state.commenter = comments;
  const request = w.approved({
    prNumber: 9,
    revision,
    profile: "reviewer",
    comments,
  });
  await plan(w, request);
  w.finish();
  w.state.commenter = undefined;
  await w.observe();
  assert.equal(only(w).state.kind, "waiting");
  w.state.commenter = { ...comments, audience: "public" };
  await w.observe();
  assert.equal(only(w).state.kind, "stopped");
  assert.equal(w.state.started.length, 0);
  const again = { type: "start", id: request.requestId };
  assert.equal((await w.post("/api/plans", again)).status, 409);
  w.state.commenter = comments;
  assert.equal((await w.post("/api/plans", again)).status, 200);
  assert.equal(approvedPart(w.state.started[0].prompt), request.prompt);
});

const botOf = (w: World, more: Partial<Bot> = {}): Bot => ({
  id: crypto.randomUUID(),
  sourceId: w.root,
  name: "Implementer",
  picture: "bird",
  kind: "implementer",
  settings: { orchestrator: "paseo", account: "codex", provider: "codex" },
  instructions: "Write the test first.",
  comments: false,
  ...more,
});
const save = (w: Pick<World, "post">, ...bots: Bot[]) =>
  w.post("/api/bots", { type: "save", bots });

test("A plan keeps its bot as it was, and its agent shows the bot", async (t) => {
  const w = await world(t);
  const bot = botOf(w);
  assert.equal((await save(w, bot)).status, 200);
  const chosen = { id: bot.id, instructions: bot.instructions };
  const request = w.approved({ bot: chosen });
  assert.match(request.prompt, /Write the test first\.\nKeep it small\.$/);
  await plan(w, request);
  await save(w, { ...bot, name: "Builder", instructions: "Be quick." });

  // A changed plan can keep the bot that the owner approved, but no other can.
  const later = w.approved({ bot: chosen });
  const answer = await w.post("/api/plans", {
    type: "create",
    request: later,
    condition: onTask,
  });
  assert.equal(answer.status, 409);
  assert.match(answer.body.error, /This bot changed/);
  await plan(w, later, onAgent, request.requestId);

  await w.post("/api/bots", { type: "delete", id: bot.id });
  w.finish();
  await w.observe();
  assert.equal(w.state.started.length, 1);
  assert.equal(unfilled(w.state.started[0].prompt), later.prompt);
  const { assignments, bots } = await w.read();
  assert.equal(assignments![0].botId, bot.id);
  assert.equal(bots![0].name, "Builder");
});

test("A launch is refused when its bot is not the one that the form showed", async (t) => {
  const w = await world(t);
  const bot = botOf(w);
  const elsewhere = botOf(w, { sourceId: w.github });
  await save(w, bot);
  const { instructions } = bot;
  const launch = (more: Partial<LaunchRequest>) =>
    w.post("/api/launch", w.approved(more));
  for (const more of [
    { bot: { id: elsewhere.id, instructions } },
    { bot: { id: bot.id, instructions: "Something else." } },
    { bot: { id: bot.id, instructions }, profile: "architect" as const },
  ]) {
    const { status, body } = await launch(more);
    assert.equal(status, 409, JSON.stringify(more));
    assert.match(body.error, /bot|cannot do this any more/);
  }
  assert.equal(w.state.started.length, 0);
  const good = w.approved({ bot: { id: bot.id, instructions } });
  assert.equal((await w.post("/api/launch", good)).status, 200);
  // A lost answer is asked again after the bot changed.
  await save(w, { ...bot, instructions: "" });
  assert.equal((await w.post("/api/launch", good)).status, 200);
  assert.equal(w.state.started.length, 1);
});

test("Only an agent without a bot can still just follow instructions", async (t) => {
  const w = await world(t);
  const bot = botOf(w);
  assert.equal((await save(w, bot)).status, 200);
  const launch = (more: Partial<LaunchRequest>) =>
    w.post("/api/launch", w.approved({ profile: "custom", ...more }));
  const { id, instructions } = bot;
  const refused = await launch({ bot: { id, instructions } });
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /cannot do this any more. Refresh the page/);
  const empty = await launch({ instructions: " " });
  assert.equal(empty.status, 400);
  assert.match(empty.body.error, /Enter instructions/);
  assert.equal(w.state.started.length, 0);
  assert.equal((await launch({ instructions: "Count." })).status, 200);
  assert.match(unfilled(w.state.started[0].prompt), /Count\.$/);
});
