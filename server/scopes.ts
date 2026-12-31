import { type BranchSearch } from "./branch-search.ts";
// The two things that a snapshot can be about, and what only one of them reads.
import { codeOf } from "../services/index.ts";
import { needsDecision } from "../shared/lessons.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { numberOf, repositoryOf } from "../shared/links.ts";
import { type Agent } from "../shared/schema/agents.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type LinkedProject } from "../shared/schema/projects.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type AtWork } from "./at-work.ts";
import { homeOf } from "./located.ts";
import { servicesOf } from "./used.ts";
import { type Projects } from "./services.ts";
import { type AgentHints } from "./sources/sources-reads.ts";

export type Scope =
  // `open` are the repositories of the projects whose page is open now.
  | { kind: "work"; work: AtWork; open: string[] }
  | { kind: "project"; project: LinkedProject };

// What of all the agents and their launches is in the scope.
export function within(
  scope: Scope,
  {
    projects,
    rows,
    assignments,
    openRuns,
    repairs,
    taskOf,
    rootOf,
  }: {
    projects: Projects;
    rows: Agent[];
    assignments: Assignment[];
    // The IDs of the workflows that are not over.
    openRuns: Set<string>;
    // Whether a launch repairs a default branch that is still red.
    repairs: (launch: Assignment) => boolean;
    taskOf: (agent: Agent) => string | undefined;
    rootOf: (agent: Agent) => string;
  },
) {
  if (scope.kind === "project") {
    const { id, sourceId } = scope.project;
    const launched = new Map(
      assignments.flatMap((a) =>
        a.agentId ? [[a.agentId, a.projectId] as const] : [],
      ),
    );
    return {
      rows: rows.filter((agent) =>
        launched.has(agent.id)
          ? launched.get(agent.id) === id
          : homeOf(projects, rootOf(agent)) === sourceId,
      ),
      assignments: assignments.filter((a) => a.projectId === id),
    };
  }
  const { agentIds, taskIds } = scope.work;
  return {
    rows: rows.filter(
      (agent) => agentIds.has(agent.id) || taskIds.has(taskOf(agent) ?? ""),
    ),
    // The launches of what is at work, and those that nobody confirmed yet. The history
    // of the others stays in the database.
    assignments: assignments.filter(
      (a) =>
        (a.agentId ? agentIds.has(a.agentId) : !a.ended) ||
        taskIds.has(a.taskId ?? "") ||
        openRuns.has(a.requestId) ||
        openRuns.has(a.workflow ?? "") ||
        repairs(a),
    ),
  };
}

// The pull requests at work that no list brought: those of the workflows and launches, of
// the addresses that agents and tasks name, and of the branches of the agents.
export async function pullsAtWork(
  search: BranchSearch,
  work: AtWork,
  rows: Agent[],
  urls: string[],
  failed: (repository: string, error: unknown) => void,
): Promise<{ repository: string; number: number }[]> {
  const found = new Map<string, { repository: string; number: number }>();
  const add = (repository: string, number: number) =>
    found.set(repository.toLowerCase() + "#" + number, { repository, number });
  for (const [repository, numbers] of work.pulls)
    numbers.forEach((number) => add(repository, number));
  const known = new Set(
    [...work.pulls.keys()].map((name) => name.toLowerCase()),
  );
  for (const { branchRepository, prRepository, prNumber } of rows) {
    if (branchRepository) known.add(branchRepository.toLowerCase());
    // The one that the agent has, also when only its title names it.
    const repository = prRepository ?? branchRepository;
    if (repository && prNumber) add(repository, prNumber);
  }
  const branches = await Promise.all(
    rows.map((agent) => {
      const { branch, branchRepository, prNumber } = agent;
      return branch && branchRepository && !prNumber
        ? search(branchRepository, branch, agent).catch((error: unknown) => {
            failed(branchRepository, error);
            return [];
          })
        : [];
    }),
  );
  for (const url of [...urls, ...branches.flat()]) {
    const repository = repositoryOf(url);
    if (repository && known.has(repository) && codeOf(repository))
      add(repository, numberOf(url));
  }
  return [...found.values()];
}

export const hintsOf = (rows: Agent[], urls: string[]): AgentHints => ({
  prNumbers: rows.flatMap((a) => (a.prNumber ? [a.prNumber] : [])),
  prUrls: urls,
  branches: rows.flatMap((a) =>
    a.branchRepository && a.branch ? [a.branch] : [],
  ),
});

// A pull request of a list, with what only the personal list says about it.
export const withRequests = (prs: PR[], personal: PR[]): PR[] => {
  const asked = new Set(
    personal.filter((p) => p.reviewRequestedFromMe).map((p) => p.url),
  );
  return prs.map((pr) => ({
    ...pr,
    reviewRequestedFromMe: asked.has(pr.url),
  }));
};

// What one scope reads.
export type Read = Pick<Snapshot, "tasks" | "prs" | "errors" | "taskLists"> & {
  health?: Snapshot["health"];
  states?: Parameters<typeof servicesOf>[3];
  withheld?: string[];
};

// What the owner has to look at, and all of a project at work.
export function askedOfOwner(
  learned: Pick<Snapshot, "compass" | "garden" | "lessons" | "outside">,
  { projectIds }: AtWork,
): typeof learned {
  const here = (r: { projectId: string }) => projectIds.has(r.projectId);
  const { compass, garden, lessons } = learned;
  return {
    ...learned,
    lessons: lessons && {
      ...lessons,
      weekly: [],
      list: lessons.list.filter((l) => here(l) || needsDecision(l)),
    },
    compass: compass?.filter(
      (c) => here(c) || c.state === "proposed" || c.state === "stopped",
    ),
    garden: garden && {
      starts: [],
      cleanups: garden.cleanups.filter(
        (c) => here(c) || c.state.kind === "proposed",
      ),
      looks: garden.looks.filter((l) => here(l) || l.state.kind === "stopped"),
    },
  };
}
