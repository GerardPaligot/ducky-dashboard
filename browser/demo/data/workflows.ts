import { type Thread } from "../../../shared/findings.ts";
import { worktreeReasons } from "../../../shared/launch.ts";
import { agentName } from "../../../shared/names.ts";
import { type Agent } from "../../../shared/schema/agents.ts";
import { type Bot } from "../../../shared/schema/bots.ts";
import { type Assignment } from "../../../shared/schema/launch.ts";
import { type ProfileId } from "../../../shared/schema/profiles.ts";
import {
  type DuckyProject,
  type SourceProject,
} from "../../../shared/schema/projects.ts";
import { type PR } from "../../../shared/schema/pulls.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { type Task } from "../../../shared/schema/tasks.ts";
import {
  type Result,
  type RunState,
  type ShownRun,
  type StepId,
  type Workflow,
} from "../../../shared/schema/workflows.ts";
import { firstLimits, noPlaceFor } from "../../../shared/limits.ts";
import { exceptDocumentation } from "../../../shared/rules.ts";
import { type MergedChanges } from "../../../shared/schema/rules.ts";
import { type Limits } from "../../../shared/schema/limits.ts";
import { ago, commitId } from "./basics.ts";
import { work } from "./folders.ts";
import { withReports } from "./reports.ts";
import { withServices } from "../../../shared/services.ts";

// A project whose bots continue the work of each other. Three of them were made
// before bots had a kind. Nothing here is in the other projects of the demo.
const repository = "example/recipes";

export const source: SourceProject = {
  orchestrators: ["paseo"],
  id: work + "/recipes",
  name: "Recipes",
  repository,
  workspaceCount: 1,
  workspaces: [{ id: "ws-6", name: "Main" }],
};

export const project: DuckyProject = withServices({
  id: "recipes",
  sourceId: source.id,
  workspaceId: "ws-6",
  workspaceName: "Main",
  tasks: { tracker: "github" },
  name: "recipes",
  repository,
});

const bot = (name: string, more: Partial<Bot>): Bot => ({
  id: crypto.randomUUID(),
  sourceId: source.id,
  name,
  picture: "bird",
  kind: "implementer",
  settings: { orchestrator: "paseo", account: "codex", provider: "codex" },
  instructions: "",
  comments: false,
  ...more,
});

const claude = {
  orchestrator: "paseo",
  account: "claude",
  provider: "claude",
} as const;

export const bots = [
  bot("Cook", {
    ...{ was: "auto", alike: true },
    instructions: "Keep each change small.",
  }),
  bot("Taster", {
    picture: "cat",
    kind: "reviewer",
    settings: claude,
    comments: true,
  }),
  bot("Stopwatch", {
    picture: "rabbit",
    kind: "reviewer",
    settings: claude,
    instructions: "Look only at what makes a page slow.",
    comments: true,
  }),
  bot("Quiet taster", { picture: "fish", kind: "reviewer", settings: claude }),
  bot("Mender", {
    picture: "snail",
    kind: "implementer",
    ...{ was: "review-fixer", alike: true },
  }),
  // Its account is signed out.
  bot("Swift", {
    picture: "panda",
    kind: "optimizer",
    settings: { ...claude, account: "claude-side" },
  }),
  bot("Sage", { picture: "turtle", kind: "architect", settings: claude }),
  bot("Critic", { picture: "dog", kind: "challenger", settings: claude }),
  bot("Inspector", {
    picture: "shell",
    kind: "architect",
    settings: claude,
    instructions: "The rules of the kitchen are in `docs/rules.md`.",
    comments: true,
  }),
  bot("Untangler", {
    picture: "fish",
    kind: "implementer",
    ...{ was: "conflict-fixer", alike: true },
  }),
];

export const writer = bots[0];
export const designer = bots.find((b) => b.name === "Sage")!;
export const challenger = bots.find((b) => b.name === "Critic")!;
export const reviewers = [bots[1], bots[2]];
const solver = bots.at(-1)!;

// The project has a lower limit than the Mac.
export const limits: Limits = {
  ...firstLimits,
  projects: [{ sourceId: source.id, running: 2, reviewers: 6 }],
};

// Two of its agents run, so another start waits.
const { by, note } = noPlaceFor(
  { sourceId: source.id },
  limits,
  [{ sourceId: source.id }, { sourceId: source.id }],
  [],
)!;

const none = { tasks: [], unchecked: 0 };

export const task = (
  number: number,
  title: string,
  more?: Partial<Task>,
): Task => ({
  id: repository + "#" + number,
  title,
  url: "",
  project: project.name,
  projects: [{ id: repository, name: project.name }],
  relations: { blockedBy: none, blocking: none },
  ...more,
});

export const link = (number: number) =>
  "https://github.com/" + repository + "/pull/" + number;

const improvedId = "10000000-0000-4000-8000-000000000010";

// Where each task of the workflow is.
const stages: {
  id: string;
  task: Task;
  pull: number;
  state: RunState;
  // Only once every step ended.
  result?: Result;
  // One for each reviewer, in their order. Absent when its review did not start.
  reviewed: Agent["status"][];
  // Why the second one does not work in the worktree of the pull request.
  apart?: string;
  // Why the second one did not start.
  skipped?: string;
  // Why it started without a design.
  undesigned?: string;
  // The agent that solves its conflicts, or did.
  solving?: Agent["status"];
}[] = [
  {
    id: "10000000-0000-4000-8000-000000000001",
    task: task(32, "Print a shopping list"),
    pull: 42,
    state: { kind: "waiting", step: "review" },
    reviewed: ["done", "running"],
  },
  {
    id: "10000000-0000-4000-8000-000000000002",
    task: task(33, "Convert cups to grams"),
    pull: 43,
    state: { kind: "ready", at: ago(12), open: 1, fixed: true },
    reviewed: ["done", "done"],
    apart: worktreeReasons.occupied,
  },
  {
    id: "10000000-0000-4000-8000-000000000003",
    task: task(34, "Keep the screen on while cooking"),
    pull: 44,
    state: {
      kind: "stopped",
      step: "review",
      reason: "Stopwatch: Choose a Claude account that is signed in.",
      at: ago(28),
    },
    reviewed: ["done"],
  },
  {
    id: "10000000-0000-4000-8000-000000000004",
    task: task(35, "Sort recipes by season"),
    pull: 45,
    state: { kind: "waiting", step: "conflicts" },
    result: { open: 0 },
    reviewed: ["done", "done"],
    solving: "running",
  },
  {
    id: "10000000-0000-4000-8000-000000000005",
    task: task(36, "Share a recipe as a link"),
    pull: 46,
    state: { kind: "ready", at: ago(6), open: 0, solved: true },
    result: { open: 0, solved: true },
    reviewed: ["done", "done"],
    solving: "done",
  },
  {
    id: "10000000-0000-4000-8000-000000000006",
    task: task(37, "Remember the last portion size"),
    pull: 47,
    state: {
      kind: "stopped",
      step: "conflicts",
      reason:
        "The conflicts are still there, and the agent pushed nothing. Read its answer.",
      at: ago(9),
    },
    result: { open: 0 },
    reviewed: ["done", "done"],
    solving: "done",
  },
  {
    id: "10000000-0000-4000-8000-000000000007",
    task: task(41, "Set a timer for each step"),
    pull: 48,
    state: {
      ...{ kind: "waiting", step: "review", note },
      queue: { since: ago(4), by },
    },
    reviewed: [],
  },
  // The owner already saw this one, so it needs nobody.
  {
    id: "10000000-0000-4000-8000-000000000009",
    task: task(42, "Explain the units of a recipe"),
    pull: 50,
    state: { kind: "ready", at: ago(20), open: 0 },
    result: { open: 0 },
    reviewed: ["done"],
    skipped: "only documentation changed",
  },
  // The author corrected what is wrong, and the improvements wait for the owner.
  {
    id: improvedId,
    task: task(43, "Hide the photos in a printed recipe"),
    pull: 51,
    state: { kind: "ready", at: ago(18), open: 0, fixed: true },
    result: {
      ...{ open: 0, fixed: true },
      fixedKinds: { bug: 1, test: 1, improvement: 0 },
    },
    reviewed: ["done", "done"],
  },
  {
    id: "10000000-0000-4000-8000-000000000008",
    task: task(50, "Add a note to a recipe"),
    pull: 49,
    state: { kind: "waiting", step: "fix" },
    reviewed: ["done", "done"],
    undesigned: "It is one text field, and the task says where it goes.",
  },
];

// Each one has a design, in `designs.ts`.
export const designed = {
  review: task(38, "Plan the meals of a week"),
  working: task(39, "Suggest a recipe from what is left"),
  approved: task(40, "Import a recipe from a photo"),
  asking: task(58, "Say how hard a recipe is"),
};

export const tasks = [
  // Nobody started it. It is the issue of somebody else, so only its project lists it.
  task(31, "Scale a recipe for more people", { author: "sample-reader" }),
  ...stages.map((s) => s.task),
  ...Object.values(designed),
];

export const prs = stages.map(({ task, pull }): PR => ({
  number: pull,
  headRefOid: commitId("c0" + pull),
  baseRefName: "main",
  isCrossRepository: false,
  title: task.title,
  url: link(pull),
  branch: "recipes-" + pull,
  taskId: task.id,
  ci: "passed",
  checks: [{ name: "Unit tests", status: "passed" }],
  review: "pending",
  mine: true,
  conflicts: [45, 47, 49].includes(pull),
  mergeState: "approval",
  unresolved: { 43: 1, 49: 2 }[pull] ?? 0,
  updatedAt: ago(15),
}));

export const threads: Record<string, Thread[]> = {
  [link(43)]: [true, false].map((resolved, i) => ({
    id: 701 + i,
    resolved,
    comments: 2,
    answered: true,
    robot: true,
  })),
  [link(51)]: [721, 722].map((id) => ({
    ...{ id, resolved: true, comments: 2, answered: true, robot: true },
  })),
  [link(49)]: [711, 712].map((id) => ({
    id,
    resolved: false,
    comments: 1,
    answered: false,
    robot: true,
  })),
};

type Part = [
  step: StepId,
  requestId: string,
  bot: Bot,
  profile: ProfileId,
  status: Agent["status"],
  minutes: number,
  // Makes the names of two reviewers differ.
  place?: string,
];

// The agents of each task, and their launches.
const workers = stages.flatMap(({ id, task, pull, reviewed, apart, solving }) =>
  (
    [
      ["code", id, writer, "auto", "done", 95],
      ...reviewed.map((status, i) => [
        "review",
        crypto.randomUUID(),
        reviewers[i],
        "reviewer",
        status,
        30,
        i ? "-" + (i + 1) : "",
      ]),
      ...(solving
        ? [
            [
              "conflicts",
              crypto.randomUUID(),
              solver,
              "conflict-fixer",
              solving,
              10,
            ],
          ]
        : []),
    ] as Part[]
  ).map(([step, requestId, bot, profile, status, minutes, place = ""]) => {
    const name = `recipes-${pull}-${step}${place}`;
    const own = `recipes-${pull}-code`;
    const refusal = step === "review" && place ? apart : undefined;
    const shared = step === "review" && !refusal;
    const workspaceId = shared ? own : name;
    return {
      run: id,
      step,
      agent: {
        id: "demo-" + name,
        orchestrator: "paseo",
        canStop: true,
        canOpen: false,
        launchId: requestId,
        title: agentName({ taskId: task.id, bot, profile }),
        workspace: { id: workspaceId, name: task.title },
        branch: workspaceId === own ? "recipes-" + pull : undefined,
        prNumber: pull,
        prRepository: repository,
        prVia: "branch",
        branchPRs: [link(pull)],
        provider: bot.settings.provider,
        account: bot.settings.account,
        taskId: task.id,
        taskLinks: [{ taskId: task.id, via: "agent" }],
        status,
        unread: status !== "running",
        stage:
          status === "running"
            ? step === "conflicts"
              ? "Merging the base branch"
              : "Reading the change"
            : undefined,
        updatedAt: ago(status === "running" ? 2 : minutes),
      } satisfies Agent,
      assignment: {
        requestId,
        projectId: project.id,
        workspaceId,
        worktreeId: shared ? own : undefined,
        apart: refusal,
        taskId: task.id,
        botId: bot.id,
        profile,
        orchestrator: "paseo",
        provider: bot.settings.provider,
        prNumber: step === "code" ? undefined : pull,
        agentId: "demo-" + name,
        createdAt: ago(minutes + 10),
        status: "started",
        workflow: step === "code" ? undefined : id,
      } satisfies Assignment,
    };
  }),
);

// The author of the last one fixes its findings. The owner sent them, so Ducky did not
// start that work, and it takes no place.
const fixer = workers.find((w) => w.run === stages.at(-1)!.id)!;
const send: Assignment = {
  ...fixer.assignment,
  ...{ requestId: crypto.randomUUID(), botId: undefined, createdAt: ago(8) },
  ...{ profile: "findings-fixer", existingAgentId: fixer.agent.id },
  ...{ prNumber: 49, revision: commitId("c049") },
  findings: threads[link(49)].map(({ id, comments }) => ({ id, comments })),
};

export const agents: Agent[] = workers.map(({ agent }) =>
  agent.id === fixer.agent.id
    ? {
        ...{ ...agent, status: "running", unread: false, updatedAt: ago(2) },
        stage: "Fixing the findings",
      }
    : agent,
);

export const assignments: Assignment[] = [
  ...workers.map((w) => w.assignment),
  send,
];

// The worktrees of these agents, for the page that cleans them.
export const worktrees = stages.flatMap(({ task, pull }) => {
  const all = agents.filter((a) => a.prNumber === pull);
  return [...new Set(all.map((a) => a.workspace!.id))].map((id) => {
    const here = all.filter((a) => a.workspace!.id === id);
    const working = here.some((a) => a.status === "running");
    return {
      id: "/work/worktrees/" + id,
      project: source.name,
      title: task.title,
      branch: here[0].branch,
      head: commitId("c0" + pull),
      group: "active" as const,
      note: working ? worktreeReasons.occupied : undefined,
      activeAt: here
        .map((a) => a.updatedAt)
        .sort()
        .at(-1),
      files: 0,
      commits: 0,
      agents: here.map(({ id, title, status }) => ({ id, title, status })),
      pr: { number: pull, title: task.title, url: link(pull) },
      pulls: [link(pull)],
      taskIds: [task.id],
      manager: "paseo" as const,
    };
  });
});

export const workflow: Workflow = {
  sourceId: source.id,
  on: true,
  openPR: true,
  design: designer.id,
  review: reviewers.map((b) => b.id),
  fix: "author",
  conflicts: solver.id,
};

// Its first reviewer says what its improvements are. The second one sent no report.
function withImprovements(run: ShownRun): ShownRun {
  if (run.id !== improvedId) return run;
  const [first, second] = run.steps.filter((s) => s.id === "review");
  return withReports(
    {
      ...{ ...run, seen: true },
      result: {
        ...run.result!,
        toRead: [
          `${first.requestId}.3`,
          `${first.requestId}.4`,
          `${second.requestId}.1`,
        ],
      },
    },
    [
      [
        "review",
        {
          ...{ at: ago(24), commit: commitId("c051"), findings: 4 },
          checked: [
            {
              what: "The page of a printed recipe",
              how: "Printed one with photos, and one without",
              result: "The photos leave an empty place",
            },
          ],
          said: [
            {
              ...{ number: 1, kind: "bug" },
              about: "A hidden photo leaves an empty page",
              proof: {
                way: "steps",
                how: "Open a recipe with four photos, then print it without them.",
                result: "Page 2 is empty, and the steps start on page 3.",
              },
            },
            {
              ...{ number: 2, kind: "test" },
              about: "No test prints a recipe without a photo",
            },
            {
              ...{ number: 3, kind: "improvement" },
              about: "The two styles for the print could be in one file",
            },
            {
              ...{ number: 4, kind: "improvement" },
              about: "The choice could be kept for the next recipe",
            },
          ],
        },
      ],
      ["review"],
    ],
  );
}

export const workflows: NonNullable<Snapshot["workflows"]> = {
  saved: [workflow],
  rules: [
    { sourceId: source.id, botId: reviewers[1].id, files: exceptDocumentation },
  ],
  runs: stages.map(({ id, task, pull, state, result, skipped, undesigned }) =>
    withImprovements({
      id,
      projectId: project.id,
      taskId: task.id,
      title: task.title,
      botId: writer.id,
      createdAt: ago(105),
      pull: { number: pull, url: link(pull) },
      state,
      result,
      undesigned,
      seen: skipped ? true : undefined,
      conflicts: {
        by: solver.id,
        requestIds: workers
          .filter((w) => w.run === id && w.step === "conflicts")
          .map((w) => w.assignment.requestId),
      },
      steps: [
        { id: "code", by: writer.id, requestId: id },
        { id: "open", by: "author", requestId: crypto.randomUUID() },
        ...reviewers.map((bot) => {
          const worker = workers.find(
            (w) => w.run === id && w.assignment.botId === bot.id,
          );
          return {
            id: "review" as const,
            by: bot.id,
            use: "reviewer" as const,
            requestId: worker?.assignment.requestId ?? crypto.randomUUID(),
            reason: worker ? undefined : skipped,
            review: !worker
              ? skipped
                ? ("skipped" as const)
                : state.kind === "waiting"
                  ? ("waiting" as const)
                  : ("failed" as const)
              : worker.agent.status === "running"
                ? ("working" as const)
                : ("done" as const),
          };
        }),
        {
          id: "fix",
          by: "author",
          requestId: id === fixer.run ? send.requestId : crypto.randomUUID(),
        },
      ],
    }),
  ),
};

const places = [
  ["app/timer/steps.ts", "app/timer/alarm.ts"],
  ["app/search/list.tsx", "app/search/query.ts", "styles/search.css"],
  ["server/recipes.ts", "server/storage/recipes.sql"],
  ["docs/kitchen.md", "README.md"],
  ["app/photos/upload.ts", "app/photos/photo.tsx"],
  ["app/print/page.tsx", "styles/print.css", "docs/print.md"],
  ["server/share.ts", "app/share/link.tsx"],
  ["app/list/shopping.tsx"],
  ["server/units.ts", "app/units/cups.ts"],
  ["package.json"],
];

// What a rule of a reviewer is tried on. One in ten changes only documentation.
export const merged: MergedChanges = {
  pulls: Array.from({ length: 50 }, (_, i) => ({
    number: 400 - i,
    files: places[i % places.length].map((path, place) => ({
      path,
      status: "changed" as const,
      lines: ((i * 7 + place * 3) % 40) + 1,
    })),
  })),
};
