import { justLaunched } from "./launch.ts";
import { repositoryOf } from "./links.ts";
import { type Agent } from "./schema/agents.ts";
import { type Assignment } from "./schema/launch.ts";
import { type ProfileId } from "./schema/profiles.ts";
import { type DuckyProject } from "./schema/projects.ts";
import { type PR } from "./schema/pulls.ts";
import { type Snapshot } from "./schema/snapshot.ts";
import { orchestratorNames, type OrchestratorId } from "./schema/tools.ts";

export type Work = {
  agents: Pick<Agent, "id" | "status" | "updatedAt">[];
  // Those of every project, because two can share a repository.
  assignments?: Assignment[];
  projects?: Pick<DuckyProject, "id" | "repository">[];
  errors: Snapshot["errors"];
};

export type Pull = Pick<PR, "url" | "number">;

// A tool can list a new agent as idle before it starts.
const startsWithin = 60_000;

// The lists of the code service are cached for a minute, so a younger answer can be about
// the commit before the push.
export const settledAfter = 2 * 60_000;

export const since = (time: number) => Date.now() - time;

// Nobody can read what this agent does, so Ducky starts no second one.
export const openedTerminal = (orchestrator: OrchestratorId) =>
  `${orchestratorNames[orchestrator]} opened a terminal in place of a chat, so Ducky cannot read its answer. Look at it there.`;

export const agentIdOf = (launch: Assignment) =>
  launch.agentId ?? launch.existingAgentId;

export const agentOf = (launch: Assignment, { agents }: Work) =>
  agents.find((a) => a.id === agentIdOf(launch));

// When the agent of a launch stopped. Undefined while it works, or may work.
export function endOf(launch: Assignment, work: Work) {
  const { assignments, errors } = work;
  const createdAt = Date.parse(launch.createdAt);
  // What the agent does since is other work.
  if (launch.ended) return createdAt;
  // The tool may show an older state, or not the agent at all.
  if (errors[launch.orchestrator]) return;
  const agent = agentOf(launch, work);
  if (!agent) return justLaunched(launch) ? undefined : createdAt;
  const later = (assignments ?? [])
    .filter((a) => a.existingAgentId === agent.id)
    .map((a) => Date.parse(a.createdAt))
    .filter((time) => time > createdAt);
  if (later.length) return Math.min(...later);
  if (
    ["running", "waiting"].includes(agent.status) ||
    (launch.existingAgentId &&
      launch.previousUpdate === agent.updatedAt &&
      justLaunched(launch)) ||
    since(createdAt) < startsWithin
  )
    return;
  return Math.max(createdAt, Date.parse(agent.updatedAt));
}

// The launches of these profiles on a pull request, the latest first.
export function launchesOn(
  { url, number }: Pull,
  profiles: ProfileId[],
  work: Work,
) {
  const repository = repositoryOf(url);
  const here = new Set(
    work.projects
      ?.filter((p) => p.repository.toLowerCase() === repository)
      .map((p) => p.id),
  );
  return (work.assignments ?? [])
    .filter(
      (a) =>
        profiles.includes(a.profile) &&
        a.prNumber === number &&
        here.has(a.projectId),
    )
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

// Whether the agent of a launch stopped long enough ago for the code service to show its
// work, or its work was seen there. `shown` is the end of the turn whose work was seen.
export const hasRested = (end?: number, shown?: string) =>
  end !== undefined &&
  (since(end) > settledAfter || (!!shown && Date.parse(shown) === end));

// The launch once its agent rested, so that later work of the agent does not look
// like it. An agent that is not listed can come back and still be at work.
export const endedLaunch = (launch: Assignment, work: Work) =>
  !launch.ended &&
  hasRested(endOf(launch, work), launch.shown) &&
  agentOf(launch, work)
    ? { ...launch, ended: true }
    : undefined;
