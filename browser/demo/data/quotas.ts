import { launchPrompt } from "../../../shared/launch.ts";
import { agentName } from "../../../shared/names.ts";
import { quotaNote } from "../../../shared/quotas.ts";
import { type Activity } from "../../../shared/schema/activity.ts";
import { type Agent } from "../../../shared/schema/agents.ts";
import { type Assignment } from "../../../shared/schema/launch.ts";
import { type Queue } from "../../../shared/schema/limits.ts";
import { type Plan } from "../../../shared/schema/plans.ts";
import { type PR } from "../../../shared/schema/pulls.ts";
import {
  type AccountRef,
  type Quota,
  type Quotas,
} from "../../../shared/schema/quotas.ts";
import { type ShownRun } from "../../../shared/schema/workflows.ts";
import { ago } from "./basics.ts";
import { reviewer } from "./checks.ts";
import { gardener, project, pullOf, task } from "./roadmaps.ts";

const soon = (minutes: number) => ago(-minutes);
const day = 1440;

// Almost used, so what waits for it in the garden starts after the reset. No other sample
// uses it.
const busy: AccountRef = {
  ...{ orchestrator: "paseo", provider: "claude" },
  account: "claude-personal",
};

const session = {
  kind: "session" as const,
  used: 94,
  resetsAt: soon(95),
};

const accounts: Quota[] = [
  {
    ...{ orchestrator: "paseo", provider: "claude", account: "claude" },
    at: ago(1),
    windows: [
      { kind: "session", used: 38, resetsAt: soon(140) },
      { kind: "week", used: 54, resetsAt: soon(3 * day) },
    ],
    // Only for these models.
    groups: [
      {
        name: "Fable",
        windows: [{ kind: "week", used: 61, resetsAt: soon(3 * day) }],
      },
    ],
  },
  {
    ...busy,
    at: ago(1),
    windows: [session, { kind: "week", used: 71, resetsAt: soon(2 * day) }],
  },
  {
    ...{ orchestrator: "paseo", provider: "codex", account: "codex" },
    at: ago(1),
    windows: [{ kind: "week", used: 23, resetsAt: soon(5 * day) }],
  },
  // Its tool said nothing since, and the session is over.
  {
    ...{ orchestrator: "orca", provider: "claude", account: "system" },
    at: ago(190),
    windows: [
      { kind: "session", used: 81, resetsAt: ago(40) },
      { kind: "week", used: 47, resetsAt: soon(4 * day) },
    ],
  },
];

// What the demo knows, until the page is loaded again. The other accounts have no number.
export const quotas: Quotas = { accounts };

const waits = (minutes: number): { note: string; queue: Queue } => ({
  note: quotaNote(busy, session),
  queue: {
    since: ago(minutes),
    account: { ...busy, until: session.resetsAt },
  },
});

const language = task(93, "Show the plants in two languages", "plants");
const seeds = task(94, "Keep a list of seeds", "plants");

export const tasks = [language, seeds];

const pull: PR = {
  ...pullOf(103, language),
  ...{ review: "pending", mergeState: "approval" },
};

export const prs = [pull];

const id = "20000000-0000-4000-8000-000000000093";

// Its reviewer has the account that is almost used.
export const runs: ShownRun[] = [
  {
    ...{ id, projectId: project.id, taskId: language.id },
    ...{ title: language.title, botId: gardener.id, createdAt: ago(60) },
    pull: { number: pull.number, url: pull.url },
    state: { kind: "waiting", step: "review", ...waits(12) },
    steps: [
      { id: "code", by: gardener.id, requestId: id },
      { id: "open", by: "author", requestId: crypto.randomUUID() },
      {
        ...{ id: "review", by: reviewer.id, use: "reviewer" },
        ...{ review: "waiting", requestId: crypto.randomUUID() },
      },
      { id: "fix", by: "author", requestId: crypto.randomUUID() },
    ],
  },
];

const agentId = "demo-" + id;

export const agents: Agent[] = [
  {
    ...{ id: agentId, orchestrator: "paseo", launchId: id },
    ...{ canStop: true, canOpen: false, provider: "claude", account: "claude" },
    title: agentName({ taskId: language.id, bot: gardener, profile: "auto" }),
    workspace: { id: "plants-103", name: language.title },
    ...{ branch: pull.branch, prNumber: pull.number, prVia: "branch" },
    ...{ prRepository: project.repository, branchPRs: [pull.url] },
    taskId: language.id,
    taskLinks: [{ taskId: language.id, via: "agent" }],
    status: "done",
    updatedAt: ago(14),
  },
];

export const assignments: Assignment[] = [
  {
    ...{ requestId: id, projectId: project.id, taskId: language.id, agentId },
    ...{ workspaceId: "plants-103", botId: gardener.id, profile: "auto" },
    ...{ orchestrator: "paseo", provider: "claude", status: "started" },
    createdAt: ago(60),
  },
];

const request = {
  requestId: "30000000-0000-4000-8000-000000000094",
  ...{ projectId: project.id, taskId: seeds.id, profile: "auto" as const },
  ...{ ...busy, includeRelated: false, instructions: "" },
  bot: { id: gardener.id, instructions: gardener.instructions },
};

const context = { agents: [], errors: {}, prs, tasks };

// What it waited for is merged already.
export const plans: Plan[] = [
  {
    ...{ id: request.requestId, title: seeds.title, createdAt: ago(300) },
    condition: { type: "pr", number: 65 },
    awaited: "Remind me to water a plant",
    request: {
      ...request,
      prompt: launchPrompt(request, { ...context, projects: [project] }),
    },
    state: { kind: "waiting", ...waits(9) },
  },
];

// It has waited longer than the other one.
export const activity: Activity[] = [
  {
    ...{ id: 103, at: ago(12), kind: "quota-waiting" },
    ...{ item: "Workflow:" + id, title: language.title },
    detail: quotaNote(busy, session),
  },
];
