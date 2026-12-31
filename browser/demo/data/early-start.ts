import { countFindings } from "../../../shared/local.ts";
import { agentName } from "../../../shared/names.ts";
import { type Agent } from "../../../shared/schema/agents.ts";
import { type Bot } from "../../../shared/schema/bots.ts";
import { type Assignment } from "../../../shared/schema/launch.ts";
import {
  type LocalFinding,
  type TaskReview,
} from "../../../shared/schema/local.ts";
import { type ProfileId } from "../../../shared/schema/profiles.ts";
import { author, type ShownRun } from "../../../shared/schema/workflows.ts";
import { ago, commitId } from "./basics.ts";
import { reviewer } from "./checks.ts";
import { earlyNote, gardener, project, stepOf } from "./roadmaps.ts";

// The step of the plan of the plants that started from the code of another one. Its review
// ended, and its pull request waits for the merge of that code.
const { launchId: id, taskId, title } = stepOf("timeline");
const [review, fix] = [crypto.randomUUID(), crypto.randomUUID()];
const [read, fixed] = [commitId("c085"), commitId("ab85")];

const findings: LocalFinding[] = [
  {
    ...{ id: review + ".0", runId: id, at: ago(26), type: "fix" },
    ...{ reviewer: review, botId: reviewer.id, commit: read },
    ...{ file: "app/photos/timeline.tsx", line: 24 },
    text: "Two photos of the same day change their place at each start.",
    answer: { kind: "fixed", at: ago(18), commit: fixed },
  },
];

export const found: [string, Omit<TaskReview, "reports">] = [
  id,
  {
    reviews: [
      {
        ...{ id: review, runId: id, botId: reviewer.id, at: ago(26) },
        commit: read,
      },
    ],
    findings,
  },
];

export const run: ShownRun = {
  ...{ id, projectId: project.id, taskId, title, botId: gardener.id },
  createdAt: ago(70),
  state: { kind: "waiting", step: "update", note: earlyNote },
  local: {
    ...countFindings(findings),
    correcting: 0,
    queued: 0,
    commit: fixed,
    sends: [fix],
  },
  updates: { ids: [] },
  steps: [
    { id: "code", by: gardener.id, requestId: id },
    { id: "commit", by: author, requestId: crypto.randomUUID() },
    {
      ...{ id: "review", by: reviewer.id, use: "reviewer", review: "done" },
      requestId: review,
    },
    { id: "fix", by: author, requestId: fix },
    { id: "update", by: author },
    { id: "open", by: author, requestId: crypto.randomUUID() },
  ],
};

const works: [requestId: string, Bot, ProfileId, minutes: number][] = [
  [id, gardener, "auto", 18],
  [review, reviewer, "reviewer", 26],
];

const workspace = { id: "plants-timeline", name: title };

export const agents = works.map(
  ([requestId, bot, profile, minutes]): Agent => ({
    ...{ id: "demo-" + requestId, orchestrator: "paseo", launchId: requestId },
    ...{ canStop: true, canOpen: false, updatedAt: ago(minutes), workspace },
    title: agentName({ taskId, bot, profile }),
    ...{ provider: bot.settings.provider, account: bot.settings.account },
    ...{ branch: "plants-timeline", status: "done", taskId },
    taskLinks: [{ taskId, via: "agent" }],
  }),
);

// Without `workflow`, so that they take no place from the samples of the limits.
export const assignments = works.map(
  ([requestId, bot, profile, minutes]): Assignment => ({
    ...{ requestId, projectId: project.id, taskId, profile, botId: bot.id },
    ...{ agentId: "demo-" + requestId, workspaceId: workspace.id },
    ...{ orchestrator: "paseo", status: "started" },
    provider: bot.settings.provider,
    createdAt: ago(minutes + 30),
  }),
);
