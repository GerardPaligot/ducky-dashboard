import { agentName } from "../../../shared/names.ts";
import { type Agent } from "../../../shared/schema/agents.ts";
import { type Assignment } from "../../../shared/schema/launch.ts";
import { type PR } from "../../../shared/schema/pulls.ts";
import {
  type RunState,
  type ShownRun,
} from "../../../shared/schema/workflows.ts";
import { author } from "../../../shared/schema/workflows.ts";
import { ago } from "./basics.ts";
import { drummer, link, project, pullFor, source, task } from "./reviews.ts";

// Two tasks of the songs whose pull requests are on top of each other. The second one is
// approved, and does not have the last commits of the first one.
export const stacking = [{ sourceId: source.id }];

const lower = 74;
const upper = 75;

const stages: {
  task: ReturnType<typeof task>;
  pull: number;
  state: RunState;
  more?: Partial<PR>;
  run?: Partial<ShownRun>;
}[] = [
  {
    task: task(69, "Keep a list of the songs to learn"),
    pull: lower,
    state: { kind: "waiting", step: "fix" },
    more: {
      ci: "pending",
      checks: [{ name: "Unit tests", status: "pending" }],
      mergeState: "blocked",
    },
  },
  {
    task: task(70, "Share the list of the songs to learn"),
    pull: upper,
    state: {
      ...{ kind: "waiting", step: "update" },
      note: `It is behind #${lower}. An update now would remove its approval, so Ducky waits for the merge of #${lower}. A new approval will probably be needed after it.`,
    },
    more: {
      ...{ baseRefName: "songs-69", review: "approved", approved: true },
      mergeState: "blocked",
    },
    run: {
      updates: { ids: [] },
      stack: { number: lower, url: link(lower), behind: true },
    },
  },
];

const started = stages.map((stage) => ({ ...stage, id: crypto.randomUUID() }));

export const tasks = stages.map((s) => s.task);

export const prs = stages.map(({ more, pull, task }): PR => ({
  ...pullFor(pull, task),
  updatedAt: ago(30),
  ...more,
}));

export const runs = started.map(({ id, pull, run, state, task }): ShownRun => ({
  ...{ id, projectId: project.id, taskId: task.id, title: task.title },
  ...{ botId: drummer.id, createdAt: ago(80), state },
  pull: { number: pull, url: link(pull) },
  steps: [
    { id: "code", by: drummer.id, requestId: id },
    { id: "open", by: author, requestId: crypto.randomUUID() },
    ...(run ? [{ id: "update" as const, by: author }] : []),
  ],
  ...run,
}));

const works = started.map(({ id, pull, task }) => {
  const number = task.id.split("#")[1];
  const agent: Agent = {
    ...{ id: "demo-songs-" + number, orchestrator: "paseo", launchId: id },
    ...{ canStop: true, canOpen: false, status: "done", updatedAt: ago(45) },
    title: agentName({ taskId: task.id, bot: drummer, profile: "auto" }),
    workspace: { id: "songs-" + number, name: task.title },
    ...{ branch: "songs-" + number, prNumber: pull, prVia: "branch" },
    ...{ prRepository: project.repository, branchPRs: [link(pull)] },
    ...{ provider: "claude", account: "claude", taskId: task.id },
    taskLinks: [{ taskId: task.id, via: "agent" }],
  };
  // Without `workflow`, so that it takes no place from the samples of the limits.
  const assignment: Assignment = {
    ...{ requestId: id, projectId: project.id, taskId: task.id },
    ...{ botId: drummer.id, profile: "auto", agentId: agent.id },
    ...{ orchestrator: "paseo", provider: "claude", status: "started" },
    ...{ workspaceId: agent.workspace!.id, createdAt: ago(80) },
  };
  return { agent, assignment };
});

export const agents = works.map((w) => w.agent);

export const assignments = works.map((w) => w.assignment);
