import type { CodeWords } from "../services/contract.ts";
import { codeName, codeOf, codeServices } from "../services/index.ts";
import { type Agent } from "./schema/agents.ts";
import { type DuckyProject } from "./schema/projects.ts";
import { type PR } from "./schema/pulls.ts";
import { type Snapshot } from "./schema/snapshot.ts";
import { type Task } from "./schema/tasks.ts";
import { hasEveryPull, inProject } from "./tasks.ts";

const firstOf = <T>(find: (code: CodeWords) => T | undefined) => {
  for (const code of codeServices()) {
    const found = find(code);
    if (found !== undefined) return found;
  }
};

// The repository of a pull request, by its address and in lower case.
export const repositoryOf = (url: string) =>
  firstOf(({ pull }) => pull.repositoryOf(url));

// The service of a pull request, as a sentence names it.
export const codeNameAt = (url: string) => codeName(repositoryOf(url));

export const numberOf = (url: string) => Number(url.split("/").at(-1));

export const pullAt = (repository: string, number: number | string) =>
  codeOf(repository).pull.url(repository, number);

export const isPullUrl = (url: string) =>
  codeServices().some(({ pull }) => pull.isUrl(url));

// Whether this is a pull request of the repository, also after it got another name.
export const isAt = (
  { number, url }: Pick<PR, "number" | "url">,
  repository: string,
) => url.toLowerCase() === pullAt(repository, number).toLowerCase();

// The repository at an address of Git.
export const repositoryAt = (address: string) =>
  firstOf(({ atRemote }) => atRemote(address));

// Why the pull requests were not read: of one repository, or of any.
export const pullsProblem = (
  errors: Snapshot["errors"],
  ...repositories: string[]
) =>
  (repositories.length ? repositories.map(codeOf) : codeServices())
    .map((code) => errors[code.errors])
    .find(Boolean);

// One that merges such a branch is a release, not a change to build on.
export const longLived = new Set(["main", "master", "develop"]);

// The PR an agent's number refers to. A bare number is only trusted when no other
// repository's PR shares it, so list order never decides the match.
export function agentPR<P extends Pick<PR, "number" | "url">>(
  agent: Pick<Agent, "prNumber" | "prRepository">,
  prs: P[],
): P | undefined {
  if (!agent.prNumber) return undefined;
  const sameNumber = prs.filter((p) => p.number === agent.prNumber);
  if (agent.prRepository) {
    const repository = agent.prRepository.toLowerCase();
    return sameNumber.find((p) => repositoryOf(p.url) === repository);
  }
  return sameNumber.length === 1 ? sameNumber[0] : undefined;
}

// Branch names repeat across repositories and forks.
export const onBranch = (
  { branch, branchRepository }: Pick<Agent, "branch" | "branchRepository">,
  pr: PR,
) =>
  !!branch &&
  !!branchRepository &&
  pr.isCrossRepository === false &&
  pr.branch === branch &&
  repositoryOf(pr.url) === branchRepository.toLowerCase();

// Several agents can share a branch, and one branch can have several PRs.
export function agentPRs(agent: Agent, prs: PR[]): PR[] {
  const named = agentPR(agent, prs);
  return prs.filter((p) => p === named || agent.branchPRs?.includes(p.url));
}

// The pull requests that an agent works on. Without one of its own, it is the only
// one of its task.
export function agentPulls(
  agent: Agent,
  data: Pick<Snapshot, "assignments" | "prs" | "tasks">,
): PR[] {
  if (agent.chat) return [];
  const own = agentPRs(agent, data.prs);
  // One of its own that is not listed must not send it to another.
  if (own.length || agent.prNumber || agent.branchPRs?.length) return own;
  return assignedTaskIds(agent, data).flatMap((id) => {
    const all = taskPRs(id, data);
    return all.length === 1 ? all : [];
  });
}

export function linksTask(pr: PR, task: Pick<Task, "id" | "prUrls">): boolean {
  return (
    pr.taskId === task.id ||
    !!pr.taskIds?.includes(task.id) ||
    !!task.prUrls?.includes(pr.url.toLowerCase())
  );
}

export function taskPRs(
  taskId: string,
  data: Pick<Snapshot, "tasks" | "prs">,
): PR[] {
  const task = data.tasks.find((t) => t.id === taskId) ?? { id: taskId };
  return data.prs.filter((pr) => linksTask(pr, task));
}

export function taskIds(agent: Agent, data: Pick<Snapshot, "assignments">) {
  if (agent.chat) return [];
  return [
    ...new Set([
      ...(agent.taskId ? [agent.taskId] : []),
      ...(agent.taskLinks ?? []).map((link) => link.taskId),
      ...(data.assignments ?? [])
        .filter((a) => a.agentId === agent.id)
        .flatMap((a) => (a.taskId ? [a.taskId] : [])),
    ]),
  ];
}

// Excludes tasks suggested only by a matching name.
export const assignedTaskIds = (
  agent: Agent,
  data: Pick<Snapshot, "assignments">,
) =>
  taskIds(
    {
      ...agent,
      taskLinks: agent.taskLinks?.filter((link) => link.via !== "name"),
    },
    data,
  );

// The agents of each pull request, by its URL. The running ones come first,
// then the most recent.
export function prAgents(data: Snapshot) {
  const found = new Map<string, Agent[]>();
  const running = (agent: Agent) => Number(agent.status === "running");
  const updated = (agent: Agent) => Date.parse(agent.updatedAt) || 0;
  const agents = [...data.agents].sort(
    (a, b) => running(b) - running(a) || updated(b) - updated(a),
  );
  for (const agent of agents) {
    for (const url of new Set(agentPulls(agent, data).map((p) => p.url)))
      found.set(url, [...(found.get(url) ?? []), agent]);
  }
  return found;
}

// The tasks of a pull request and of its agents.
export const pullTaskIds = (pr: PR, agents: Agent[], data: Snapshot) => [
  ...new Set([
    ...data.tasks.filter((t) => linksTask(pr, t)).map((t) => t.id),
    ...agents.flatMap((a) => assignedTaskIds(a, data)),
  ]),
];

// The lists can lack a task that an agent has.
export const isTaskOf = (
  project: DuckyProject,
  id: string,
  { tasks }: Pick<Snapshot, "tasks">,
) =>
  inProject(
    tasks.find((t) => t.id === id) ?? { id, title: "", url: "" },
    project,
  );

// A project with the tasks of its repository, or without a list, holds every pull request there.
export const isPullOf = (
  project: DuckyProject,
  pr: PR,
  taskIds: string[],
  data: Pick<Snapshot, "tasks">,
) =>
  repositoryOf(pr.url) === project.repository.toLowerCase() &&
  (hasEveryPull(project) || taskIds.some((id) => isTaskOf(project, id, data)));

type Project = NonNullable<Task["projects"]>[number];

export type WorkspaceLink = {
  id: string;
  name: string;
  agents: Agent[];
  projects: (Project & { via: "name" | "task" })[];
};

export function normalizedName(name: string) {
  return name.trim().replace(/\s+/gu, " ").toLowerCase();
}

export function workspaceLinks(data: Snapshot): WorkspaceLink[] {
  const groups = new Map<string, WorkspaceLink>();
  for (const agent of data.agents) {
    const workspace = agent.workspace ?? { id: "", name: "No workspace" };
    let group = groups.get(workspace.id);
    if (!group) {
      group = { ...workspace, agents: [], projects: [] };
      groups.set(group.id, group);
    }
    group.agents.push(agent);
  }
  for (const group of groups.values()) {
    if (!group.id) continue;
    const ids = new Set(
      group.agents.flatMap(
        (agent) =>
          agent.taskLinks?.map((link) => link.taskId) ?? [agent.taskId],
      ),
    );
    const memberships = new Map<string, Project>();
    const matches = new Map<string, Project>();
    for (const task of data.tasks) {
      for (const project of task.projects ?? []) {
        if (
          ids.has(task.id) &&
          (!memberships.has(project.id) || !project.inherited)
        )
          memberships.set(project.id, project);
        if (normalizedName(group.name) === normalizedName(project.name))
          matches.set(project.id, project);
      }
    }
    group.projects = Array.from(memberships.values(), (p) => ({
      ...p,
      via: "task",
    }));
    if (matches.size === 1) {
      for (const match of matches.values()) {
        if (!memberships.has(match.id))
          group.projects.push({ ...match, via: "name" });
      }
    }
  }
  return [...groups.values()];
}
