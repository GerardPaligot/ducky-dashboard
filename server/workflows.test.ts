import { fakeServices } from "./services.fixture.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { chmodSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type Thread } from "../shared/findings.ts";
import { launchBranch, launchPrompt } from "../shared/launch.ts";
import { publishPrompt } from "../shared/publish.ts";
import { type Bot } from "../shared/schema/bots.ts";
import {
  type ApprovedLaunch,
  type LaunchRequest,
} from "../shared/schema/launch.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import {
  type Run,
  type RunState,
  type StepId,
  type Workflow,
} from "../shared/schema/workflows.ts";
import { firstWorkflow, stepsAfter } from "../shared/workflows.ts";
import {
  NotStarted,
  type InventoryAgent,
  type LaunchInput,
  type Orchestrator,
} from "./orchestrators/index.ts";
import { type Message } from "./push.ts";
import { createDucky } from "./server.ts";
import { type Services } from "./services.ts";
import { backUp, restore } from "./storage/backups.ts";
import { decide, type Facts, type Turn } from "./workflows.ts";

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const head = "a".repeat(40);
const start = Date.parse("2026-01-01T00:00:00.000Z");

const step = (n: number, more: object = {}) =>
  ({
    ...{ requestId: uuid(n), orchestrator: "paseo", projectId: uuid(8) },
    ...{ profile: "reviewer", provider: "codex", instructions: "" },
    ...{ prompt: "Go", ...more },
  }) as ApprovedLaunch;

// A run with every step, whose review can post comments.
const aRun = (state: Partial<RunState> = {}, next: Partial<Run["next"]> = {}) =>
  ({
    ...{ id: uuid(9), projectId: uuid(8), taskId: "42", title: "Task" },
    createdAt: new Date(start).toISOString(),
    next: {
      open: { requestId: uuid(1), prompt: "Open" },
      review: step(2, { comments: { account: "robot", audience: "public" } }),
      fix: step(3, { profile: "findings-fixer" }),
      ...next,
    },
    state: { kind: "waiting", step: "code", ...state },
  }) as Run;

const none: Turn = { kind: "none" };
const working: Turn = { kind: "working" };
const done: Turn = { kind: "done", rested: true };
const justDone: Turn = { kind: "done", rested: false };
const lost: Turn = { kind: "lost", reason: "The agent failed." };
const open: Extract<Facts["pull"], object> = {
  ...{ number: 7, url: "https://github.com/example/app/pull/7", head },
  state: "OPEN",
};
const found = {
  ...{ head, open: [5], unresolved: 1, answered: false, inText: false },
};

const facts = (
  turns: Partial<Record<StepId, Turn>>,
  more: Partial<Facts> = {},
): Facts => ({
  now: start,
  turns: { code: done, open: none, review: none, fix: none, ...turns },
  reviewed: head,
  ...more,
});

// What a decision is, in one line.
const said = (run: Run, given: Facts) => {
  const next = decide(run, given);
  const text =
    "reason" in next ? next.reason : "note" in next ? next.note : undefined;
  return [
    next.kind,
    "step" in next && next.step,
    "you" in next && next.you && "you",
    "fixed" in next && next.fixed && "fixed",
    "open" in next && next.open,
    text,
  ]
    .filter((v) => v !== false && v !== undefined)
    .join(" ");
};

const at = (step: StepId, you?: true) => ({ step, ...(you && { you }) });
const reviewed = { code: done, review: done };
const manual = { open: undefined };

const cases: [string, Run, Facts, RegExp][] = [
  ["the code is written", aRun(), facts({ code: working }), /^waiting code$/],
  [
    "a tool does not answer",
    aRun(),
    facts({ code: { kind: "working", note: "Ducky cannot check Orca." } }),
    /^waiting code Ducky cannot check Orca/,
  ],
  [
    "the author fails",
    aRun(),
    facts({ code: lost }),
    /^stopped code The agent/,
  ],
  ["the author ends", aRun(), facts({}), /^start open$/],
  [
    "the tool cannot tell how the author ended",
    aRun(),
    facts({ code: { kind: "unsure", rested: true, note: "Unknown." } }),
    /^waiting code you Unknown/,
  ],
  [
    "the owner opens pull requests",
    aRun({}, manual),
    facts({ code: justDone }),
    /^waiting open you Choose Open PR/,
  ],
  [
    "the owner was asked, and nothing happened since",
    aRun(at("open", true), manual),
    facts({ code: justDone }),
    /^waiting open you Choose Open PR/,
  ],
  [
    "GitHub may not show the new pull request yet",
    aRun(at("open"), manual),
    facts({ code: justDone }),
    /^waiting open$/,
  ],
  ["the message works", aRun(), facts({ open: working }), /^waiting open$/],
  ["the message fails", aRun(), facts({ open: lost }), /^stopped open The/],
  [
    "the message opened nothing",
    aRun(at("open")),
    facts({ open: done }),
    /^waiting open you The agent opened no pull request/,
  ],
  [
    "GitHub does not answer",
    aRun(at("open")),
    facts({ open: done }, { pull: "unread" }),
    /^waiting open Ducky cannot check GitHub/,
  ],
  [
    "it is a draft",
    aRun(),
    facts({}, { pull: { ...open, draft: true } }),
    /^waiting open you #7 is a draft/,
  ],
  [
    "it is open but its author works",
    aRun(),
    facts({ code: working }, { pull: open }),
    /^waiting review$/,
  ],
  ["it is open", aRun(), facts({}, { pull: open }), /^start review$/],
  [
    "it is open, whatever its tool cannot tell",
    aRun(),
    facts(
      { code: { kind: "unsure", rested: true, note: "Unknown." } },
      { pull: open },
    ),
    /^start review$/,
  ],
  [
    "nobody reviews",
    aRun({}, { review: undefined, fix: undefined }),
    facts({}, { pull: open }),
    /^ready$/,
  ],
  [
    "it is closed",
    aRun(at("review")),
    facts({ review: working }, { pull: { ...open, state: "CLOSED" } }),
    /^stopped review #7 was closed/,
  ],
  [
    "it is merged",
    aRun(at("review")),
    facts({ review: working }, { pull: { ...open, state: "MERGED" } }),
    /^merged review$/,
  ],
  [
    "the review runs",
    aRun(at("review")),
    facts({ review: working }, { pull: open }),
    /^waiting review$/,
  ],
  [
    "someone pushes during the review",
    aRun(at("review")),
    facts({ review: working }, { pull: { ...open, head: "b".repeat(40) } }),
    /^stopped review The pull request has new commits/,
  ],
  [
    "someone pushes before the fix",
    aRun(at("fix")),
    facts(reviewed, {
      ...{ pull: { ...open, head: "b".repeat(40) }, findings: found },
    }),
    /^stopped fix The pull request has new commits/,
  ],
  [
    "someone pushes while the findings are read",
    aRun(at("review")),
    facts(reviewed, {
      ...{ pull: open, findings: { ...found, head: "b".repeat(40) } },
    }),
    /^stopped review The pull request has new commits/,
  ],
  [
    "the tool of a review that waits for the owner does not answer",
    aRun(at("review", true)),
    facts(
      { review: { kind: "working", unread: true, note: "No answer." } },
      { pull: open },
    ),
    /^waiting review you No answer/,
  ],
  [
    "a review that waited for the owner works again",
    aRun(at("review", true)),
    facts({ review: working }, { pull: open }),
    /^waiting review$/,
  ],
  [
    "the reviewer fails",
    aRun(at("review")),
    facts({ review: lost }, { pull: open }),
    /^stopped review The agent failed/,
  ],
  [
    "the reviewer posts nothing on GitHub",
    aRun(at("review"), { review: step(2), fix: undefined }),
    facts(reviewed, { pull: open }),
    /^ready The review is in the answer/,
  ],
  [
    "the comments cannot be read",
    aRun(at("review")),
    facts(reviewed, { pull: open, findings: "unread" }),
    /^waiting review Ducky cannot check GitHub/,
  ],
  [
    "nothing was found",
    aRun(at("review")),
    facts(reviewed, {
      ...{ pull: open, findings: { ...found, open: [], unresolved: 0 } },
    }),
    /^ready 0$/,
  ],
  [
    "GitHub may not show the comments yet",
    aRun(at("review")),
    facts(
      { review: justDone },
      { pull: open, findings: { ...found, open: [], unresolved: 0 } },
    ),
    /^waiting review$/,
  ],
  [
    "the findings are only in the text",
    aRun(at("review")),
    facts(reviewed, {
      pull: open,
      findings: { ...found, open: [], unresolved: 0, inText: true },
    }),
    /^ready A review has findings in its text/,
  ],
  [
    "there are findings",
    aRun(at("review")),
    facts(reviewed, { pull: open, findings: found }),
    /^start fix$/,
  ],
  [
    "nobody fixes the findings",
    aRun(at("review"), { fix: undefined }),
    facts(reviewed, { pull: open, findings: found }),
    /^ready 1$/,
  ],
  [
    "the author works on something else",
    aRun(at("review")),
    facts({ code: working, review: done }, { pull: open, findings: found }),
    /^waiting fix The agent that wrote the code is working/,
  ],
  [
    "a forgotten fix answered the findings",
    aRun(at("review")),
    facts(reviewed, { pull: open, findings: { ...found, answered: true } }),
    /^stopped fix An agent already answered/,
  ],
  [
    "the fix runs, whoever pushes",
    aRun(at("fix")),
    facts(
      { ...reviewed, fix: working },
      { pull: { ...open, head: "b".repeat(40) } },
    ),
    /^waiting fix$/,
  ],
  [
    "the fix fails",
    aRun(at("fix")),
    facts({ ...reviewed, fix: lost }, { pull: open }),
    /^stopped fix The agent failed/,
  ],
  [
    "GitHub may not show the fix yet",
    aRun(at("fix")),
    facts({ ...reviewed, fix: justDone }, { pull: open, findings: found }),
    /^waiting fix$/,
  ],
  [
    "the fix ends",
    aRun(at("fix")),
    facts(
      { ...reviewed, fix: done },
      { pull: open, findings: { ...found, answered: true, unresolved: 2 } },
    ),
    /^ready fixed 2$/,
  ],
  [
    "14 days pass",
    aRun(at("fix")),
    facts({ fix: working }, { now: start + 14 * 86_400_000 + 1 }),
    /^stopped fix 14 days have passed/,
  ],
  [
    "the project is gone",
    aRun(),
    facts({}, { project: { gone: true, reason: "Hidden." } }),
    /^stopped code Hidden/,
  ],
  [
    "the project cannot be checked",
    aRun(),
    facts({}, { project: { gone: false, reason: "Git." } }),
    /^waiting code Git/,
  ],
];

for (const [name, run, given, expected] of cases)
  test("Decides when " + name, () => assert.match(said(run, given), expected));

const folder = (name: string) =>
  realpathSync(mkdtempSync(join(tmpdir(), "ducky-" + name + "-")));
const git = (cwd: string, ...args: string[]) =>
  execFileSync(
    "git",
    ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args],
    { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
  ).trim();

const taskId = "example/app#1";
const minute = 60_000;

const thread = (id: number, more: Partial<Thread> = {}): Thread => ({
  ...{ id, resolved: false, comments: 1, answered: false, robot: true },
  ...more,
});

// A project with three bots and a workflow. Its tools make real worktrees, and record
// what they are asked.
async function world(
  t: TestContext,
  settings: Partial<Workflow> = {},
  tool: OrchestratorId = "paseo",
) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const now = () => new Date().toISOString();
  const github = folder("github");
  git(github, "init", "-q", "-b", "main");
  git(github, "commit", "-q", "--allow-empty", "-m", "base");
  const root = folder("app");
  const ssh = join(folder("ssh"), "ssh");
  writeFileSync(ssh, `#!/bin/sh\nexec git-upload-pack "${github}"\n`);
  chmodSync(ssh, 0o755);
  git(root, "init", "-q", "-b", "main");
  git(root, "remote", "add", "origin", "git@github.com:example/app.git");
  git(root, "config", "core.sshCommand", ssh);
  git(root, "fetch", "-q", "origin");
  git(root, "remote", "set-head", "origin", "main");
  const trees = folder("trees");

  type Row = InventoryAgent & { tool: OrchestratorId };
  const state = {
    agents: [] as Row[],
    workspaces: [{ path: root, root, name: "Main", handle: "main" }],
    down: [] as OrchestratorId[],
    completed: true as boolean | Error,
    accounts: true,
    // Runs before a tool answers a start or a message.
    answer: undefined as (() => Promise<void>) | undefined,
    // Runs while a start or a message waits for its turn, as in Orca.
    queue: undefined as (() => Promise<unknown>) | undefined,
    pull: undefined as PR | undefined,
    pullState: "OPEN" as "OPEN" | "CLOSED" | "MERGED",
    githubDown: false,
    threads: [] as Thread[],
    inText: [] as string[],
    started: [] as LaunchInput[],
    sent: [] as { id: string; prompt: string }[],
    pushed: [] as Message[],
  };
  const online = <T>(value: T) => {
    if (state.githubDown) throw Error("private");
    return value;
  };
  const create = (id: OrchestratorId): Orchestrator => ({
    id,
    async inventory() {
      if (state.down.includes(id)) throw Error("private");
      return {
        projects: [{ root, name: "App", handle: "app", git: true }],
        workspaces: state.workspaces,
        agents: state.agents
          .filter((a) => a.tool === id)
          .map(({ tool: _, ...agent }) => agent),
        busy: [],
      };
    },
    accounts: async () => [
      { id: "codex", name: "Codex", usable: state.accounts },
    ],
    models: async () => [],
    createWorkspace: () => Promise.reject(Error()),
    launchIn: () => Promise.reject(Error()),
    // Only Orca makes a start wait for its turn.
    async launch(_, base, branch, input, ready) {
      await state.queue?.();
      if (id === "orca") await ready?.();
      state.started.push(input);
      const path = join(trees, input.requestId);
      git(root, "worktree", "add", "-q", "-b", branch, path, base);
      await state.answer?.();
      state.workspaces.push({ path, root, name: "New", handle: path });
      state.agents.push({
        ...{ id: "agent-" + input.requestId, tool: id, provider: "codex" },
        ...{ title: "Work", parsableTitle: "", status: "running" },
        ...{ updatedAt: now(), cwd: path, path, reusable: true, unread: false },
        launchId: input.requestId,
        account: "codex",
      });
      return {
        agentId: "agent-" + input.requestId,
        workspaceId: path,
        account: input.account,
      };
    },
    async send(agent, prompt, ready) {
      await state.queue?.();
      if (id === "orca") await ready();
      state.sent.push({ id: agent.id, prompt });
      await state.answer?.();
      set(agent.id, { status: "running" });
      return { account: "codex" };
    },
    worktrees: async () => [],
    removeWorktree: () => Promise.reject(Error()),
    answer: () => Promise.reject(Error()),
    async completed() {
      if (state.completed instanceof Error) throw state.completed;
      return state.completed;
    },
  });
  const set = (id: string, change: Partial<InventoryAgent>) =>
    Object.assign(
      state.agents.find((a) => a.id === id)!,
      {
        updatedAt: now(),
        ...change,
      },
    );
  const tasks = [1, 2, 3, 4].map((n) => ({
    ...{ id: "example/app#" + n, title: "Issue " + n, url: "" },
  }));
  const sources = async () => ({
    ...{ tasks: structuredClone(tasks), prs: [], issues: [], errors: {} },
  });
  const services: Services = {
    ...fakeServices,
    dbPath: join(folder("db"), "ducky.sqlite"),
    orchestrators: [create("paseo"), create("orca")],
    readOutcomes: (_, wanted) =>
      new Map(
        wanted.map((item) => {
          const { pull } = state;
          const mine = pull && [pull.branch, pull.number].includes(item);
          const known = state.githubDown
            ? Promise.reject(Error("private"))
            : Promise.resolve(
                mine
                  ? [
                      {
                        ...{ number: pull.number, url: pull.url },
                        ...{ state: state.pullState, isCrossRepository: false },
                      },
                    ]
                  : [],
              );
          known.catch(() => {});
          return [item, known];
        }),
      ),
    readOpenPR: async (_, number) =>
      online(
        state.pull?.number === number && state.pullState === "OPEN"
          ? structuredClone(state.pull)
          : undefined,
      ),
    readPRState: async () => online(state.pullState),
    readBranch: async (_, branch) =>
      online(
        state.pull?.branch === branch
          ? { pushed: true, prNumber: state.pull.number }
          : { pushed: false },
      ),
    readFindings: async () =>
      online({
        head: state.pull!.headRefOid!,
        threads: structuredClone(state.threads),
        inText: state.inText,
      }),
    readTaskDetail: async (id) => tasks.find((task) => task.id === id)!,
    readTaskPRs: async () => ({ prs: [], partial: false }),
    checkIssues: async () => {},
    readProjectSources: sources,
    readSources: sources,
    async sendPush(_, message) {
      state.pushed.push(message);
      return true;
    },
  };

  async function serve() {
    const { local, observe } = createDucky(
      services,
      "https://ducky.example.com",
    );
    local.listen(0, "127.0.0.1");
    t.after(() => local.close());
    await once(local, "listening");
    const address = local.address();
    assert.ok(address && typeof address === "object");
    const origin = "http://127.0.0.1:" + address.port;
    const read = async (): Promise<Snapshot> =>
      (await fetch(origin + "/api/snapshot")).json();
    const { csrf } = await read();
    return {
      observe,
      read,
      async post(path: string, body: unknown) {
        const response = await fetch(origin + "/api/" + path, {
          method: "POST",
          headers: {
            ...{ origin, "content-type": "application/json" },
            "x-ducky-token": csrf!,
          },
          body: JSON.stringify(body),
        });
        return { status: response.status, body: await response.json() };
      },
      async get(path: string) {
        const response = await fetch(origin + "/api/" + path);
        return { status: response.status, body: await response.json() };
      },
      async close() {
        local.closeAllConnections();
        local.close();
        await once(local, "close");
      },
    };
  }
  let ducky = await serve();
  const post = async (path: string, body: unknown) => {
    const answer = await ducky.post(path, body);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
  };
  await post("selection", { ids: [root], listed: [root] });
  await post("projects", {
    ...{ sourceId: root, workspaceId: root, tasks: { tracker: "github" } },
  });
  const [project] = (await ducky.read()).projects!;
  const bot = (n: number, job: Bot["job"]): Bot => ({
    ...{ id: uuid(n), sourceId: root, name: "Bot " + n, picture: "cat", job },
    settings: { orchestrator: tool, account: "codex", provider: "codex" },
    ...{ instructions: "Be brief.", comments: job === "reviewer" },
  });
  const bots = [bot(1, "auto"), bot(2, "reviewer"), bot(3, "review-fixer")];
  await post("bots", { type: "save", bots });
  const workflow: Workflow = {
    ...firstWorkflow(root),
    ...{ on: true, review: uuid(2) },
    ...settings,
  };
  await post("workflows", { type: "save", workflow });
  // Reported agents are only news after a first look.
  await ducky.observe();

  const w = {
    ...{ state, set, tool, github, root, project, bots, workflow },
    dbPath: services.dbPath!,
    pass: (minutes: number) => t.mock.timers.tick(minutes * minute),
    observe: () => ducky.observe(),
    read: () => ducky.read(),
    post: (path: string, body: unknown) => ducky.post(path, body),
    get: (path: string) => ducky.get(path),
    async restart(during = () => {}) {
      await ducky.close();
      during();
      ducky = await serve();
    },
    // What the form sends for what it shows.
    approved(more: Partial<LaunchRequest> = {}): ApprovedLaunch {
      const request: LaunchRequest = {
        ...{ requestId: crypto.randomUUID(), orchestrator: tool, taskId },
        ...{ projectId: project.id, profile: "auto", provider: "codex" },
        ...{ account: "codex", instructions: "" },
        bot: { id: uuid(1), instructions: "Be brief." },
        ...more,
      };
      const ids = {
        open: crypto.randomUUID(),
        review: crypto.randomUUID(),
        fix: crypto.randomUUID(),
      };
      return {
        ...request,
        prompt: launchPrompt(request, {
          ...{ agents: [], issues: [], errors: {}, tasks, prs: [] },
          projects: [project],
        }),
        workflow: stepsAfter(request, {
          ...{ workflow, bots, project, base: "main", ids },
          comments: { account: "sample-owner", audience: "public" },
        }),
      };
    },
    async launch(
      request: ApprovedLaunch = w.approved(),
    ): Promise<ApprovedLaunch> {
      await post("launch", request);
      return request;
    },
    agent: (requestId: string) => "agent-" + requestId,
    // The agent ends, some minutes after it began.
    end(id: string, change: Partial<InventoryAgent> = {}) {
      this.pass(1);
      set(id, { status: "done", unread: true, ...change });
    },
    // The agent of a launch leaves a commit in its worktree, and ends.
    write({ requestId }: ApprovedLaunch) {
      const path = join(trees, requestId);
      git(path, "commit", "-q", "--allow-empty", "-m", "Work " + requestId);
      this.end(this.agent(requestId));
    },
    openPull({ requestId }: ApprovedLaunch, more: Partial<PR> = {}) {
      const branch = launchBranch(requestId);
      git(root, "update-ref", "refs/remotes/origin/" + branch, branch);
      state.pull = {
        ...{ number: 7, title: "Change", branch, baseRefName: "main" },
        url: "https://github.com/example/app/pull/7",
        headRefOid: git(root, "rev-parse", branch),
        ...{ isCrossRepository: false, review: "unknown", draft: false },
        ...more,
      };
    },
    async run(id?: string) {
      const { runs } = (await ducky.read()).workflows!;
      return id ? runs.find((r) => r.id === id)! : runs[0];
    },
    async at() {
      const { state } = await this.run();
      return state.kind === "ready"
        ? state.kind
        : state.kind + " " + state.step;
    },
    news: async () =>
      (await ducky.read())
        .activity!.map((a) => a.kind)
        .filter((kind) => !kind.startsWith("pr-") && kind !== "task-added")
        .reverse(),
    sql(command: string, ...values: string[]) {
      const db = new DatabaseSync(services.dbPath!);
      db.prepare(command).run(...values);
      db.close();
    },
    // Until the review runs.
    async reviewing() {
      const request = await this.launch();
      this.write(request);
      await ducky.observe();
      if (request.workflow!.open) this.end(this.agent(request.requestId));
      this.openPull(request);
      await ducky.observe();
      assert.equal(state.started.length, 2);
      return request;
    },
  };
  return w;
}

type World = Awaited<ReturnType<typeof world>>;

const automatic = { openPR: true };

const reasonOf = async (w: World, id?: string) => {
  const { state } = await w.run(id);
  assert.ok(state.kind === "stopped", JSON.stringify(state));
  assert.ok(state.at);
  return state.reason;
};

const noteOf = async (w: World) => {
  const { state } = await w.run();
  assert.ok(state.kind === "waiting", JSON.stringify(state));
  return state.note ?? "";
};

for (const tool of ["paseo", "orca"] as const)
  test(`A task goes from its code to a fixed pull request in ${tool}, with one notification`, async (t) => {
    const w = await world(t, automatic, tool);
    const request = await w.launch();
    const { open, review, fix } = request.workflow!;
    const author = w.agent(request.requestId);
    await w.observe();
    assert.equal(await w.at(), "waiting code");
    w.write(request);
    await w.observe();
    await w.observe();
    assert.deepEqual(w.state.sent, [{ id: author, prompt: open!.prompt }]);
    assert.equal(await w.at(), "waiting open");

    w.end(author);
    w.openPull(request);
    w.state.threads = [thread(502), thread(501)];
    await w.observe();
    await w.observe();
    assert.equal(w.state.started.length, 2);
    const reviewer = w.state.started[1];
    assert.equal(reviewer.requestId, review!.requestId);
    assert.match(reviewer.prompt, /pull\/7 at [a-f0-9]{40}/);
    assert.match(reviewer.prompt, new RegExp(w.state.pull!.headRefOid!));
    assert.doesNotMatch(reviewer.prompt, /<number|<commit/);
    const run = await w.run();
    assert.deepEqual(run.pull, { number: 7, url: w.state.pull!.url });
    assert.equal("next" in run, false);
    const waits = (await w.read()).agents.find((a) => a.id === author)!;
    assert.equal(waits.progress!.kind, "followed");

    w.end(w.agent(review!.requestId));
    w.pass(3);
    await w.observe();
    await w.observe();
    assert.equal(w.state.sent.length, 2);
    assert.equal(w.state.sent[1].id, author);
    assert.match(w.state.sent[1].prompt, /these IDs: 501, 502\./);
    assert.equal(await w.at(), "waiting fix");
    // The fixer pushes, and refuses one of them.
    w.state.pull!.headRefOid = "b".repeat(40);
    w.state.threads = [thread(501, { resolved: true }), thread(502)];
    w.end(author);
    await w.observe();
    assert.equal(await w.at(), "waiting fix");
    w.pass(3);
    await w.observe();
    const { state } = await w.run();
    assert.ok(state.kind === "ready");
    assert.deepEqual([state.open, state.fixed], [1, true]);
    await w.observe();
    assert.deepEqual(await w.news(), ["workflow-ready"]);
    // Nothing starts a second round.
    assert.equal(w.state.started.length + w.state.sent.length, 4);
    const { assignments } = await w.read();
    const of = (id: string) => assignments!.find((a) => a.requestId === id)!;
    assert.equal(of(fix!.requestId).workflow, request.requestId);
    assert.equal(of(review!.requestId).workflow, request.requestId);
    assert.equal(of(review!.requestId).planned, undefined);
    assert.equal(of(request.requestId).workflow, undefined);
  });

test("Without the option, the owner opens the pull request and the review starts", async (t) => {
  const w = await world(t);
  const request = await w.launch();
  w.write(request);
  await w.observe();
  const { state } = await w.run();
  assert.ok(state.kind === "waiting" && state.you);
  assert.equal(state.note, "Choose Open PR.");
  // Like any agent that finished.
  assert.deepEqual(await w.news(), ["agent-finished"]);
  assert.equal(w.state.sent.length, 0);

  const agent = (await w.read()).agents[0];
  const sent = await w.post("publish", {
    ...{ requestId: crypto.randomUUID(), agentId: agent.id, draft: true },
    updatedAt: agent.updatedAt,
    prompt: publishPrompt(agent.unsent!, true),
  });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  await w.observe();
  assert.equal((await w.run()).state.kind, "waiting");
  w.end(agent.id);
  w.openPull(request, { draft: true });
  await w.observe();
  assert.match(await noteOf(w), /draft/);
  assert.equal(w.state.started.length, 1);
  w.state.pull!.draft = false;
  await w.observe();
  assert.equal(w.state.started.length, 2);
});

test("A review without findings makes the task ready", async (t) => {
  const w = await world(t, automatic);
  const { workflow } = await w.reviewing();
  w.end(w.agent(workflow!.review!.requestId));
  w.pass(3);
  await w.observe();
  const { state } = await w.run();
  assert.ok(state.kind === "ready");
  assert.deepEqual([state.open, state.note], [0, undefined]);
});

test("Findings in the text of the review are never called none", async (t) => {
  const w = await world(t, automatic);
  const { workflow } = await w.reviewing();
  w.state.inText = [w.state.pull!.headRefOid!];
  w.end(w.agent(workflow!.review!.requestId));
  w.pass(3);
  await w.observe();
  const { state } = await w.run();
  assert.ok(state.kind === "ready" && state.open === undefined);
  assert.match(state.note!, /findings in its text/);
});

test("A bot that fixes reviews gets the findings in a new worktree, once", async (t) => {
  const w = await world(t, { ...automatic, fix: uuid(3) });
  const { workflow } = await w.reviewing();
  w.state.threads = [thread(501)];
  w.end(w.agent(workflow!.review!.requestId));
  await w.observe();
  await w.observe();
  assert.equal(w.state.started.length, 3);
  assert.equal(w.state.started[2].requestId, workflow!.fix!.requestId);
  assert.equal(w.state.sent.length, 1);
  w.end(w.agent(workflow!.fix!.requestId));
  w.state.threads = [thread(501, { resolved: true })];
  w.pass(3);
  await w.observe();
  const { state } = await w.run();
  assert.ok(state.kind === "ready");
  assert.deepEqual([state.open, state.fixed], [0, true]);
});

test("An empty trigger starts nothing", async (t) => {
  const w = await world(t, { ...automatic, review: undefined });
  const request = await w.launch();
  assert.deepEqual(Object.keys(request.workflow!).length, 3);
  w.write(request);
  await w.observe();
  w.end(w.agent(request.requestId));
  w.openPull(request);
  await w.observe();
  assert.equal(await w.at(), "ready");
  assert.equal(w.state.started.length, 1);
});

test("A reviewer without comments leaves its answer to the owner", async (t) => {
  const w = await world(t, automatic);
  w.bots[1].comments = false;
  await w.post("bots", { type: "save", bots: [w.bots[1]] });
  const { workflow } = await w.reviewing();
  assert.equal(workflow!.fix, undefined);
  w.end(w.agent(workflow!.review!.requestId));
  await w.observe();
  const { state } = await w.run();
  assert.ok(state.kind === "ready" && state.open === undefined);
  assert.match(state.note!, /answer of its agent/);
});

const review = ({ workflow }: ApprovedLaunch) =>
  "agent-" + workflow!.review!.requestId;

const stops: [string, RegExp, (w: World, r: ApprovedLaunch) => unknown][] = [
  [
    "someone else pushes",
    /new commits/,
    (w) => (w.state.pull!.headRefOid = "b".repeat(40)),
  ],
  [
    "the pull request is closed",
    /#7 was closed/,
    (w) => (w.state.pullState = "CLOSED"),
  ],
  [
    "the reviewer fails",
    /agent failed/,
    (w, r) => w.end(review(r), { status: "failed" }),
  ],
  [
    "the reviewer is stopped",
    /was stopped/,
    (w, r) => {
      w.end(review(r), { status: "idle" });
      w.state.completed = false;
      w.pass(2);
    },
  ],
  [
    "the reviewer is gone",
    /no longer in Paseo/,
    (w, r) => {
      w.state.agents = w.state.agents.filter((a) => a.id !== review(r));
      w.pass(6);
    },
  ],
  ["14 days pass", /14 days/, (w) => w.pass(15 * 24 * 60)],
  [
    "the project is hidden",
    /unavailable/,
    (w) => w.post("selection", { ids: [], listed: [w.root] }),
  ],
  [
    "the account of the next step is gone",
    /account/,
    (w, r) => {
      w.sql(
        "UPDATE workflowRuns SET record=json_set(record,'$.next.fix.account','gone')",
      );
      w.state.threads = [thread(501)];
      w.end(review(r));
    },
  ],
];

for (const [name, reason, change] of stops)
  test(`The workflow stops and says why when ${name}`, async (t) => {
    const w = await world(t, { ...automatic, fix: uuid(3) });
    const request = await w.reviewing();
    await change(w, request);
    await w.observe();
    if (name.includes("hidden"))
      await w.post("selection", { ids: [w.root], listed: [w.root] });
    assert.match(await reasonOf(w), reason);
    // It does not go on later either.
    w.state.completed = true;
    w.state.pullState = "OPEN";
    await w.observe();
    assert.match(await reasonOf(w), reason);
    assert.equal(w.state.started.length, 2);
    assert.deepEqual(
      (await w.news()).filter((kind) => kind !== "agent-finished"),
      ["workflow-stopped"],
    );
  });

test("A merge by the owner ends the workflow without a notification", async (t) => {
  const w = await world(t, automatic);
  await w.reviewing();
  w.state.pullState = "MERGED";
  await w.observe();
  assert.equal((await w.run()).dismissed, true);
  assert.deepEqual(await w.news(), []);
});

test("A task that was ready needs nobody after its merge", async (t) => {
  const w = await world(t, automatic);
  const { workflow } = await w.reviewing();
  w.end(w.agent(workflow!.review!.requestId));
  w.pass(3);
  await w.observe();
  assert.equal((await w.run()).dismissed, undefined);
  w.state.pullState = "MERGED";
  await w.observe();
  const { dismissed, state } = await w.run();
  assert.deepEqual([dismissed, state.kind], [true, "ready"]);
});

test("What does not answer makes the workflow wait and say so", async (t) => {
  const w = await world(t, automatic);
  const request = await w.launch();
  w.write(request);
  // The message needs every tool.
  w.state.down = ["orca"];
  await w.observe();
  assert.match(await noteOf(w), /Orca/);
  w.state.down = ["paseo"];
  await w.observe();
  assert.match(await noteOf(w), /Paseo/);
  w.state.down = [];
  w.state.githubDown = true;
  await w.observe();
  assert.match(await noteOf(w), /GitHub/);
  assert.equal(w.state.sent.length, 0);
  w.state.githubDown = false;
  await w.observe();
  assert.equal(w.state.sent.length, 1);

  w.end(w.agent(request.requestId));
  w.openPull(request);
  w.state.queue = () =>
    Promise.reject(new NotStarted("Orca is busy. Try again.", true));
  await w.observe();
  assert.match(await noteOf(w), /Orca is busy/);
  w.state.queue = undefined;
  await w.observe();
  w.state.threads = [thread(501)];
  w.end(w.agent(request.workflow!.review!.requestId));
  w.state.down = ["orca"];
  await w.observe();
  assert.match(await noteOf(w), /Orca/);
  assert.equal(w.state.sent.length, 1);
  w.state.down = [];
  await w.observe();
  assert.equal(w.state.sent.length, 2);
});

test("GitHub that fails during a check never stops the workflow", async (t) => {
  for (const at of ["open", "fix"] as const) {
    const w = await world(t, automatic, "orca");
    const request = at === "fix" ? await w.reviewing() : await w.launch();
    if (at === "open") w.write(request);
    else {
      w.state.threads = [thread(501)];
      w.end(review(request));
    }
    const before = w.state.sent.length;
    // The message waits for its turn, and everything is checked again.
    w.state.queue = async () => {
      w.state.githubDown = true;
    };
    await w.observe();
    assert.equal(w.state.sent.length, before, at);
    assert.equal(await w.at(), "waiting " + at);
    assert.ok(await noteOf(w));
    w.state.queue = undefined;
    w.state.githubDown = false;
    await w.observe();
    assert.equal(w.state.sent.length, before + 1, at);
    t.mock.timers.reset();
  }
});

test("A message that opened nothing asks the owner, and goes on after an answer", async (t) => {
  const w = await world(t, automatic);
  const request = await w.launch();
  const author = w.agent(request.requestId);
  w.write(request);
  await w.observe();
  w.end(author);
  await w.observe();
  assert.deepEqual(await w.news(), []);
  w.pass(3);
  await w.observe();
  assert.match(await noteOf(w), /opened no pull request/);
  assert.deepEqual(await w.news(), ["agent-finished"]);
  // The owner answers in the tool.
  w.set(author, { status: "running" });
  await w.observe();
  assert.equal(await noteOf(w), "");
  w.end(author);
  w.openPull(request);
  await w.observe();
  assert.equal(w.state.started.length, 2);
  assert.equal(w.state.sent.length, 1);
});

test("The pause of planned starts holds every step", async (t) => {
  const w = await world(t, automatic);
  const request = await w.launch();
  w.write(request);
  await w.post("plans", { type: "pause", paused: true });
  await w.observe();
  assert.match(await noteOf(w), /paused in Settings/);
  assert.equal(w.state.sent.length, 0);
  await w.post("plans", { type: "pause", paused: false });
  await w.observe();
  assert.equal(w.state.sent.length, 1);
});

test("A pause or a stop while a step waits for its turn prevents it", async (t) => {
  for (const act of ["pause", "stop"] as const) {
    const w = await world(t, automatic, "orca");
    const request = await w.launch();
    w.write(request);
    w.state.queue = async () => {
      const answer = await (act === "pause"
        ? w.post("plans", { type: "pause", paused: true })
        : w.post("workflows", { type: "stop", id: request.requestId }));
      assert.equal(answer.status, 200);
    };
    await w.observe();
    assert.equal(w.state.sent.length, 0);
    assert.equal(
      await w.at(),
      act === "pause" ? "waiting open" : "stopped code",
    );
    t.mock.timers.reset();
  }
});

test("Three agents run without a click, planned ones and messages included", async (t) => {
  const w = await world(t, automatic);
  // One message and one review of two tasks.
  await w.reviewing();
  const second = await w.launch(w.approved({ taskId: "example/app#2" }));
  w.write(second);
  await w.observe();
  assert.equal(w.state.sent.length, 2);
  // Two planned agents want the last place.
  w.state.agents.push({
    ...w.state.agents[0],
    ...{ id: "before", launchId: undefined, path: w.root, cwd: w.root },
    status: "running",
  });
  for (const taskId of ["example/app#3", "example/app#4"]) {
    const { workflow: _, ...request } = w.approved({ taskId });
    const planned = await w.post("plans", {
      ...{ type: "create", request },
      condition: { type: "agent", id: "before" },
    });
    assert.equal(planned.status, 200, JSON.stringify(planned.body));
  }
  w.end("before");
  await w.observe();
  assert.equal(w.state.started.length, 4);
  // The next step of the second task waits for a place too.
  w.end(w.agent(second.requestId));
  await w.observe();
  await w.observe();
  assert.equal(w.state.started.length, 5);
  const { plans } = await w.read();
  assert.deepEqual(plans!.list, []);
  const third = await w.launch(w.approved({ taskId: "example/app#2" }));
  w.write(third);
  await w.observe();
  const { state } = await w.run(third.requestId);
  assert.ok(state.kind === "waiting");
  assert.match(state.note!, /3 agents that Ducky started/);
});

test("A crash between a step and its answer never starts it again", async (t) => {
  for (const at of ["open", "review", "fix"] as const) {
    const w = await world(t, automatic);
    let request: ApprovedLaunch;
    if (at === "fix") {
      request = await w.reviewing();
      w.state.threads = [thread(501)];
      w.end(review(request));
    } else {
      request = await w.launch();
      w.write(request);
      if (at === "review") w.openPull(request);
    }
    const count = () => w.state.started.length + w.state.sent.length;
    const before = count();
    w.state.answer = () => Promise.reject(Error("private"));
    await w.observe();
    assert.equal(count(), before + 1, at);
    // What a process that is killed then leaves behind: the state from before.
    w.sql(
      "UPDATE workflowRuns SET record=json_set(record,'$.state',json(?))",
      JSON.stringify({ kind: "waiting", step: "code" }),
    );
    w.state.answer = undefined;
    await w.restart();
    await w.observe();
    await w.observe();
    assert.equal(count(), before + 1, at);
    assert.equal(await w.at(), "waiting " + at);
    w.pass(6);
    await w.observe();
    await w.observe();
    assert.match(await reasonOf(w), /not confirmed/);
    assert.equal(count(), before + 1, at);
    t.mock.timers.reset();
  }
});

test("An implementer whose start is never confirmed stops its workflow", async (t) => {
  const w = await world(t, automatic);
  w.state.answer = () => Promise.reject(Error("private"));
  await w.launch();
  await w.observe();
  assert.equal(await w.at(), "waiting code");
  w.pass(6);
  await w.observe();
  assert.match(await reasonOf(w), /not confirmed/);
});

test("A start that reached no agent leaves no workflow, and the earlier one goes on", async (t) => {
  const w = await world(t, automatic);
  const first = await w.launch();
  w.state.queue = () => Promise.reject(new NotStarted("Nothing was started."));
  const second = w.approved();
  assert.equal((await w.post("launch", second)).status, 409);
  assert.equal(await w.run(second.requestId), undefined);
  assert.equal((await w.run(first.requestId)).state.kind, "waiting");
  // The same request can work later, and takes the place of the earlier one.
  w.state.queue = undefined;
  await w.launch(second);
  assert.equal(await w.run(first.requestId), undefined);
  assert.equal((await w.run()).id, second.requestId);
  await w.observe();
  assert.deepEqual(await w.news(), []);
});

test("A restored database pauses the workflows and repeats no step", async (t) => {
  const w = await world(t, automatic);
  const request = await w.launch();
  w.write(request);
  w.openPull(request);
  backUp(w.dbPath, "before.sqlite");
  await w.observe();
  assert.equal(w.state.started.length, 2);
  await w.restart(() => restore(w.dbPath, "before.sqlite"));
  await w.observe();
  assert.match(await noteOf(w), /paused in Settings/);
  await w.post("plans", { type: "pause", paused: false });
  await w.observe();
  assert.match(await reasonOf(w), /already started/);
  assert.equal(w.state.started.length, 2);
});

test("After a restore, the owner asks for a pull request that Ducky may have asked for", async (t) => {
  const w = await world(t, automatic);
  const request = await w.launch();
  w.write(request);
  backUp(w.dbPath, "before.sqlite");
  await w.observe();
  assert.equal(w.state.sent.length, 1);
  // The agent opened nothing, so only the lost record could tell.
  w.end(w.agent(request.requestId));
  await w.restart(() => restore(w.dbPath, "before.sqlite"));
  await w.post("plans", { type: "pause", paused: false });
  await w.observe();
  await w.observe();
  assert.equal(w.state.sent.length, 1);
  assert.match(await noteOf(w), /Choose Open PR/);
  // The rest of the workflow goes on.
  w.openPull(request);
  await w.observe();
  assert.equal(await w.at(), "waiting review");
});

test("After a restore, the author never gets the findings twice", async (t) => {
  const w = await world(t, automatic);
  const request = await w.reviewing();
  backUp(w.dbPath, "before.sqlite");
  w.state.threads = [thread(501)];
  w.end(w.agent(request.workflow!.review!.requestId));
  await w.observe();
  assert.equal(w.state.sent.length, 2);
  // A check failed, so nothing on GitHub shows that it had them.
  w.end(w.agent(request.requestId));
  await w.restart(() => restore(w.dbPath, "before.sqlite"));
  await w.post("plans", { type: "pause", paused: false });
  w.pass(3);
  await w.observe();
  await w.observe();
  assert.equal(w.state.sent.length, 2);
  const { state } = await w.run();
  assert.ok(state.kind === "ready");
  assert.deepEqual([state.open, state.fixed], [1, undefined]);
});

test("Nothing is sent while another agent fixes the pull request", async (t) => {
  for (const fix of ["author", uuid(3)] as const) {
    const w = await world(t, { ...automatic, fix });
    const request = await w.reviewing();
    // As after a click on Address feedback.
    const requestId = crypto.randomUUID();
    const agentId = w.agent(requestId);
    const author = w.state.agents[0];
    w.state.agents.push({
      ...{ ...author, id: agentId, launchId: requestId, status: "running" },
      ...{ cwd: w.root, path: w.root },
    });
    const { assignments } = await w.read();
    const record = {
      ...assignments!.find((a) => a.prNumber),
      ...{ requestId, agentId, profile: "review-fixer", workflow: undefined },
      workspaceId: w.root,
    };
    w.sql(
      "INSERT INTO assignments VALUES (?,?,?,?)",
      ...[requestId, w.project.id, "x", JSON.stringify(record)],
    );
    w.state.threads = [thread(501)];
    w.end(w.agent(request.workflow!.review!.requestId));
    await w.observe();
    await w.observe();
    assert.match(await noteOf(w), /already fixing this pull request/);
    assert.equal(w.state.started.length + w.state.sent.length, 3);
    w.end(agentId);
    await w.observe();
    assert.equal(w.state.started.length + w.state.sent.length, 4);
    t.mock.timers.reset();
  }
});

test("Messages that go out together, or whose workflow stopped, keep their place", async (t) => {
  const w = await world(t, automatic);
  const requests = [];
  for (const n of [1, 2, 3, 4]) {
    const request = await w.launch(w.approved({ taskId: "example/app#" + n }));
    w.write(request);
    requests.push(request);
  }
  // Every tool takes some time to answer.
  w.state.answer = () => new Promise((done) => setTimeout(done, 300));
  await w.observe();
  assert.equal(w.state.sent.length, 3);
  const asked = w.state.sent[0].id;
  const first = requests.find((r) => w.agent(r.requestId) === asked)!;
  await w.post("workflows", { type: "stop", id: first.requestId });
  await w.observe();
  assert.equal(w.state.sent.length, 3);
  w.end(asked);
  await w.observe();
  assert.equal(w.state.sent.length, 4);
});

test("A push by hand before the pull request does not stop the workflow", async (t) => {
  const w = await world(t, automatic);
  const request = await w.launch();
  w.write(request);
  w.openPull(request);
  const { pull } = w.state;
  w.state.pull = undefined;
  await w.observe();
  assert.match(await noteOf(w), /no work to send/);
  assert.equal(w.state.sent.length, 0);
  // The agent may have done nothing, so the owner knows.
  assert.deepEqual(await w.news(), ["agent-finished"]);
  w.state.pull = pull;
  await w.observe();
  assert.equal(await w.at(), "waiting review");
});

test("Another agent in the worktree of the author holds the message", async (t) => {
  const w = await world(t, automatic, "orca");
  const request = await w.launch();
  w.write(request);
  const guest = { ...w.state.agents[0], id: "guest", launchId: undefined };
  w.state.agents.push({ ...guest, status: "running" });
  await w.observe();
  assert.match(await noteOf(w), /Another agent is working in this worktree/);
  w.state.agents.pop();
  await w.observe();
  assert.equal(w.state.sent.length, 1);
});

for (const [name, stop, back] of [
  [
    "GitHub",
    (w) => (w.state.githubDown = true),
    (w) => (w.state.githubDown = false),
  ],
  ["Paseo", (w) => w.state.down.push("paseo"), (w) => w.state.down.pop()],
  [
    "the tool's record",
    (w) => (w.state.completed = Error("private")),
    (w) => (w.state.completed = true),
  ],
] as [string, (w: World) => unknown, (w: World) => unknown][])
  test(`A workflow that waits for the owner still does while ${name} cannot be read`, async (t) => {
    const w = await world(t);
    const request = await w.launch();
    w.write(request);
    const you = async () => {
      const { state } = await w.run();
      return state.kind === "waiting" && state.you;
    };
    await w.observe();
    assert.match(await noteOf(w), /Choose Open PR/);
    for (const draft of [false, true]) {
      if (draft) w.openPull(request, { draft });
      await w.observe();
      assert.equal(await you(), true);
      stop(w);
      await w.observe();
      assert.equal(await you(), true);
      if (!draft) assert.match(await noteOf(w), /cannot/);
      back(w);
      await w.observe();
      assert.equal(await you(), true);
    }
    assert.match(await noteOf(w), /draft/);
    assert.deepEqual(await w.news(), ["agent-finished"]);
  });

test("A pause after no work to send still leaves the workflow to the owner", async (t) => {
  const w = await world(t, automatic);
  const request = await w.launch();
  w.write(request);
  w.openPull(request);
  w.state.pull = undefined;
  await w.observe();
  for (const paused of [true, false]) {
    await w.post("plans", { type: "pause", paused });
    await w.observe();
    const { state } = await w.run();
    assert.ok(state.kind === "waiting");
    assert.match(state.note!, paused ? /paused/ : /no work to send/);
    assert.equal(state.you, true);
  }
  assert.deepEqual(await w.news(), ["agent-finished"]);
});

test("An author archived before the message for the pull request stops the workflow", async (t) => {
  const w = await world(t, automatic);
  const request = await w.launch();
  await w.post("plans", { type: "pause", paused: true });
  w.write(request);
  await w.observe();
  assert.match(await noteOf(w), /paused/);
  w.pass(6);
  w.state.agents = [];
  await w.observe();
  await w.post("plans", { type: "pause", paused: false });
  await w.observe();
  assert.equal(await reasonOf(w), "Its agent is no longer in Paseo.");
  assert.equal(w.state.sent.length, 0);
});

test("An agent that ended can be archived", async (t) => {
  const w = await world(t, { fix: uuid(3) });
  const archive = (id: string) =>
    w.state.agents.splice(
      w.state.agents.findIndex((a) => a.id === id),
      1,
    );
  const request = await w.launch();
  w.write(request);
  w.openPull(request);
  w.pass(6);
  // Ducky never saw it at rest.
  archive(w.agent(request.requestId));
  await w.observe();
  assert.equal(await w.at(), "waiting review");
  const reviewer = w.agent(request.workflow!.review!.requestId);
  w.state.threads = [thread(501)];
  w.end(reviewer);
  await w.post("plans", { type: "pause", paused: true });
  await w.observe();
  w.pass(6);
  archive(reviewer);
  await w.observe();
  assert.match(await noteOf(w), /paused/);
  await w.post("plans", { type: "pause", paused: false });
  await w.observe();
  assert.equal(w.state.started.length, 3);
});

test("An update of Ducky that words a prompt in another way keeps the approved steps", async (t) => {
  const w = await world(t, { ...automatic, fix: "author" });
  const request = await w.launch();
  w.sql(
    "UPDATE workflowRuns SET record = replace(replace(record, 'Run the checks', 'Do the checks'), 'Review the diff', 'Check the diff')",
  );
  w.write(request);
  await w.observe();
  assert.match(w.state.sent[0].prompt, /Do the checks/);
  w.end(w.agent(request.requestId));
  w.openPull(request);
  await w.observe();
  assert.match(w.state.started[1].prompt, /^Check the diff/);
  w.state.threads = [thread(501)];
  w.end(w.agent(request.workflow!.review!.requestId));
  await w.observe();
  assert.match(w.state.sent[1].prompt, /Do the checks/);
  assert.equal(await w.at(), "waiting fix");
});

test("The owner stops a workflow, and its agent goes on", async (t) => {
  const w = await world(t, automatic);
  const request = await w.reviewing();
  const id = request.requestId;
  const act = async (type: string) =>
    (await w.post("workflows", { type, id })).status;
  assert.equal(await act("dismiss"), 409);
  assert.equal(await act("stop"), 200);
  assert.equal(await act("stop"), 200);
  assert.equal(await reasonOf(w), "You stopped it.");
  const agents = w.state.agents.map((a) => a.status);
  assert.deepEqual(agents, ["done", "running"]);
  w.state.threads = [thread(501)];
  await w.observe();
  assert.deepEqual(await w.news(), []);
  w.end(review(request));
  await w.observe();
  assert.equal(await w.at(), "stopped review");
  assert.equal(w.state.sent.length, 1);
  // Its result is for the owner now.
  assert.deepEqual(await w.news(), ["agent-finished"]);
  assert.equal(
    (await w.post("workflows", { type: "stop", id: uuid(99) })).status,
    404,
  );
});

test("The owner dismisses a workflow that stopped, and later work still shows", async (t) => {
  const w = await world(t, automatic);
  const request = await w.launch();
  const id = request.requestId;
  w.end(w.agent(id), { status: "failed" });
  await w.observe();
  assert.deepEqual(await w.news(), ["workflow-stopped"]);
  assert.equal((await w.post("workflows", { type: "stop", id })).status, 409);
  assert.equal(
    (await w.post("workflows", { type: "dismiss", id })).status,
    200,
  );
  await w.observe();
  assert.deepEqual(await w.news(), ["workflow-stopped"]);
  w.end(w.agent(id));
  await w.observe();
  assert.deepEqual(await w.news(), ["workflow-stopped", "agent-finished"]);
  const { agents } = await w.read();
  assert.equal(agents[0].progress!.kind, "unread");
});

test("A change of the workflow or of its bots applies to the next tasks only", async (t) => {
  const w = await world(t, automatic);
  const request = await w.launch();
  const late = w.approved({ taskId: "example/app#2" });
  await w.post("bots", { type: "delete", id: uuid(2) });
  const { workflows } = await w.read();
  // The trigger of the deleted bot is empty.
  assert.equal(workflows!.saved[0].review, undefined);
  assert.equal(workflows!.saved[0].fix, "author");
  const refused = await w.post("launch", late);
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /workflow changed/);
  await w.post("workflows", {
    type: "save",
    workflow: { ...workflows!.saved[0], on: false },
  });
  w.write(request);
  w.openPull(request);
  await w.observe();
  assert.equal(w.state.started.length, 2);
  assert.equal(w.state.started[1].prompt.includes("Be brief."), true);
});

test("A launch with steps that the owner did not see is refused", async (t) => {
  const w = await world(t, automatic);
  const good = w.approved();
  const { review, open } = good.workflow!;
  const forged: [object, number][] = [
    [
      { workflow: { ...good.workflow, review: { ...review, prompt: "Go." } } },
      409,
    ],
    [{ workflow: {} }, 409],
    [
      {
        workflow: {
          ...good.workflow,
          open: { ...open, requestId: good.requestId },
        },
      },
      409,
    ],
    [{ profile: "investigator", bot: undefined }, 400],
  ];
  for (const [change, status] of forged)
    assert.equal(
      (await w.post("launch", { ...good, ...change })).status,
      status,
    );
  await w.post("workflows", {
    ...{ type: "save", workflow: { ...w.workflow, on: false } },
  });
  assert.equal((await w.post("launch", good)).status, 409);
  assert.equal(w.state.started.length, 0);
  assert.deepEqual((await w.read()).workflows!.runs, []);
});

test("The form gets the default branch, with its latest commit if GitHub answers", async (t) => {
  const w = await world(t);
  const read = () => w.get(`projects/${w.project.id}/start`);
  const found = { status: 200, body: { base: "main" } };
  git(w.github, "commit", "-q", "--allow-empty", "-m", "Newer");
  assert.deepEqual(await read(), found);
  const latest = git(w.github, "rev-parse", "main");
  assert.equal(git(w.root, "rev-parse", "origin/main"), latest);
  git(w.root, "config", "core.sshCommand", "false");
  assert.deepEqual(await read(), found);
  const missing = {
    status: 409,
    body: { error: "Set origin/HEAD before launching a worktree." },
  };
  git(w.root, "update-ref", "-d", "refs/remotes/origin/main");
  assert.deepEqual(await read(), missing);
  git(w.root, "symbolic-ref", "--delete", "refs/remotes/origin/HEAD");
  assert.deepEqual(await read(), missing);
});

test("A trigger refuses a bot that does not fit or is not in the project", async (t) => {
  const w = await world(t);
  const save = (change: Partial<Workflow>) =>
    w.post("workflows", {
      type: "save",
      workflow: { ...w.workflow, ...change },
    });
  const wrong = await save({ review: uuid(3) });
  assert.equal(wrong.status, 409);
  assert.match(wrong.body.error, /A pull request opens.*Bot 3/);
  assert.equal((await save({ fix: uuid(77) })).status, 409);
  assert.equal((await save({ sourceId: "/elsewhere" })).status, 403);
  assert.equal((await w.post("workflows", { type: "save" })).status, 400);
  assert.equal((await save({ fix: uuid(3) })).status, 200);
  assert.equal((await w.read()).workflows!.saved[0].fix, uuid(3));
  const { base } = (await w.get(`projects/${w.project.id}/start`)).body;
  assert.equal(base, "main");
});

test("A pull request from another branch is never the one of the task", async (t) => {
  const w = await world(t);
  const request = await w.launch();
  w.write(request);
  w.openPull(request, { branch: "elsewhere" });
  await w.observe();
  assert.match(await noteOf(w), /Choose Open PR/);
  // The same branch name in a fork.
  w.openPull(request, { isCrossRepository: true });
  await w.observe();
  assert.match(await noteOf(w), /GitHub/);
  assert.equal(w.state.started.length, 1);
});

test("A planned implementer follows the workflow that the owner approved", async (t) => {
  const w = await world(t, automatic);
  const request = w.approved();
  w.state.agents.push({
    ...{ id: "before", tool: "paseo", provider: "codex", title: "Earlier" },
    ...{ parsableTitle: "", status: "running", reusable: false },
    ...{ updatedAt: new Date().toISOString(), cwd: w.root, path: w.root },
  });
  const created = await w.post("plans", {
    ...{ type: "create", request, condition: { type: "agent", id: "before" } },
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.deepEqual((await w.read()).workflows!.runs, []);
  // What the owner approved stays.
  await w.post("workflows", {
    ...{ type: "save", workflow: { ...w.workflow, on: false } },
  });
  w.end("before");
  await w.observe();
  assert.equal(w.state.started.length, 1);
  assert.equal((await w.run()).id, request.requestId);
  w.write(request);
  await w.observe();
  assert.deepEqual(
    w.state.sent.map((s) => s.prompt),
    [request.workflow!.open!.prompt],
  );
  assert.deepEqual(await w.news(), ["agent-finished", "plan-started"]);
});
