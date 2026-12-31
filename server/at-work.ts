import { codeOf } from "../services/index.ts";
import { isOver as isStepOver } from "../shared/roadmaps.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { isGoingOn } from "./leaving.ts";
import { undecided } from "./decisions.ts";
import { type Stores } from "./storage/index.ts";

export type AtWork = {
  taskIds: Set<string>;
  projectIds: Set<string>;
  // Only those that Ducky must read, by repository.
  pulls: Map<string, Set<number>>;
  agentIds: Set<string>;
};

// An agent as its tool lists it, with the folder of its project.
export type ListedAgent = {
  id: string;
  status: "running" | "waiting" | "idle" | "failed" | "done";
  updatedAt: string;
  unread?: boolean;
  taskId?: string;
  launchId?: string;
  // The first folder of its project.
  sourceId?: string;
};

// What one of the reasons below says is at work.
type Item = {
  projectId?: string;
  taskId?: string;
  prNumber?: number;
  agentId?: string;
};

type Given = {
  stores: Stores;
  agents: ListedAgent[];
  // The launch of each listed agent that Ducky started, the latest first.
  launches: Assignment[];
  // The workflows that are not dismissed, and those with a reviewer that goes on.
  runs: Run[];
};

const ofRuns = ({ runs }: Given): Item[] =>
  runs.map(({ projectId, taskId, pull }) => ({
    ...{ projectId, taskId, prNumber: pull?.number },
  }));

const ofDesigns = ({ stores }: Given): Item[] =>
  undecided(stores).map(({ projectId, taskId }) => ({ projectId, taskId }));

const ofPlans = ({ stores }: Given): Item[] =>
  stores.plans
    .list()
    .filter((p) => p.state.kind === "waiting")
    .map(({ request: { projectId, taskId } }) => ({ projectId, taskId }));

const ofRoadmaps = ({ stores }: Given): Item[] =>
  stores.roadmaps
    .list()
    .filter((r) => r.state.kind === "running")
    .flatMap((r) =>
      r.steps
        .filter((step) => !isStepOver(step.state))
        .map(({ launch: { projectId, taskId } }) => ({ projectId, taskId })),
    );

// A split is at work until it is over, and each of its parts that is not.
const ofSplits = ({ stores }: Given): Item[] =>
  stores.splits
    .list()
    .filter((split) => split.state.kind !== "over")
    .flatMap(({ projectId, taskId, parts }) => [
      { projectId, taskId },
      ...parts
        .filter((part) => !isStepOver(part.state))
        .map(({ launch }) => ({
          projectId: launch.projectId,
          taskId: launch.taskId,
        })),
    ]);

const ofCompletions = ({ stores }: Given): Item[] =>
  stores.completions
    .open()
    .map(({ projectId, taskId }) => ({ projectId, taskId }));

// What an agent is about: its launch says it first.
function about(given: Given, agent: ListedAgent): Item {
  const launch = given.launches.find(
    (a) => a.agentId === agent.id || a.requestId === agent.launchId,
  );
  return {
    agentId: agent.id,
    projectId:
      launch?.projectId ??
      given.stores.projects.list().find((p) => p.sourceId === agent.sourceId)
        ?.id,
    taskId: launch?.taskId ?? agent.taskId,
    prNumber: launch?.prNumber,
  };
}

const ofAgentsAtWork = (given: Given) =>
  given.agents.filter(isGoingOn).map((agent) => about(given, agent));

// An agent at rest stays until Ducky saw that its work is over.
function ofAgentsNotOver(given: Given) {
  const over = given.stores.over.all();
  return given.agents
    .filter((a) => !isGoingOn(a) && over.get(a.id) !== a.updatedAt)
    .map((agent) => about(given, agent));
}

// A new kind of work is a line here.
const reasons: ((given: Given) => Item[])[] = [
  ofRuns,
  ofDesigns,
  ofPlans,
  ofRoadmaps,
  ofSplits,
  ofCompletions,
  ofAgentsAtWork,
  ofAgentsNotOver,
];

// The only place that says what is at work. It asks nothing outside the database.
export function tasksAtWork(stores: Stores, agents: ListedAgent[]): AtWork {
  const given: Given = {
    ...{ stores, agents, runs: stores.workflows.open() },
    launches: stores.projects.launchesOf(
      agents.map((a) => a.id),
      agents.flatMap((a) => a.launchId ?? []),
    ),
  };
  const found: AtWork = {
    ...{ taskIds: new Set<string>(), projectIds: new Set<string>() },
    ...{ pulls: new Map(), agentIds: new Set<string>() },
  };
  const repositories = new Map(
    stores.projects.list().map((p) => [p.id, p.repository]),
  );
  for (const { projectId, taskId, prNumber, agentId } of reasons.flatMap(
    (reason) => reason(given),
  )) {
    // A removed project has nothing to read.
    const repository = projectId ? repositories.get(projectId) : undefined;
    if (taskId) found.taskIds.add(taskId);
    if (agentId) found.agentIds.add(agentId);
    if (!repository) continue;
    found.projectIds.add(projectId!);
    if (!prNumber || !codeOf(repository).isRepository(repository)) continue;
    const numbers = found.pulls.get(repository) ?? new Set();
    found.pulls.set(repository, numbers.add(prNumber));
  }
  return found;
}
