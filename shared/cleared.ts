import { agentOutcome } from "./attention.ts";
import { justLaunched } from "./launch.ts";
import {
  agentPRs,
  agentPulls,
  assignedTaskIds,
  linksTask,
  repositoryOf,
} from "./links.ts";
import { type Agent } from "./schema/agents.ts";
import { type Clearing } from "./schema/cleared.ts";
import { type Assignment } from "./schema/launch.ts";
import { profiles, type ProfileId } from "./schema/profiles.ts";
import { type DuckyProject } from "./schema/projects.ts";
import { type Publication } from "./schema/publish.ts";
import { type Snapshot } from "./schema/snapshot.ts";

// Work that the owner started, and that a tool confirmed.
export type Start = {
  at: string;
  // What the owner did, such as "you started PR reviewer".
  what: string;
  on:
    | { taskId: string }
    | { repository: string; number: number }
    // Whatever this agent works on.
    | { agentId: string };
};

type Work = Pick<Snapshot, "agents" | "prs" | "tasks" | "kept"> & {
  assignments: Assignment[];
};

export const startedProfile = (id: ProfileId) =>
  id === "findings-fixer"
    ? "you sent the findings of a review"
    : "you started " + profiles.find((p) => p.id === id)!.label;

// A plan or a workflow starts an agent without a click, so the owner may not have seen
// the result before it.
export const launchStarts = (
  assignments: Assignment[],
  projects: Pick<DuckyProject, "id" | "repository">[],
): Start[] =>
  assignments.flatMap((a): Start[] => {
    if (a.status !== "started" || a.planned || a.workflow) return [];
    const start = {
      at: a.askedAt ?? a.createdAt,
      what: a.botId ? "you started a bot" : startedProfile(a.profile),
    };
    if (a.taskId) return [{ ...start, on: { taskId: a.taskId } }];
    const repository = projects.find((p) => p.id === a.projectId)?.repository;
    return a.prNumber && repository
      ? [{ ...start, on: { repository, number: a.prNumber } }]
      : [];
  });

export const publicationStarts = (publications: Publication[]): Start[] =>
  publications.flatMap((p) =>
    p.status === "started"
      ? [
          {
            at: p.createdAt,
            what: p.prNumber
              ? "you asked an agent to push its work"
              : "you asked an agent to open a pull request",
            on: p.taskId ? { taskId: p.taskId } : { agentId: p.agentId },
          },
        ]
      : [],
  );

const launchOf = (agent: Agent, { assignments }: Work) =>
  assignments.find((a) => a.requestId === agent.launchId);

// The tasks and pull requests of what the agent did last. A reused agent has the
// branch and the task of earlier work too, so only its last launch counts.
function subjectOf(agent: Agent, data: Work) {
  const known = { ...data, assignments: [] };
  const launch = launchOf(agent, data);
  if (!launch?.existingAgentId)
    return {
      taskIds: assignedTaskIds(agent, known),
      pulls: agentPulls(agent, known),
    };
  const { taskId, prNumber } = launch;
  const last = {
    ...agent,
    ...{ taskId, prNumber, taskLinks: undefined, branchPRs: undefined },
  };
  const linked = agentPRs(last, data.prs).flatMap((pr) => [
    ...(pr.taskIds ?? [pr.taskId]),
    ...data.tasks.filter((task) => linksTask(pr, task)).map(({ id }) => id),
  ]);
  return {
    taskIds: [...new Set([taskId, ...linked])].filter((id) => id !== undefined),
    pulls: agentPulls(last, known),
  };
}

type Subject = ReturnType<typeof subjectOf>;

// Whether the owner still has to choose between this agent and another one.
function isCompared(agent: Agent, data: Work) {
  const id = launchOf(agent, data)?.comparison?.id;
  if (!id) return false;
  const pair = data.assignments.filter(
    (a) =>
      a.comparison?.id === id &&
      a.agentId &&
      // A tool can list a new agent late.
      (justLaunched(a) || data.agents.some((b) => b.id === a.agentId)),
  );
  if (pair.length < 2) return false;
  const kept = data.kept?.[pair[0].taskId!];
  const choice =
    kept && data.assignments.find((a) => a.comparison && a.agentId === kept);
  if (!choice) return true;
  // A task has one kept result, so a later choice settles the earlier pairs too.
  return (
    choice.comparison!.id !== id &&
    !pair.every((a) => Date.parse(a.createdAt) < Date.parse(choice.createdAt))
  );
}

function placeOf({ on }: Start, { taskIds, pulls }: Subject, data: Work) {
  let task: string | undefined;
  let pull: { repository: string; number: number } | undefined;
  if ("taskId" in on) task = on.taskId;
  else if ("number" in on) pull = on;
  else {
    const asked = data.agents.find((a) => a.id === on.agentId);
    const subject = asked && subjectOf(asked, data);
    // With several, Ducky cannot tell which one the request was about.
    if (subject?.taskIds.length === 1) [task] = subject.taskIds;
    else if (subject?.pulls.length === 1 && !subject.taskIds.length)
      pull = {
        repository: repositoryOf(subject.pulls[0].url)!,
        number: subject.pulls[0].number,
      };
  }
  if (task) return taskIds.includes(task) ? "task" : undefined;
  return pull &&
    pulls.some(
      (p) =>
        p.number === pull.number &&
        repositoryOf(p.url) === pull.repository.toLowerCase(),
    )
    ? "pull request"
    : undefined;
}

// The agents that ended before the owner started something new on the same work.
export function findCleared(data: Work, starts: Start[]): Clearing[] {
  const latest = starts.toSorted((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return data.agents.flatMap((agent) => {
    if (!canClear(agent) || isCompared(agent, data)) return [];
    const subject = subjectOf(agent, data);
    for (const start of latest) {
      if (!(Date.parse(agent.updatedAt) < Date.parse(start.at))) break;
      const place = placeOf(start, subject, data);
      if (place)
        return [
          {
            agentId: agent.id,
            at: start.at,
            reason: `${start.what} on this ${place} after it`,
          },
        ];
    }
    return [];
  });
}

// A failure needs an answer even after it was read.
const canClear = (agent: Agent) =>
  agent.status === "failed" || agentOutcome(agent) === "agent-finished";

export function withCleared(agents: Agent[], clearings: Clearing[]): Agent[] {
  const known = new Map(clearings.map((c) => [c.agentId, c]));
  return agents.map((agent) => {
    const found = known.get(agent.id);
    return found?.reason &&
      canClear(agent) &&
      Date.parse(agent.updatedAt) < Date.parse(found.at)
      ? { ...agent, cleared: found.reason }
      : agent;
  });
}
