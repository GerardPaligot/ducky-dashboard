import { folderRepository, workId } from "../../../services/none/index.ts";
import { agentName } from "../../../shared/names.ts";
import { type Agent } from "../../../shared/schema/agents.ts";
import { type Bot } from "../../../shared/schema/bots.ts";
import { type Check } from "../../../shared/schema/checks.ts";
import { type Assignment } from "../../../shared/schema/launch.ts";
import {
  type FinishedWork,
  type LocalFinding,
  type TaskReview,
} from "../../../shared/schema/local.ts";
import {
  type DuckyProject,
  type SourceProject,
} from "../../../shared/schema/projects.ts";
import { type Task } from "../../../shared/schema/tasks.ts";
import {
  author,
  type ShownRun,
  type Workflow,
} from "../../../shared/schema/workflows.ts";
import { withServices } from "../../../shared/services.ts";
import { withoutList } from "../../../shared/tasks.ts";
import { launchBranch } from "../../../shared/launch.ts";
import { toTask } from "../../../shared/written.ts";
import { ago, commitId } from "./basics.ts";
import { work } from "./folders.ts";

// A project with only a Git folder and an agent tool: no task list, and nothing on a code
// service.
export const source: SourceProject = {
  orchestrators: ["paseo"],
  id: work + "/clock",
  name: "Clock",
  workspaceCount: 1,
  workspaces: [{ id: "ws-12", name: "Main" }],
};

export const project: DuckyProject = withServices({
  id: "clock",
  sourceId: source.id,
  workspaceId: "ws-12",
  workspaceName: "Main",
  tasks: withoutList(source.id),
  name: "clock",
  repository: folderRepository(source.id),
});

const bot = (name: string, more: Partial<Bot>): Bot => ({
  id: crypto.randomUUID(),
  ...{ sourceId: source.id, name, picture: "duck", kind: "implementer" },
  settings: { orchestrator: "paseo", account: "claude", provider: "claude" },
  ...{ instructions: "", comments: false },
  ...more,
});

const maker = bot("Executor", { picture: "snail" });
const reader = bot("Bug Hunter", { picture: "cat", kind: "reviewer" });
const chief = bot("Chief of Staff", { picture: "dog", kind: "chief" });

export const bots = [maker, reader, chief];

export const workflow: Workflow = {
  ...{ sourceId: source.id, on: true, openPR: true },
  ...{ review: [reader.id], fix: author, final: chief.id },
};

export const endOf = (id: string, files: string[]): FinishedWork => ({
  ...{ branch: launchBranch(id), commit: commitId("d1" + id.slice(0, 5)) },
  ...{ path: "/work/worktrees/clock-" + id.slice(0, 8), files },
  count: files.length,
});

const finished = "a0000000-0000-4000-8000-000000000001";

export const task: Task = toTask({
  id: workId("a1000000-0000-4000-8000-000000000001"),
  ...{ projectId: project.id, sourceId: source.id },
  title: "Show the time in two cities",
  text: "Add a second clock with its own city.\nThe page keeps both cities after a new start.",
});

export const tasks = [task];

const end = endOf(finished, [
  "app/clock.tsx",
  "app/cities.ts",
  "app/cities.test.ts",
  "styles/clock.css",
]);

const [reviewId, fixId, checkId] = [
  "a0000000-0000-4000-8000-000000000002",
  "a0000000-0000-4000-8000-000000000003",
  "a0000000-0000-4000-8000-000000000004",
];

const check: Check = {
  ...{ requestId: checkId, at: ago(24), events: [] },
  ...{ head: end.commit, base: "main" },
  answer: {
    ...{ kind: "merge", at: ago(22) },
    reason:
      "Both cities are on the page, also after a new start. The one finding is fixed, and the tests of the project pass.",
    decisions: [
      "The second city starts as the one of the Mac, because the text names none.",
    ],
    toTry: "Look at both clocks while you change the time zone of the Mac.",
  },
};

const read = commitId("d0c10c");

export const review: [string, Omit<TaskReview, "reports">] = [
  finished,
  {
    reviews: [
      {
        ...{ id: reviewId, runId: finished, botId: reader.id, at: ago(40) },
        commit: read,
      },
    ],
    findings: [
      {
        ...{ id: reviewId + ".0", runId: finished, at: ago(40) },
        ...{ reviewer: reviewId, botId: reader.id, commit: read },
        ...{ type: "fix", file: "app/cities.ts", line: 31 },
        text: "A city with a half hour in its zone shows the wrong minute.",
        answer: { kind: "fixed", at: ago(30), commit: end.commit },
      } satisfies LocalFinding,
    ],
  },
];

export const run: ShownRun = {
  ...{ id: finished, projectId: project.id, taskId: task.id },
  ...{ title: task.title, botId: maker.id, createdAt: ago(95) },
  state: { kind: "ready", at: ago(22), open: 0, fixed: true },
  result: { open: 0, fixed: true },
  local: {
    ...{ found: 1, fixed: 1, refused: 0, open: 0, secrets: 0, toRead: 0 },
    ...{ fixedBugs: 1, fixedTests: 0, fixedImprovements: 0 },
    ...{ correcting: 0, queued: 0 },
    ...{ commit: read, sends: [fixId], stays: true, end },
  },
  checks: [check],
  steps: [
    { id: "code", by: maker.id, requestId: finished },
    { id: "commit", by: author, requestId: crypto.randomUUID() },
    {
      ...{ id: "review", by: reader.id, use: "reviewer" },
      ...{ requestId: reviewId, review: "done" },
    },
    { id: "fix", by: author, requestId: fixId },
    { id: "final", by: chief.id, use: "final-checker", requestId: checkId },
  ],
};

const place = "clock-" + finished.slice(0, 8);

const workers = (
  [
    [maker, finished, "auto", 95],
    [reader, reviewId, "reviewer", 45],
    [chief, checkId, "final-checker", 24],
  ] as const
).map(([bot, requestId, profile, minutes]) => {
  const agentId = "demo-" + requestId;
  const agent: Agent = {
    ...{ id: agentId, orchestrator: "paseo", canStop: true, canOpen: false },
    launchId: requestId,
    title: agentName({ taskId: task.id, title: task.title, bot, profile }),
    workspace: { id: place, name: task.title },
    ...{ branch: end.branch, provider: "claude", account: "claude" },
    ...{ status: "done", unread: false, updatedAt: ago(minutes - 2) },
    ...{ taskId: task.id, taskLinks: [{ taskId: task.id, via: "agent" }] },
  };
  const assignment: Assignment = {
    ...{ requestId, projectId: project.id, taskId: task.id, agentId },
    ...{ botId: bot.id, profile, orchestrator: "paseo", provider: "claude" },
    ...{ workspaceId: place, createdAt: ago(minutes), status: "started" },
    worktreeId: requestId === finished ? undefined : place,
  };
  return { agent, assignment };
});

export const agents = workers.map((w) => w.agent);

export const assignments = workers.map((w) => w.assignment);
