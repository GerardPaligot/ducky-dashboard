import { folder } from "../testing/folder.ts";
import { fakeServices, usualTools } from "./services.fixture.ts";
import { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { kindFor } from "../shared/schema/kinds.ts";
import { once } from "node:events";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type Findings, type Thread } from "../shared/findings.ts";
import { launchBranch, launchPrompt } from "../shared/launch.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { type Health, type HealthState } from "../shared/schema/health.ts";
import {
  type ApprovedLaunch,
  type LaunchModel,
  type LaunchRequest,
} from "../shared/schema/launch.ts";
import { type LimitRequest } from "../shared/schema/limits.ts";
import { type ProfileId } from "../shared/schema/profiles.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type ChangedFile } from "../shared/schema/rules.ts";
import { type Quota } from "../shared/schema/quotas.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { type TaskSource } from "../shared/schema/tasks.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { historyOf, pageOf, wholeRun } from "./workflows-reads.fixture.ts";
import { type Workflow } from "../shared/schema/workflows.ts";
import { isOfDucky } from "../shared/talks.ts";
import { firstWorkflow } from "../shared/workflows-bots.ts";
import { stepsAfter, followedBy } from "../shared/workflows-steps.ts";
import {
  type Asking,
  type LaunchInput,
  type Orchestrator,
} from "./orchestrators/index.ts";
import { shortList } from "./glance.fixture.ts";
import {
  type Inventory,
  type InventoryAgent,
} from "./orchestrators/inventory.ts";
import { type Message } from "./push.ts";
import { memory } from "./repositories.fixture.ts";
import { reading } from "./keys.fixture.ts";
import { createDucky } from "./server.ts";
import { type Services } from "./services.ts";
import { type createGitHubLimits } from "../services/github/limits.ts";
import { type Pool } from "../services/github/points.ts";

export { approvedPart, unfilled } from "./unfilled.fixture.ts";

export const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

// Who does the final check. Only a workflow with that step has this bot.
export const lead = uuid(30);

export const taskId = "example/app#1";
export const minute = 60_000;

export const thread = (id: number, more: Partial<Thread> = {}): Thread => ({
  ...{ id, resolved: false, comments: 1, answered: false, robot: true },
  ...more,
});

// The default branch of the project, at a commit named by one letter.
export const mainAt = (
  letter: string,
  state: HealthState,
  more: Partial<Health> = {},
): Health => ({
  ...{ repository: "example/app", branch: "main", commit: letter.repeat(40) },
  url: `https://github.com/example/app/commit/${letter.repeat(40)}/checks`,
  ...{ readAt: new Date().toISOString(), state },
  ...more,
});

// What came into it an hour ago.
export const mergedBy = (mine: boolean, letter = "b") => ({
  ...{ commit: letter.repeat(40), title: "Rename the tabs", number: 3, mine },
  at: new Date(Date.now() - 60 * minute).toISOString(),
  url: "https://github.com/example/app/pull/3",
});

export const broken = (mine = true): HealthState => ({
  ...{ kind: "broken", since: mergedBy(mine), green: "a".repeat(40) },
  checks: [{ name: "Tests" }],
});

export const untested = (mine = true): HealthState => ({
  ...{ kind: "untested", since: mergedBy(mine), reason: "No minutes left." },
  rerun: true,
});

// Where the project of a world is, and what reads it. The fakes below stand for GitHub.
export type Home = {
  // Absent for a folder without an origin.
  remote?: string;
  tasks: (root: string) => TaskSource;
  idOf: (number: number) => string;
  reads: Partial<Services>;
  // The services that its project does not have.
  without?: { agents?: "none"; code?: "none" };
};

export const onGitHub: Home = {
  remote: "git@github.com:example/app.git",
  tasks: () => ({ tracker: "github" }),
  idOf: (number: number) => "example/app#" + number,
  reads: {},
};

// Each account is of somebody else, whom its ID names.
const codex = { id: "codex", name: "Codex", owner: "codex" };

// A project with its bots and a workflow. Its tools make worktrees, and record
// what they are asked.
export async function world(
  t: TestContext,
  settings: Partial<Workflow> = {},
  tool: OrchestratorId = "paseo",
  home: Home = onGitHub,
) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const now = () => new Date().toISOString();
  const github = folder("github");
  memory.init(github);
  memory.commit(github, "base");
  const clone = (name: string) => {
    const path = folder(name);
    memory.init(path, home.remote);
    if (home.remote === undefined) {
      memory.commit(path, "base");
      return path;
    }
    memory.connect(path, github);
    memory.fetch(path);
    memory.setDefault(path, "main");
    return path;
  };
  const root = clone("app");
  const trees = folder("trees");

  type Row = InventoryAgent & { tool: OrchestratorId };
  const state = {
    agents: [] as Row[],
    workspaces: [
      { path: root, root, name: "Main", handle: "main" },
    ] as (Inventory["workspaces"][number] & {
      // Absent when every tool knows it.
      only?: OrchestratorId;
    })[],
    // The other checkouts that the tools list.
    others: [] as string[],
    // The open pull requests of other people, which the pages do not show.
    openPulls: [] as PR[],
    down: [] as OrchestratorId[],
    // Where the form says that the bots review: in Ducky, or on GitHub without it.
    inDucky: undefined as { summary: boolean } | undefined,
    // These answer, but without the project.
    hiding: [] as OrchestratorId[],
    // Paseo has another project with the same name, so it cannot tell whose are the
    // workspaces.
    twin: false,
    // The default branch, as the page got it.
    base: "main",
    completed: true as boolean | Error,
    accounts: true,
    // The accounts of each tool beside "codex".
    otherAccounts: [] as string[],
    // What the tools list for each account. An empty list is a tool that is not ready.
    models: [] as LaunchModel[],
    // What the accounts used of their subscriptions. An error is a tool that is silent.
    quotas: {} as Partial<
      Record<OrchestratorId, Omit<Quota, "orchestrator">[] | Error>
    >,
    // Runs before a tool answers a start or a message.
    answer: undefined as (() => Promise<void>) | undefined,
    // Runs while a start or a message waits for its turn, as in Orca.
    queue: undefined as (() => Promise<unknown>) | undefined,
    // What the tools add to the branch that Ducky asks for, such as "-2".
    suffix: "",
    pull: undefined as PR | undefined,
    pullState: "OPEN" as "OPEN" | "CLOSED" | "MERGED",
    closedAt: undefined as string | undefined,
    // Whether the lists of GitHub hold the pull request.
    listed: false,
    // How many times Ducky asked GitHub about this pull request alone.
    reads: 0,
    githubDown: false,
    // The checks of the default branch. Absent for a project without CI.
    health: undefined as Health | undefined,
    // What the page knows of the rules from the reviews.
    lessons: undefined as Snapshot["lessons"],
    // Only this question of GitHub fails.
    healthDown: false,
    // The runs of GitHub Actions that Ducky started again, by their commit.
    reruns: [] as string[],
    // The tasks that are not in the lists any more.
    closed: [] as string[],
    threads: [] as Thread[],
    inText: [] as string[],
    // What else GitHub says with the comments, and how often Ducky asked for them.
    texts: [] as NonNullable<Findings["texts"]>,
    findingReads: 0,
    mergedAt: undefined as string | undefined,
    // The files that the pull request changes. GitHub can list less than it counts.
    files: [
      { path: "src/app.ts", status: "changed", lines: 10 },
    ] as ChangedFile[],
    fileCount: undefined as number | undefined,
    // Runs while Ducky reads the changed files, just before a merge.
    readingFiles: undefined as (() => Promise<unknown>) | undefined,
    // Whether the owner wrote everything in the task, and on the pull request. Nobody can
    // tell without an answer.
    own: { task: true, pull: true } as { task?: boolean; pull?: boolean },
    // Each merge that GitHub was asked for. What `mergePull` throws is a lost answer.
    merges: [] as { number: number; method: string; head: string }[],
    mergePull: undefined as (() => void) | undefined,
    started: [] as LaunchInput[],
    sent: [] as { id: string; prompt: string }[],
    // The conversations of the tasks that started, and what Ducky asked there since. They
    // are apart from the agents that work. The first turn of one ends at once.
    talks: [] as LaunchInput[],
    // A new conversation is at work, as a real one is on its first turn.
    slowTalks: false,
    asked: [] as { requestId: string; id: string; prompt: string }[],
    // Runs before a tool starts a conversation.
    opening: undefined as (() => void) | undefined,
    // The message that began the last turn of an agent, or nothing for a harness.
    askers: {} as Record<string, string | undefined>,
    // The last answer of each agent. Its tool cannot read the one of another agent.
    answers: {} as Record<string, string | Promise<string>>,
    // Whether the tools give only a part of an answer.
    cut: false,
    // What Paseo says about an agent that waits inside its turn: its question, or one that
    // Ducky cannot answer. A permission without an entry. An error is a tool that is silent.
    asking: {} as Record<string, Asking | "unreadable" | Error>,
    // How often Ducky asked for the agents, for what one waits and for how one ended.
    calls: { glance: 0, inventory: 0, asking: 0, completed: 0 },
    // The answers that Paseo took, and whether the agents go on after one.
    replies: [] as { id: string; asked: string; answers: string[] }[],
    deaf: false,
    // The name of each agent in its tool, and whether Orca refuses to give one.
    names: {} as Record<string, string>,
    nameless: false,
    // The agents whose last answer was read.
    answered: [] as string[],
    // The workspace and the path of each file that Orca was asked to show.
    opened: [] as string[][],
    pushed: [] as Message[],
  };
  const online = <T>(value: T) => {
    if (state.githubDown) throw Error("private");
    return value;
  };
  // The branches that got another name than the one that Ducky asked for.
  const renamed = new Map<string, string>();
  const started = (input: LaunchInput) => {
    if (isOfDucky(input.prompt)) state.opening?.();
    (isOfDucky(input.prompt) ? state.talks : state.started).push(input);
  };
  // A new agent, which starts at once.
  const work = (
    tool: OrchestratorId,
    path: string,
    branch: string,
    { account, name, prompt, requestId }: LaunchInput,
  ) => {
    const agentId = "agent-" + requestId;
    state.askers[agentId] = prompt;
    if (tool === "paseo") state.names[agentId] = name;
    state.agents.push({
      ...{ id: agentId, tool, provider: "codex", account: "codex" },
      ...{ title: "Work", parsableTitle: "" },
      status: isOfDucky(prompt) && !state.slowTalks ? "done" : "running",
      ...{ updatedAt: now(), cwd: path, path, reusable: true, unread: false },
      // Orca has no labels, so it knows the launch from the branch.
      launchId:
        tool === "orca"
          ? /^ducky\/(.{36})(-\d+)?$/.exec(branch)?.[1]
          : requestId,
    });
    return { agentId, account };
  };
  const create = (id: OrchestratorId): Orchestrator => ({
    id,
    glance: () => shortList(state, id),
    async inventory() {
      state.calls.inventory++;
      if (state.down.includes(id)) throw Error("private");
      const app = { root, name: "App", handle: "app", git: true };
      const none = { projects: [], workspaces: [], agents: [], busy: [] };
      if (state.hiding.includes(id)) return none;
      if (state.twin && id === "paseo")
        return {
          ...none,
          projects: [app, { ...app, root: github, handle: "other" }],
          ambiguous: state.workspaces.map((w) => w.path),
        };
      return {
        projects: [
          app,
          ...state.others.map((other) => ({
            ...{ root: other, name: "Other", handle: other, git: true },
          })),
        ],
        workspaces: state.workspaces.filter((w) => (w.only ?? id) === id),
        agents: state.agents
          .filter((a) => a.tool === id)
          .map(({ tool: _, ...agent }) => agent),
        // Paseo lists the folders of its agents at work here too.
        busy: state.agents
          .filter(
            (a) =>
              id === "paseo" &&
              a.tool === id &&
              ["running", "waiting"].includes(a.status),
          )
          .flatMap((a) =>
            [a.cwd, a.path].map((path) => ({ path, agentId: a.id })),
          ),
      };
    },
    tools: usualTools,
    accounts: async () => [
      { ...codex, usable: state.accounts },
      // As in the real tools, a name can be an email address.
      ...state.otherAccounts.map((other) => ({
        ...{ id: other, name: other + "@example.com", usable: true },
        owner: other,
      })),
    ],
    models: async () => structuredClone(state.models),
    async quotas() {
      const found = state.quotas[id] ?? [];
      if (found instanceof Error) throw found;
      return structuredClone(found);
    },
    createWorkspace: () => Promise.reject(Error()),
    async launchIn(handle, input, ready) {
      const path =
        state.workspaces.find((w) => w.handle === handle)?.path ?? handle;
      await state.queue?.();
      if (id === "orca") await ready();
      started(input);
      await state.answer?.();
      const branch = memory.branchOf(path);
      return work(id, path, branch, input);
    },
    ...(id === "orca" && {
      openFile: async (...asked: string[]) => {
        state.opened.push(asked);
      },
    }),
    // Only Orca makes a start wait for its turn.
    async launch({ root }, base, branch, input, ready) {
      await state.queue?.();
      if (id === "orca") await ready?.();
      started(input);
      const path = join(trees, input.requestId);
      const given = branch + state.suffix;
      renamed.set(branch, given);
      memory.addWorktree(root, path, { create: given, from: base });
      await state.answer?.();
      state.workspaces.push({ path, root, name: "New", handle: path });
      return { ...work(id, path, given, input), workspaceId: path };
    },
    async send(agent, prompt, ready) {
      await state.queue?.();
      if (id === "orca") await ready();
      const requestId = /^Message of Ducky ([\w-]{36})/.exec(prompt)?.[1];
      if (requestId) state.asked.push({ requestId, id: agent.id, prompt });
      else state.sent.push({ id: agent.id, prompt });
      state.askers[agent.id] = prompt;
      await state.answer?.();
      set(agent.id, { status: "running" });
      return { account: "codex" };
    },
    ...(id === "paseo" && {
      namesAtStart: true,
      async asking(agentId: string) {
        state.calls.asking++;
        const asks = state.asking[agentId];
        if (asks instanceof Error) throw asks;
        return structuredClone(asks);
      },
      async reply(agentId, asked, answers) {
        state.replies.push({
          ...{ id: agentId, asked, answers: Object.values(answers) },
        });
        await state.answer?.();
        if (state.deaf) return;
        delete state.asking[agentId];
        set(agentId, { status: "running" });
      },
    }),
    async rename(agentId, name) {
      if (state.nameless) throw Error("private");
      state.names[agentId] = name;
    },
    worktrees: async () => [],
    removeWorktree: () => Promise.reject(Error()),
    async answer(agentId) {
      state.answered.push(agentId);
      const text = await state.answers[agentId];
      if (text === undefined) throw Error("private");
      return { text, whole: !state.cut };
    },
    // As the real tools: Paseo knows how a turn began, and Orca only the last message.
    async asker(agentId) {
      const text = state.askers[agentId];
      return { text, ...(id === "paseo" && { sure: true }) };
    },
    async completed() {
      state.calls.completed++;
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
  const tasks = [1, 2, 3, 4, 5, 6].map((n) => ({
    ...{ id: home.idOf(n), title: "Issue " + n, url: "" },
  }));
  const sources = async () => ({
    ...{
      tasks: tasks.filter((task) => !state.closed.includes(task.id)),
      errors: {},
    },
    prs:
      state.listed && state.pull && state.pullState === "OPEN"
        ? [structuredClone(state.pull)]
        : [],
  });
  const services: Services = {
    ...fakeServices,
    dbPath: join(folder("db"), "ducky.sqlite"),
    orchestrators: [create("paseo"), create("orca")].map(reading),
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
                        title: pull.title,
                        ...{ state: state.pullState, isCrossRepository: false },
                        closedAt: state.closedAt,
                      },
                    ]
                  : [],
              );
          known.catch(() => {});
          return [item, known];
        }),
      ),
    readOpenPR: async (_, number) => {
      state.reads++;
      return online(
        state.pull?.number === number && state.pullState === "OPEN"
          ? structuredClone(state.pull)
          : undefined,
      );
    },
    readPRState: async () => online(state.pullState),
    readMergeFacts: async (_, number) => {
      const pull = online(state.pull)!;
      return {
        ...{ url: pull.url, number, title: pull.title, state: state.pullState },
        ...{ head: pull.headRefOid!, base: pull.baseRefName!, commits: 1 },
        files: state.fileCount ?? state.files.length,
        ...{ closes: [], first: undefined, methods: ["squash"] },
        deletesBranch: false,
      };
    },
    readChangedFiles: async () => {
      const files = online(structuredClone(state.files));
      await state.readingFiles?.();
      return files;
    },
    wroteTask: async () => state.own.task ?? Promise.reject(Error("private")),
    wrotePull: async () => state.own.pull ?? Promise.reject(Error("private")),
    async mergePull(_, number, method, head) {
      state.merges.push({ number, method, head });
      if (state.mergePull) return state.mergePull();
      state.pullState = "MERGED";
    },
    readBranch: async (_, branch) =>
      online(
        state.pull?.branch === branch
          ? { pushed: true, prNumber: state.pull.number }
          : { pushed: false },
      ),
    readFindings: async () => {
      state.findingReads++;
      return online({
        head: state.pull!.headRefOid!,
        threads: structuredClone(state.threads),
        inText: state.inText,
        texts: state.texts,
        pull: {
          ...{ state: state.pullState, mergedAt: state.mergedAt },
          ...{ type: "feat" as const, lines: 120, files: 3 },
          base: "b".repeat(40),
        },
      });
    },
    readTaskDetail: async (id) => online(tasks.find((task) => task.id === id)!),
    readTaskPRs: async () => ({ prs: [], partial: false }),
    readOpenPRs: async () => online(structuredClone(state.openPulls)),
    checkTasks: async () => ({}),
    readProjectSources: sources,
    readSources: async () => ({
      ...(await sources()),
      health:
        state.health && !state.githubDown && !state.healthDown
          ? [structuredClone(state.health)]
          : [],
    }),
    async readHealth() {
      if (state.healthDown) throw Error("private");
      return online(structuredClone(state.health));
    },
    async rerunChecks(_, commit) {
      state.reruns.push(commit);
    },
    async sendPush(_, message) {
      state.pushed.push(message);
      return true;
    },
    ...home.reads,
  };

  async function serve() {
    const { local, look, noted, observe, byMinute } = createDucky(
      services,
      "https://ducky.example.com",
    );
    local.listen(0, "127.0.0.1");
    t.after(() => local.close());
    await once(local, "listening");
    const address = local.address();
    assert.ok(address && typeof address === "object");
    const origin = "http://127.0.0.1:" + address.port;
    const read = (): Promise<Snapshot> => pageOf(origin);
    const { csrf } = await read();
    return {
      origin,
      csrf: csrf!,
      ...{ look, noted, observe, byMinute },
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
  await post("projects", {
    ...{ sourceId: root, workspaceId: root, tasks: home.tasks(root) },
    ...home.without,
  });
  const [project] = (await ducky.read()).projects!;
  const projects = [project];
  const bot = (n: number, use: ProfileId): Bot => ({
    ...{ id: uuid(n), sourceId: root, name: "Bot " + n, picture: "cat" },
    kind: kindFor(use),
    settings: { orchestrator: tool, account: "codex", provider: "codex" },
    ...{ instructions: "Be brief.", comments: use === "reviewer" },
  });
  const bots = [
    ...[bot(1, "auto"), bot(2, "reviewer"), bot(3, "review-fixer")],
    bot(4, "conflict-fixer"),
    // They review too, and the last one does not post.
    ...[bot(5, "reviewer"), { ...bot(6, "reviewer"), comments: false }],
    ...(settings.final ? [{ ...bot(30, "project-lead"), id: lead }] : []),
  ];
  await post("bots", { type: "save", bots });
  const workflow: Workflow = {
    ...firstWorkflow(root),
    ...{ on: true, review: [uuid(2)] },
    ...settings,
  };
  await post("workflows", { type: "save", workflow });
  // Reported agents are only news after a first look.
  await ducky.observe();

  const w = {
    ...{ state, set, tool, github, root, trees, project, bots, workflow },
    // What the forms know of the tasks.
    tasks,
    dbPath: services.dbPath!,
    // What a restart then uses.
    services,
    pass: (minutes: number) => t.mock.timers.tick(minutes * minute),
    // GitHub refuses every request for so long, or with `core` only the changed files.
    limited(minutes: number, pool: Pool = "graphql") {
      const until = Date.now() + minutes * minute;
      const refuse = (down: boolean) => {
        if (pool === "graphql") state.githubDown = down;
        else
          state.readingFiles = down
            ? () => Promise.reject(Error("private"))
            : undefined;
      };
      refuse(true);
      const { limits } = services.limits.all.get("github") as ReturnType<
        typeof createGitHubLimits
      >;
      limits.set(pool, { until, ends: until, wait: minute });
      t.after(() => limits.clear());
      return () => {
        w.pass(minutes);
        refuse(false);
      };
    },
    ...{ glances: () => ducky.look(), observe: () => ducky.observe() },
    ...{ noted: () => ducky.noted(), byMinute: () => ducky.byMinute() },
    read: () => ducky.read(),
    post: (path: string, body: unknown) => ducky.post(path, body),
    get: (path: string) => ducky.get(path),
    page: () => ({ origin: ducky.origin, csrf: ducky.csrf }),
    async restart(during = () => {}) {
      await ducky.close();
      during();
      ducky = await serve();
    },
    // What the form sends for what it shows.
    approved(
      more: Partial<LaunchRequest> = {},
      // Those that the owner keeps for this task.
      reviewers = workflow.review ?? [],
      byYou?: true,
    ): ApprovedLaunch {
      const request: LaunchRequest = {
        ...{ requestId: crypto.randomUUID(), orchestrator: tool },
        taskId: home.idOf(1),
        ...{ projectId: project.id, profile: "auto", provider: "codex" },
        ...{ account: "codex", instructions: "" },
        bot: { id: uuid(1), instructions: "Be brief." },
        ...more,
      };
      const ids = {
        commit: crypto.randomUUID(),
        open: crypto.randomUUID(),
        review: Object.fromEntries(
          reviewers.map((id) => [id, crypto.randomUUID()]),
        ),
        // Only a design with a reviewer of the architecture uses them.
        withDesign: reviewers,
        fix: crypto.randomUUID(),
        conflicts: [1, 2, 3].map(() => crypto.randomUUID()),
        final: { byYou },
      };
      return {
        ...request,
        prompt: launchPrompt(request, {
          ...{ agents: [], errors: {}, tasks, projects },
          prs: state.listed && state.pull ? [state.pull] : [],
          health: state.health && [state.health],
          lessons: state.lessons,
        }),
        workflow: stepsAfter(request, {
          ...{
            workflow: followedBy(project, [workflow]),
            bots,
            project,
            base: state.base,
            ids,
            local: state.inDucky,
            tasks,
          },
          comments: { account: "sample-owner", audience: "public" },
        }),
      };
    },
    // Another checkout of the repository, which has its own limits.
    async addProject() {
      const other = clone("other");
      state.others.push(other);
      state.workspaces.push({
        ...{ path: other, root: other, name: "Other", handle: other },
      });
      await post("projects", {
        ...{ sourceId: other, workspaceId: other },
        tasks: { tracker: "github" },
      });
      const added = (await ducky.read()).projects!.find(
        (p) => p.sourceId === other,
      )!;
      projects.push(added);
      return added;
    },
    // Plans an agent that starts once the agent `after` ended.
    async plan(
      after: string,
      request: ApprovedLaunch = { ...w.approved(), workflow: undefined },
      always?: string[],
    ) {
      if (!state.agents.some((a) => a.id === after))
        state.agents.push({
          ...{ id: after, tool, provider: "codex", title: "Earlier" },
          ...{ parsableTitle: "", status: "running", reusable: false },
          ...{ updatedAt: now(), cwd: root, path: root },
        });
      await post("plans", {
        ...{ type: "create", request, always },
        condition: { type: "agent", id: after },
      });
      return request;
    },
    // What the form sends to repair the default branch.
    repair: (more: Partial<LaunchRequest> = {}) =>
      w.approved({ taskId: undefined, repair: state.health!.commit, ...more }),
    async limit(request: LimitRequest) {
      await post("limits", request);
    },
    // Gives the workflow this many reviewers that post, in the place of the others.
    async hire(count: number, more: Partial<Bot> = {}) {
      const hired = Array.from({ length: count }, (_, i) => ({
        ...bot(i + 11, "reviewer"),
        ...more,
      }));
      bots.push(...hired);
      await post("bots", { type: "save", bots: hired });
      workflow.review = hired.map((b) => b.id);
      await post("limits", {
        ...{ type: "reviewers", sourceId: root },
        reviewers: Math.max(count, 6),
      });
      await post("workflows", { type: "save", workflow });
      return hired;
    },
    async launch(
      request: ApprovedLaunch = w.approved(),
    ): Promise<ApprovedLaunch> {
      await post("launch", request);
      return request;
    },
    // Also the one that got this message of Ducky.
    agent: (requestId: string) =>
      state.asked.find((a) => a.requestId === requestId)?.id ??
      "agent-" + requestId,
    // The owner writes in the conversation of a task, and its turn begins.
    talk(id = state.talks.at(-1)!.requestId, text = "Is it done?") {
      const agent = w.agent(id);
      state.askers[agent] = text;
      w.pass(1);
      set(agent, { status: "running" });
      return agent;
    },
    // The agent asks inside its turn, and waits there.
    asks(id: string, questions: string[], asked = "ask-1") {
      this.pass(1);
      state.asking[id] = { id: asked, questions, text: questions.join("\n") };
      set(id, { status: "waiting" });
    },
    // The agent ends, some minutes after it began.
    end(id: string, change: Partial<InventoryAgent> = {}) {
      this.pass(1);
      set(id, { status: "done", unread: true, ...change });
    },
    // The agent of a launch leaves a commit in its worktree, and ends.
    write({ requestId }: ApprovedLaunch) {
      const path = join(trees, requestId);
      memory.commit(path, "Work " + requestId);
      this.end(this.agent(requestId));
    },
    // One more task in the project, for its ID.
    addTask() {
      const n = tasks.length + 1;
      tasks.push({ id: "example/app#" + n, title: "Issue " + n, url: "" });
      return tasks.at(-1)!.id;
    },
    // The branch that its tool gave to a launch.
    branchOf({ requestId }: ApprovedLaunch) {
      const asked = launchBranch(requestId);
      return renamed.get(asked) ?? asked;
    },
    openPull(request: ApprovedLaunch, more: Partial<PR> = {}) {
      const branch = w.branchOf(request);
      const head = memory.id(root, branch);
      memory.setRef(root, "refs/remotes/origin/" + branch, head);
      state.pull = {
        ...{ number: 7, title: "Change", branch, baseRefName: "main" },
        url: "https://github.com/example/app/pull/7",
        headRefOid: head,
        ...{ isCrossRepository: false, review: "unknown", draft: false },
        ...more,
      };
    },
    // GitHub changes its answer about the pull request.
    pull(change: Partial<PR>) {
      Object.assign(state.pull!, change);
    },
    run: (id?: string) => wholeRun(ducky, id),
    history: (of: string) => historyOf(ducky, of),
    answers: async () => (await historyOf(ducky, project.id)).answers!,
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
    // Until the review runs, without the reviewers that a rule skips.
    async reviewing(more: Partial<PR> = {}, skipped = 0) {
      const request = await this.launch();
      this.write(request);
      await ducky.observe();
      if (request.workflow!.open) this.end(this.agent(request.requestId));
      this.openPull(request, more);
      await ducky.observe();
      assert.equal(
        state.started.length,
        1 + (request.workflow!.review ?? []).length - skipped,
      );
      return request;
    },
  };
  return w;
}

export type World = Awaited<ReturnType<typeof world>>;

export const guardian = uuid(50);

// Adds the bot that reviews the security to a project, and to its workflow.
export async function guarded(w: Pick<World, "bots" | "post" | "workflow">) {
  const bot: Bot = {
    ...{ ...w.bots[1], id: guardian, name: "Guardian", kind: "guardian" },
  };
  w.bots.push(bot);
  await w.post("bots", { type: "save", bots: [bot] });
  w.workflow.review = [...(w.workflow.review ?? []), guardian];
  const saved = await w.post("workflows", {
    ...{ type: "save", workflow: w.workflow },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
}

export const automatic = { openPR: true };

export const reasonOf = async (w: World, id?: string) => {
  const { state } = await w.run(id);
  assert.ok(state.kind === "stopped", JSON.stringify(state));
  assert.ok(state.at);
  return state.reason;
};

export const noteOf = async (w: World) => {
  const { state } = await w.run();
  assert.ok(state.kind === "waiting", JSON.stringify(state));
  return state.note ?? "";
};

export const review = ({ workflow }: ApprovedLaunch, place = 0) =>
  "agent-" + workflow!.review![place].requestId;

// What the owner starts from the pull request, without the workflow.
export async function byHand(
  w: World,
  profile: ProfileId,
  orchestrator: OrchestratorId = w.tool,
  more: Partial<LaunchRequest> = {},
) {
  const pull = w.state.pull!;
  const request: LaunchRequest = {
    ...{ requestId: crypto.randomUUID(), orchestrator },
    ...{ projectId: w.project.id, provider: "codex", account: "codex" },
    ...{ instructions: "", profile, prNumber: pull.number },
    ...{ revision: pull.headRefOid, ...more },
  };
  const prompt = launchPrompt(request, {
    ...{ agents: [], errors: {}, tasks: [], prs: [pull] },
    projects: [w.project],
    workflows: (await w.read()).workflows,
  });
  const answer = await w.post("launch", { ...request, prompt });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  return request;
}
