import { agentName } from "../../../shared/names.ts";
import { type Agent } from "../../../shared/schema/agents.ts";
import { type Bot } from "../../../shared/schema/bots.ts";
import { type Assignment } from "../../../shared/schema/launch.ts";
import { type ProfileId } from "../../../shared/schema/profiles.ts";
import { type ShownTalk } from "../../../shared/schema/talks.ts";
import { type ShownRun } from "../../../shared/schema/workflows.ts";
import { talkJob } from "../../../shared/talks.ts";
import { ago } from "./basics.ts";
import { reviewer } from "./checks.ts";
import {
  botanist,
  chief,
  gardener,
  project,
  reviewed,
  stepOf,
} from "./roadmaps.ts";

// The step of the plan of the plants that is in review. Three agents worked on it, and the
// Chief of Staff does its final check now.
const { launchId: id, taskId, title } = stepOf("garden");
const link = { number: reviewed.number, url: reviewed.url };
const [solve, review, check, talkId] = Array.from({ length: 4 }, () =>
  crypto.randomUUID(),
);

export const run: ShownRun = {
  ...{ id, projectId: project.id, taskId, title, botId: gardener.id },
  ...{ createdAt: ago(130), pull: link },
  state: { kind: "waiting", step: "final" },
  result: { open: 0, fixed: true, solved: true },
  conflicts: { by: botanist.id, requestIds: [solve] },
  steps: [
    { id: "code", by: gardener.id, requestId: id },
    { id: "open", by: "author", requestId: crypto.randomUUID() },
    {
      ...{ id: "review", by: reviewer.id, use: "reviewer", review: "done" },
      requestId: review,
    },
    { id: "fix", by: "author", requestId: crypto.randomUUID() },
    {
      ...{ id: "final", by: chief.id, use: "final-checker" },
      requestId: check,
    },
  ],
};

export const talk: Omit<ShownTalk, "state"> = {
  ...{ id: talkId, work: id, projectId: project.id, taskId },
  ...{ orchestrator: "paseo", agentId: "demo-" + talkId, at: ago(125) },
  actions: [],
};

const works: [
  requestId: string,
  Bot,
  ProfileId,
  minutes: number,
  agentId?: string,
][] = [
  [id, gardener, "auto", 40],
  [solve, botanist, "conflict-fixer", 95],
  [review, reviewer, "reviewer", 60],
  [talkId, chief, talkJob, 1],
  // A message in that conversation.
  [check, chief, "final-checker", 1, "demo-" + talkId],
];

const workspace = { id: "plants-" + link.number, name: title };

export const agents = works
  .filter(([, , , , existing]) => !existing)
  .map(([requestId, bot, profile, minutes]): Agent => ({
    ...{ id: "demo-" + requestId, orchestrator: "paseo", launchId: requestId },
    ...{ canStop: true, canOpen: false, updatedAt: ago(minutes), workspace },
    title: agentName({ taskId, bot, profile }),
    ...{ provider: bot.settings.provider, account: bot.settings.account },
    ...{ branch: reviewed.branch, prNumber: link.number, prVia: "branch" },
    ...{ prRepository: project.repository, branchPRs: [link.url], taskId },
    taskLinks: [{ taskId, via: "agent" }],
    status: profile === talkJob ? "running" : "done",
  }));

// Without `workflow`, so that they take no place from the samples of the limits.
export const assignments = works.map(
  ([requestId, bot, profile, minutes, existing]): Assignment => ({
    ...{ requestId, projectId: project.id, taskId, profile, botId: bot.id },
    ...{ agentId: existing ?? "demo-" + requestId, existingAgentId: existing },
    ...{ workspaceId: workspace.id, orchestrator: "paseo", status: "started" },
    provider: bot.settings.provider,
    prNumber: profile === "auto" ? undefined : link.number,
    createdAt: ago(minutes + 20),
  }),
);
