import { botOf } from "./bots.ts";
import { justLaunched } from "./launch.ts";
import { agentIdOf, agentOf, endOf } from "./launches.ts";
import { assignedTaskIds, linksTask, repositoryOf, taskPRs } from "./links.ts";
import { type Agent } from "./schema/agents.ts";
import { type Bot } from "./schema/bots.ts";
import { type Assignment } from "./schema/launch.ts";
import { type ShownDesign } from "./schema/designs.ts";
import { type Condition, type Plan } from "./schema/plans.ts";
import { type DuckyProject } from "./schema/projects.ts";
import { type PR } from "./schema/pulls.ts";
import { type Publication } from "./schema/publish.ts";
import { type Snapshot } from "./schema/snapshot.ts";
import { type Task } from "./schema/tasks.ts";
import { orchestratorNames } from "./schema/tools.ts";
import { type Run } from "./schema/workflows.ts";
import { talkJob } from "./talks.ts";
import { canResume } from "./workflows-runs.ts";

export type Work = Pick<Snapshot, "prs" | "tasks"> & {
  agents: Agent[];
  // Those of every project.
  assignments: Assignment[];
  bots: Bot[];
  projects: Pick<DuckyProject, "id" | "repository">[];
  // The messages that ask an agent for its pull request. They are not launches.
  publications?: Pick<
    Publication,
    "agentId" | "taskId" | "createdAt" | "previousUpdate"
  >[];
  runs: Pick<Run, "id" | "taskId" | "botId" | "pull" | "state" | "dismissed">[];
  // Those that wait for an approval, whatever their agents do.
  designs?: (Pick<ShownDesign, "id" | "taskId"> & {
    builder: Pick<ShownDesign["builder"], "requestId">;
  })[];
  // Those that are open, except the ones that only wait for their end.
  splits?: { id: string; taskId: string }[];
};

type Facts = Work & {
  // The launches, the workflows and the agents that do not count.
  own: Set<string>;
  // Also counts what may go on, for an owner who can answer: a start that is not
  // confirmed, and a workflow that stopped.
  unsure?: boolean;
};

// The launches for a task that may still go on. Some name only its pull request.
export function launchesFor(
  taskId: string,
  { assignments, own, projects, ...data }: Facts,
) {
  const pulls = taskPRs(taskId, data);
  const isOnPull = ({ prNumber, projectId }: Assignment) =>
    pulls.some(
      (p) =>
        p.number === prNumber &&
        projects.some(
          (x) =>
            x.id === projectId &&
            x.repository.toLowerCase() === repositoryOf(p.url),
        ),
    );
  return assignments.filter(
    (a) =>
      a.status !== "failed" &&
      !a.ended &&
      // It writes nothing, and Ducky and the owner write there during the whole task.
      a.profile !== talkJob &&
      !own.has(a.requestId) &&
      !own.has(agentIdOf(a) ?? "") &&
      (a.taskId === taskId || isOnPull(a)),
  );
}

// Why a task cannot get one more agent.
export function occupiedBy(taskId: string, facts: Facts): string | undefined {
  const { agents, assignments, bots, own, runs, unsure } = facts;
  const { publications = [] } = facts;
  const isOwn = (agent: Agent) =>
    own.has(agent.id) ||
    own.has(agent.launchId ?? "") ||
    assignments.some((a) => a.agentId === agent.id && own.has(a.requestId));
  const isOnTask = (agent: Agent) =>
    assignedTaskIds(agent, { assignments }).includes(taskId);
  const working = agents.find(
    (a) =>
      ["running", "waiting"].includes(a.status) && !isOwn(a) && isOnTask(a),
  );
  if (working)
    return `An agent already works on this task: “${working.title}”.`;

  const work = { agents, assignments, errors: {} };
  const nameOf = (id?: string) => bots.find((b) => b.id === id)?.name;
  const whoGot = (launch: Assignment) =>
    nameOf(launch.botId) ??
    botOf(agentIdOf(launch) ?? "", assignments, bots)?.name;
  const launches = launchesFor(taskId, facts);
  const late = launches.find((a) => endOf(a, work) === undefined);
  if (late)
    return `${whoGot(late) ?? "An agent"} ${late.existingAgentId ? "just got a message about" : "was just started on"} this task.`;

  const asked = agents.find(
    (agent) =>
      !isOwn(agent) &&
      publications.some(
        (p) =>
          p.agentId === agent.id &&
          p.previousUpdate === agent.updatedAt &&
          (p.taskId === taskId || isOnTask(agent)) &&
          (unsure || justLaunched(p)),
      ),
  );
  if (asked)
    return `${botOf(asked.id, assignments, bots)?.name ?? "An agent"} just got a message about this task.`;

  // An agent that did something since had its message.
  const lost =
    unsure &&
    launches.find(
      (a) =>
        ["pending", "uncertain"].includes(a.status) &&
        [undefined, a.previousUpdate].includes(agentOf(a, work)?.updatedAt),
    );
  if (lost)
    return `Ducky does not know if ${whoGot(lost) ?? "an agent"} started on this task. Check ${orchestratorNames[lost.orchestrator]}.`;

  if (
    facts.designs?.some(
      (d) =>
        d.taskId === taskId && !own.has(d.id) && !own.has(d.builder.requestId),
    )
  )
    return "The design of this task has no approval yet.";

  if (facts.splits?.some((s) => s.taskId === taskId && !own.has(s.id)))
    return "This task is being split.";

  const run = runs.find(
    (r) =>
      r.taskId === taskId &&
      !own.has(r.id) &&
      ((r.state.kind === "waiting" && !r.dismissed) ||
        (unsure && canResume(r))),
  );
  if (!run) return;
  const name = nameOf(run.botId) ?? "another agent";
  return run.state.kind === "waiting"
    ? `The workflow of ${name} is not finished on this task.`
    : `The workflow of ${name} stopped on this task, and you can still resume it.`;
}

// Who is where a planned agent must start. What it waits for does not count, because the
// owner planned it to start after that. Once the owner chose to wait for the others, its
// first condition is over, and only the workflow of it still does not count.
export function factsFor(
  {
    id,
    afterOthers,
    condition,
    request: { prNumber, projectId },
  }: Pick<Plan, "id" | "afterOthers"> & {
    // Absent until the owner chose it.
    condition?: Condition | { type: "own" };
    request: Pick<Plan["request"], "prNumber" | "projectId">;
  },
  work: Work,
): Facts {
  const { assignments, projects, runs } = work;
  const repository = projects
    .find((p) => p.id === projectId)
    ?.repository.toLowerCase();
  const isOn = ({ pull }: Work["runs"][number], number?: number) =>
    !!pull && pull.number === number && repositoryOf(pull.url) === repository;
  const launchesOf = (run: string) =>
    assignments.filter((a) => a.requestId === run || a.workflow === run);
  const before = runs.filter((run) =>
    condition?.type === "agent"
      ? launchesOf(run.id).some((a) => agentIdOf(a) === condition.id)
      : condition?.type === "pr" && isOn(run, condition.number),
  );
  return {
    ...work,
    // It is about this pull request, so the workflow of it can go on. Its agents that
    // work still count.
    runs: runs.filter((run) => !isOn(run, prNumber) && !before.includes(run)),
    own: new Set([
      id,
      ...(condition?.type === "agent" && !afterOthers ? [condition.id] : []),
      ...(afterOthers ? [] : before)
        .flatMap((run) => launchesOf(run.id))
        .map((a) => a.requestId),
    ]),
    unsure: true,
  };
}

export const planTasks = ({
  request,
  taskIds = [],
}: Pick<Plan, "taskIds"> & { request: Pick<Plan["request"], "taskId"> }) => [
  ...new Set([...(request.taskId ? [request.taskId] : []), ...taskIds]),
];

// Why a planned agent has to ask before it starts.
export function whoIsOn(
  plan: Parameters<typeof factsFor>[0] & Parameters<typeof planTasks>[0],
  work: Work,
) {
  const facts = factsFor(plan, work);
  for (const id of planTasks(plan)) {
    const found = occupiedBy(id, facts);
    if (found) return found;
  }
}

// What the owner reads when somebody works where they plan an agent, because Ducky asks then.
export function thereNote(
  {
    condition,
    pr,
    project,
    task,
  }: {
    project: Pick<DuckyProject, "id">;
    task?: Pick<Task, "id">;
    pr?: PR;
    // What the planned agent waits for, once the owner chose it.
    condition?: Condition;
  },
  overview: Snapshot,
  pulls: PR[],
) {
  const { agents, assignments, bots, projects, tasks, workflows } = overview;
  const reason = whoIsOn(
    {
      ...{ id: "", condition },
      request: {
        projectId: project.id,
        prNumber: pr?.number,
        taskId: task?.id,
      },
      taskIds: pr && tasks.filter((t) => linksTask(pr, t)).map((t) => t.id),
    },
    {
      ...{ agents, prs: pulls, tasks },
      assignments: assignments ?? [],
      bots: bots ?? [],
      projects: projects ?? [],
      runs: workflows?.runs ?? [],
    },
  );
  return (
    reason &&
    `${reason} Ducky asks you again when it is time to start, if this is still true.`
  );
}
