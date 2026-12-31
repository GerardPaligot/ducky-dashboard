// A small world in memory for the tests that follow the stories of a workflow: its clock, its
// stores, the code service, Git and the agent tool. It is one object that never changes in
// place, so a test keeps a situation and goes back to it. The engine that decides is the real
// one.
import crypto from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
import { type Thread } from "../shared/findings.ts";
import { launchBranch } from "../shared/launch.ts";
import { type Completion } from "../shared/schema/completions.ts";
import { type Design } from "../shared/schema/designs.ts";
import {
  type ApprovedLaunch,
  type Assignment,
  type LaunchRequest,
} from "../shared/schema/launch.ts";
import { type LocalFinding, type LocalReview } from "../shared/schema/local.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Publication } from "../shared/schema/publish.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { type Talk } from "../shared/schema/talks.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { showRun } from "../shared/workflows-runs.ts";
import { canShare, followedBy, stepsAfter } from "../shared/workflows-steps.ts";
import {
  commits,
  firstCommits,
  gitOf,
  grow,
  within,
  type Commits,
  diskOf,
} from "./forever-git.fixture.ts";
import {
  botsOf,
  clean,
  here,
  minute,
  onGitHub,
  projectId,
  root,
  tree,
  uuid,
  workflowOf,
  type Kind,
} from "./forever-team.fixture.ts";
import { catalogOf } from "./forever-catalog.fixture.ts";
import { otherComputer } from "./forever-away.fixture.ts";
import { type Asking } from "./orchestrators/index.ts";
import { nothingToSend } from "./publish.ts";
import { type Services } from "./services.ts";
import { createSlots } from "./slots.ts";
import { noteWaits } from "./overdue.ts";
import { type Stores } from "./storage/index.ts";
import { runChanges } from "./storage/workflows-changes.ts";
import { createTalks } from "./talks.ts";
import { type Outside } from "./workflows-starts.ts";
import { createWorkflows } from "./workflows.ts";
import { openPages } from "./storage/pages.ts";

// An agent as its tool knows it. `completed` is how its last turn ended, or null when nobody
// can tell.
export type Row = {
  id: string;
  launchId?: string;
  // The launch or message that it got last.
  job: string;
  talk?: true;
  status: "running" | "waiting" | "failed" | "done";
  updatedAt: string;
  completed: boolean | null;
  said: string;
  // What it asks inside its turn. Absent for a permission.
  asks?: Asking;
};

export type World = {
  kind: Kind;
  now: number;
  // How many IDs and commits were given.
  ids: number;
  run: Run;
  launches: Assignment[];
  publications: Publication[];
  agents: Row[];
  pull?: PR & { state: "OPEN" | "CLOSED" | "MERGED" };
  threads: Thread[];
  // The improvements in the text of the review, by the launch of its reviewer.
  improvements: string[];
  reviews: LocalReview[];
  findings: LocalFinding[];
  talks: Talk[];
  // The commits, with the last ones of the branch and of the default branch.
  commits: Commits;
  head: string;
  main: string;
  // The branch does not merge with the default branch.
  clash?: true;
  // The step before this one, when it started early.
  earlier?: "open" | "merged" | "changed" | "closed";
  outage?: "code" | "computer" | "tool" | "places" | "plugin" | "switch";
  // Since when the other computer answers again.
  backAt?: number;
  // Each merge that the code service was asked for.
  merges: string[];
  // What can never be right, whatever the story is.
  broken: string[];
  designs: Design[];
  completions: Completion[];
};

const start = Date.parse("2026-01-01T00:00:00.000Z");
export const runId = uuid(200);
const branch = launchBranch(runId);
const earlierId = uuid(300);
const url = "https://github.com/example/app/pull/7";

let world: World;
export const now = () => world;
// How often the world can still change before a crash. A test counts with it too.
let changesLeft = Infinity;
export const crashAfter = (changes = Infinity) => {
  changesLeft = changes;
};
export const load = (next: World) => {
  // Ducky is gone, so nothing that it still tries changes anything.
  if (changesLeft <= 0) throw Error("Ducky is gone.");
  changesLeft--;
  world = next;
};
export const changesBefore = () => changesLeft;
export const set = (more: Partial<World>) => load({ ...world, ...more });
export const at = () => new Date(world.now).toISOString();
export const pass = (minutes: number) =>
  set({ now: world.now + minutes * minute });

// The real clock and the real IDs would give another story each time.
const real = { Date: globalThis.Date, randomUUID: crypto.randomUUID };
class Clock extends real.Date {
  constructor(...value: [] | [string | number | Date]) {
    super(...((value.length ? value : [world.now]) as [number]));
  }
  static override now = () => world.now;
}

export const newId = () => {
  // Not a change that a crash can come before.
  world = { ...world, ids: world.ids + 1 };
  return uuid(1000 + world.ids);
};

export function openWorld() {
  globalThis.Date = Clock as DateConstructor;
  crypto.randomUUID = newId as typeof crypto.randomUUID;
  syncBuiltinESMExports();
}

export function closeWorld() {
  globalThis.Date = real.Date;
  crypto.randomUUID = real.randomUUID;
  syncBuiltinESMExports();
}

// What the engine asks for and the world does not have, so that nothing is answered by
// accident.
export const strict = <T>(name: string, has: object) =>
  new Proxy(has, {
    get(target, key) {
      if (key in target) return target[key as keyof typeof target];
      if (typeof key === "symbol" || ["then", "toJSON"].includes(key)) return;
      // The engine can take an error for a service that does not answer.
      const missing = `The world has no ${name}.${key}.`;
      set({ broken: [...world.broken, missing] });
      throw Error(missing);
    },
  }) as T;

const project = (): DuckyProject =>
  world.kind.local === "stays" ? here : onGitHub;
const codeDown = () => {
  if (world.outage === "code") throw Error("private");
};

export const other = otherComputer(() => world);

const replaceRun = ({ next, ...run }: Run) =>
  set({ run: { ...clean(run), next } as Run });

const earlierRun = (): Run => ({
  ...world.run,
  ...{ id: earlierId, taskId: "example/app#2", title: "Before" },
  ...{ early: undefined, checks: undefined, blocks: undefined },
  pull: { number: 6, url: url.replace("7", "6") },
  state: { kind: "waiting", step: "open", you: true },
});

const getRun = (id: string) =>
  id === runId
    ? world.run
    : id === earlierId && world.kind.early
      ? earlierRun()
      : undefined;

export const changes = runChanges({ get: getRun, replace: replaceRun });

const byId = <T extends { requestId: string }>(list: T[], id: string) =>
  list.find((r) => r.requestId === id);

const saveLaunch = (record: Assignment) =>
  set({
    launches: byId(world.launches, record.requestId)
      ? world.launches.map((l) =>
          l.requestId === record.requestId ? clean(record) : l,
        )
      : [...world.launches, clean(record)],
  });

const saveTalk = (id: string, more: Partial<Talk>) =>
  set({
    talks: world.talks.map((t) => (t.id === id ? clean({ ...t, ...more }) : t)),
  });

const nothing = () => [];
const lead = (on: unknown) =>
  on
    ? [{ sourceId: root, by: "lead" as const, since: start, guarded: [] }]
    : [];

export const stores = strict<Stores>("stores", {
  pages: openPages(),
  workflows: strict("workflows", {
    ...changes,
    run: getRun,
    runs: () => (world.run ? [world.run] : []),
    list: () => [workflowOf(world.kind)],
  }),
  projects: strict("projects", {
    list: () => [project()],
    all: () => [project()],
    enabled: () => new Set([root]),
    checkouts: other.checkouts,
    checkoutsOf: other.checkouts,
    assignment: (id: string) => byId(world.launches, id),
    assignments: () => world.launches,
    allAssignments: () => world.launches,
    messagesTo: (id: string) =>
      world.launches.filter((l) => l.existingAgentId === id),
    launchesOfRun: ({ id }: Run) =>
      world.launches.filter((l) => l.requestId === id || l.workflow === id),
    agentsOf: (ids: string[]) =>
      world.launches.filter((l) => ids.includes(l.requestId)),
    unattended: () => world.launches.filter((l) => l.planned || l.workflow),
    confirm: saveLaunch,
    publication: (id: string) => byId(world.publications, id),
    publications: () => world.publications,
    allPublications: () => world.publications,
    lastPublications: () => [...world.publications],
    preferredAccount: () => "codex",
    agentAccount: () => "codex",
    problemSince: () => undefined,
  }),
  bots: strict("bots", { list: () => botsOf(world.kind) }),
  // The project follows no team.
  team: strict("team", { followsOf: nothing }),
  checks: strict("checks", {
    merging: () =>
      lead(world.kind.final === "lead").map((m) => ({
        ...m,
        since: new Date(m.since).toISOString(),
      })),
    mergingOf: () =>
      world.kind.final === "lead"
        ? { by: "lead", since: new Date(start).toISOString(), guarded: [] }
        : { by: "you", guarded: [] },
    answering: () => lead(world.kind.answers),
    approving: nothing,
    saveKey: () => {},
  }),
  plans: strict("plans", {
    paused: () => world.outage === "switch",
    list: nothing,
    get: () => undefined,
  }),
  limits: strict("limits", {
    get: () => ({
      running: world.outage === "places" ? 0 : "none",
      ...{ account: 90, projects: [] },
    }),
  }),
  quotas: strict("quotas", { get: () => ({ accounts: [] }) }),
  roadmaps: strict("roadmaps", { list: nothing }),
  splits: strict("splits", { list: nothing, openOf: () => undefined }),
  lessons: strict("lessons", { list: nothing, get: () => undefined }),
  bugTests: strict("bugTests", { running: nothing }),
  // No bot asked for another name.
  branches: strict("branches", {
    list: nothing,
    of: () => undefined,
    saveKey: () => {},
  }),
  garden: strict("garden", {
    looks: { list: nothing, get: () => undefined },
  }),
  compass: strict("compass", {
    pathsOf: () => ({}),
    proposals: { get: () => undefined },
    tests: { list: nothing },
  }),
  merges: strict("merges", {
    lastAt: () => world.merges.at(-1),
    lastMethod: () => "squash",
    asked: () => set({ merges: [...world.merges, at()] }),
    rememberMethod: () => {},
  }),
  local: strict("local", {
    findings: () => world.findings,
    reviews: () => world.reviews,
    reports: nothing,
    reportDigest: () => undefined,
    // It only tells the final check more.
    proof: () => undefined,
    ask: (ids: string[]) =>
      set({
        findings: world.findings.map((f) =>
          ids.includes(f.id) ? { ...f, askedAt: at() } : f,
        ),
      }),
    replaced: (id: string) =>
      set({
        findings: world.findings.map((f) =>
          f.id === id ? { ...f, replacedAt: at() } : f,
        ),
      }),
    moveCommits: (_: string, moved: Map<string, string>) =>
      set({
        findings: world.findings.map((f) => ({
          ...f,
          commit: moved.get(f.commit) ?? f.commit,
        })),
      }),
  }),
  talks: strict("talks", {
    list: () => world.talks,
    last: (work: string) => world.talks.findLast((t) => t.work === work),
    add: (value: Talk) => set({ talks: [...world.talks, clean(value)] }),
    fail: (id: string, failed: string) => saveTalk(id, { failed }),
    remove: (id: string) =>
      set({ talks: world.talks.filter((t) => t.id !== id) }),
    saveKey: () => {},
  }),
  designs: strict("designs", {
    ofWork: (work: string) =>
      world.designs.findLast((d) => d.build.requestId === work),
    get: (id: string) => world.designs.find((d) => d.id === id),
    latest: () => world.designs,
    all: () => world.designs,
  }),
  completions: strict("completions", {
    get: (id: string) => world.completions.find((c) => c.id === id),
    list: () => world.completions,
    open: () => world.completions,
  }),
  written: strict("written", { finish: () => {} }),
});

export const catalog = () =>
  catalogOf(world, {
    ...{ disk, git, isAway: other.isAway, silent: other.silent },
    repository: project().repository,
  });

const disk = other.reached(diskOf([root, tree], strict));

const git = other.reached(
  gitOf(() => world, { branch, path: tree, root }, strict),
);

const pullNow = () => {
  codeDown();
  const { pull } = world;
  if (!pull) return;
  const { state: _, ...pr } = pull;
  return { ...pr, headRefOid: world.head, baseRefOid: world.main };
};

// The first commit of the branch changes one file, and a later one another.
export const changedFiles = () => {
  const main = within(world.commits, world.main);
  const own = [...within(world.commits, world.head)].filter(
    (id) => !main.has(id),
  );
  const names = world.kind.chooses && own.length > 1 ? ["app", "new"] : ["app"];
  return names.map((name) => ({
    ...{ path: `src/${name}.ts`, status: "changed" as const, lines: 10 },
  }));
};

const mergeFacts = async () => {
  codeDown();
  const { pull } = world;
  return {
    ...{ url, title: "Change", number: 7, state: pull!.state },
    ...{ head: world.head, base: "main", first: undefined, commits: 1 },
    ...{
      files: changedFiles().length,
      closes: [],
      methods: ["squash"],
      deletesBranch: true,
    },
  };
};

const earlierPull = () => ({
  ...{ number: 6, url: url.replace("7", "6"), title: "Before" },
  state: { open: "OPEN", changed: "OPEN", merged: "MERGED", closed: "CLOSED" }[
    world.earlier!
  ],
});

export const services = strict<Services>("services", {
  disk,
  git,
  computers: other.computers,
  unclear: undefined,
  limits: { held: () => undefined },
  ways: undefined,
  updates: undefined,
  compassNames: undefined,
  orchestrators: [
    strict("paseo", {
      id: "paseo",
      completed: async (id: string) => {
        other.ask();
        const { completed } = agentOf(id)!;
        if (completed === null) throw Error("private");
        return completed;
      },
      asking: async (id: string) => agentOf(id)!.asks,
      answer: async (id: string) => ({ text: agentOf(id)!.said, whole: true }),
    }),
  ],
  writtenTasks: nothing,
  wroteTask: async () => true,
  wrotePull: async () => true,
  readOutcomes: (_: string, items: (string | number)[]) =>
    new Map(
      items.map((item) => [
        item,
        (async () => {
          codeDown();
          return world.pull ? [world.pull] : [];
        })(),
      ]),
    ),
  readOpenPR: async (_: string, number: number) => {
    const pull = pullNow();
    if (number === 6) return undefined;
    return world.pull?.state === "OPEN" ? pull : undefined;
  },
  readPRState: async (of: string) => {
    codeDown();
    return of === url ? world.pull!.state : earlierPull().state;
  },
  readMergeFacts: mergeFacts,
  readMerge: async () => {
    codeDown();
    return { ...earlierPull(), base: "main", commit: world.main };
  },
  readFindings: async () => {
    codeDown();
    return {
      ...{ head: world.head, threads: world.threads },
      texts: world.improvements.map((launch, i) => ({
        ...{ id: String(i), review: i, at: at(), commit: world.head },
        ...{ launch, number: i + 1, kind: "improvement" as const },
      })),
    };
  },
  readChangedFiles: async () => {
    codeDown();
    return changedFiles();
  },
  readHealth: async () => {
    codeDown();
  },
  readBranch: async () => {
    codeDown();
    return { pushed: true };
  },
  settleMerge: () => {},
  // Everybody who writes a task here is in the project.
  whyClick: async () => {
    codeDown();
    return undefined;
  },
  whyRefused: () => undefined,
  mergePull: async () => {
    codeDown();
    if (world.kind.loses) throw Error("private");
    if (world.pull!.state === "MERGED")
      set({ broken: [...world.broken, "It was merged twice."] });
    set({ pull: { ...world.pull!, state: "MERGED" } });
  },
});

export const agentOf = (id?: string) => world.agents.find((a) => a.id === id);

export const setAgent = (id: string, more: Partial<Row>) =>
  set({
    agents: world.agents.map((a) =>
      a.id === id ? { ...a, updatedAt: at(), ...more } : a,
    ),
  });

const works = (row?: Row) =>
  !!row && ["running", "waiting"].includes(row.status);

const refused = (status: number, error: string) => ({
  ...{ status, body: { error } },
});

const twice = (requestId: string) => {
  if (!byId(world.launches, requestId) && !byId(world.publications, requestId))
    return;
  set({ broken: [...world.broken, "The same request started twice."] });
  return refused(409, "This launch ID was already used.");
};

// A message begins the next turn of an agent.
const tell = (id: string, job: string) =>
  setAgent(id, { job, status: "running", completed: false, asks: undefined });

// Stands for the tool. Like the real ones, both write the record before the agent gets
// anything, and read once more if the start still counts.
export const outside: Outside = {
  startAgent: async (...all) => {
    const [request, how] = [all[8] as ApprovedLaunch, all[9]!];
    const { existingAgentId, requestId } = request;
    const known = twice(requestId);
    if (known) return known;
    const target = agentOf(existingAgentId);
    const inTree = world.launches.some(
      (l) =>
        l.workspaceId === tree &&
        l.agentId !== existingAgentId &&
        works(agentOf(l.agentId)),
    );
    // What the author gets about the findings in Ducky.
    if (existingAgentId && how.local && !how.blocked) {
      const { broken } = world;
      if (inTree)
        set({
          broken: [
            ...broken,
            "The author got a message while a reviewer worked in its folder.",
          ],
        });
      if (works(target))
        set({
          broken: [...world.broken, "The author got two messages at once."],
        });
    }
    if (existingAgentId && (!target || (works(target) && !how.blocked?.reply)))
      return refused(
        502,
        "Select an idle project agent with a clean checkout.",
      );
    const held = how.gate?.();
    if (held) return refused(409, "Nothing was started. " + held);
    const { bot, profile, prNumber, revision, taskId } = request;
    if (other.isWrong(request))
      set({ broken: [...world.broken, "It started on the wrong computer."] });
    const record: Assignment = {
      ...{ requestId, projectId, taskId, profile, botId: bot?.id },
      ...{ orchestrator: "paseo", provider: "codex", prNumber, revision },
      computer: request.computer,
      ...{ existingAgentId, account: "codex", createdAt: at() },
      previousUpdate: how.blocked?.reply ? undefined : target?.updatedAt,
      ...{ status: "uncertain", workflow: how.workflow },
      planned: how.workflow ? undefined : how.planned,
      baseRevision: how.baseRevision,
      findings: how.sending?.map((id) => ({ id, comments: 1 })),
    };
    saveLaunch(record);
    how.fill?.(request.prompt);
    const agentId = existingAgentId ?? "agent-" + requestId;
    // As the real start, it shares the folder of the author only while that is free.
    const shares =
      !!how.local &&
      !existingAgentId &&
      canShare(request) &&
      !inTree &&
      revision === world.head;
    if (existingAgentId) tell(existingAgentId, requestId);
    else
      set({
        agents: [
          ...world.agents,
          {
            ...{
              id: agentId,
              launchId: requestId,
              job: requestId,
              said: "",
              completed: false,
            },
            ...{ status: "running", updatedAt: at() },
            ...(profile === "task-lead" && { talk: true }),
          },
        ],
      });
    const started: Assignment = {
      ...{ ...record, status: "started" },
      ...(!existingAgentId && {
        ...{ agentId, workspaceId: shares ? tree : root },
        ...(shares && { worktreeId: tree }),
      }),
    };
    saveLaunch(started);
    return {
      status: 200,
      body: { assignment: started, accountChanged: undefined },
    };
  },
  publish: async (...all) => {
    const [value, workflow] = [
      all[3] as { requestId: string; agentId: string },
      all[4]!,
    ];
    const { agentId, requestId } = value;
    const known = twice(requestId);
    if (known) return known;
    const target = agentOf(agentId);
    if (!target || works(target)) return refused(502, "This agent works.");
    if (!workflow.commits && world.head === world.main)
      return refused(409, nothingToSend);
    const held = workflow.gate();
    if (held) return refused(409, held);
    const record: Publication = {
      ...{ requestId, agentId, sourceId: root, taskId: world.run.taskId },
      ...{ status: "uncertain", createdAt: at() },
      previousUpdate: target.updatedAt,
    };
    const save = (sent: Publication) =>
      set({
        publications: [
          ...world.publications.filter((p) => p.requestId !== requestId),
          sent,
        ],
      });
    save(record);
    tell(agentId, requestId);
    const publication: Publication = { ...record, status: "started" };
    save(publication);
    return { status: 200, body: { publication, accountChanged: undefined } };
  },
};

export const overview = async () => {
  const pr = pullNow();
  return {
    ...{ agents: [], errors: {}, tasks: [] },
    prs: pr && world.pull!.state === "OPEN" ? [pr] : [],
    projects: [project()],
    bots: botsOf(world.kind),
    plans: { paused: world.outage === "switch" },
    workflows: {
      saved: [workflowOf(world.kind)],
      runs: world.run
        ? [showRun(world.run, (id) => !!byId(world.launches, id))]
        : [],
    },
  } as unknown as Snapshot;
};

const slots = createSlots(stores, ...other.plugin);
const talks = createTalks(stores);
export const linkedAgents = async () => {
  noteWaits({ confirm: saveLaunch }, world.launches, catalog(), world.now);
  return {} as never;
};

const readProject: Engine[6] = async () =>
  ({ data: await overview() }) as Awaited<ReturnType<Engine[6]>>;

// Another one after each check, as after a restart. So nothing can count on its memory.
type Engine = Parameters<typeof createWorkflows>;
export const createEngine = (
  own: {
    services?: Services;
    stores?: Stores;
    lastSeen?: Engine[10];
    designers?: Engine[11];
    does?: Outside;
  } = {},
) =>
  createWorkflows(
    ...([own.services ?? services, own.stores ?? stores] as const),
    ...([slots, linkedAgents, async () => catalog()] as const),
    ...([overview, readProject, () => "http://127.0.0.1:1"] as const),
    ...([() => {}, talks, own.lastSeen ?? (() => undefined)] as const),
    own.designers ?? {
      follow: async () => undefined,
      isWritten: () => true,
      leave: () => {},
    },
    own.does ?? outside,
  );

export const check = (engine = createEngine()) =>
  engine.tick(async () => catalog());

// The situation just after the owner started the task.
export function begin(kind: Kind) {
  const early = kind.early && {
    ...{ start: commits.earlier, depth: 1 },
    from: [
      {
        ...{ id: earlierId, taskId: "example/app#2", title: "Before" },
        commit: commits.earlier,
      },
    ],
  };
  world = { kind, now: start, ids: 0 } as World;
  const createdAt = at();
  const request: LaunchRequest = {
    ...{ requestId: runId, orchestrator: "paseo", projectId },
    ...{ taskId: "example/app#1", profile: "auto", provider: "codex" },
    ...{ account: "codex", instructions: "", computer: other.elsewhere() },
    bot: { id: uuid(1), instructions: "Be brief." },
  };
  const workflow = workflowOf(kind);
  const next = stepsAfter(request, {
    workflow: followedBy(project(), [workflow]),
    ...{ bots: botsOf(kind), project: project(), base: "main" },
    comments: { account: "sample-owner", audience: "public" },
    local: kind.local && { summary: false },
    ids: {
      ...{ commit: uuid(201), open: uuid(202), fix: uuid(203) },
      review: { [uuid(2)]: uuid(210), [uuid(5)]: uuid(211) },
      conflicts: [uuid(220), uuid(221), uuid(222)],
      final: {},
      update: !!kind.early,
    },
  });
  const run: Run = {
    ...{ id: runId, projectId, taskId: "example/app#1", title: "A task" },
    ...{ botId: uuid(1), createdAt, next, early },
    ...(kind.final && { talks: true as const }),
    ...(kind.rule && { rules: { [uuid(211)]: { lines: 100 } } }),
    chooses: kind.chooses && "lead",
    corrects: kind.improves ? "bugs" : "all",
    state: { kind: "waiting", step: "code" },
  };
  const { requestId, profile, taskId } = request;
  world = {
    ...{ kind, now: start, ids: 0, run: run },
    launches: [
      clean<Assignment>({
        ...{ requestId, projectId, taskId, profile, botId: uuid(1) },
        ...{ orchestrator: "paseo", provider: "codex", account: "codex" },
        ...{ status: "started", createdAt, agentId: "agent-" + runId },
        ...{ workspaceId: tree, computer: request.computer },
      }),
    ],
    agents: [
      {
        ...{
          id: "agent-" + runId,
          launchId: runId,
          job: runId,
          status: "running",
        },
        ...{ updatedAt: createdAt, completed: false, said: "" },
      },
    ],
    ...{ publications: [], threads: [], improvements: [], reviews: [] },
    ...{ findings: [], talks: [], merges: [], broken: [] },
    ...{ designs: [], completions: [] },
    ...firstCommits(!!kind.early),
    ...(kind.early && { earlier: "open" as const }),
  };
  replaceRun(run);
  return world;
}

// The branch gets another commit.
export const commit = (...more: string[]) => {
  const { commits, id } = grow(world, [world.head, ...more]);
  set({ commits, ids: world.ids + 1, head: id });
  return id;
};

export const openPull = (more: Partial<World["pull"]> = {}) =>
  set({
    pull: {
      ...{ number: 7, title: "Change", url, branch, state: "OPEN" },
      ...{ baseRefName: "main", intoDefault: true, isCrossRepository: false },
      ...{ review: "unknown", draft: false, unresolved: 0 },
      ...{ mine: true, mergeState: "allowed" },
      ...more,
    },
  });
