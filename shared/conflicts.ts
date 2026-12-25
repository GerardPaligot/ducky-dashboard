import { justLaunched } from "./launch.ts";
import { repositoryOf } from "./links.ts";
import { type Agent } from "./schema/agents.ts";
import { type Fix } from "./schema/conflicts.ts";
import { type Assignment } from "./schema/launch.ts";
import { type DuckyProject } from "./schema/projects.ts";
import { type PR } from "./schema/pulls.ts";
import { type Snapshot } from "./schema/snapshot.ts";

type Work = {
  agents: Pick<Agent, "id" | "status" | "updatedAt">[];
  // Those of every project, because two can share a repository.
  assignments?: Assignment[];
  projects?: Pick<DuckyProject, "id" | "repository">[];
  errors: Snapshot["errors"];
};

// A tool can list a new agent as idle before it starts.
const startsWithin = 60_000;

// The lists of GitHub are cached for a minute, so a younger answer can be about
// the commit before the push.
const settledAfter = 2 * 60_000;

const since = (time: number) => Date.now() - time;

const agentIdOf = (launch: Assignment) =>
  launch.agentId ?? launch.existingAgentId;

const agentOf = (launch: Assignment, { agents }: Work) =>
  agents.find((a) => a.id === agentIdOf(launch));

// When the agent of a fix stopped. Undefined while it works, or may work.
function endOf(launch: Assignment, work: Work) {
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

function latestFix({ url, number }: Pick<PR, "url" | "number">, work: Work) {
  const repository = repositoryOf(url);
  const here = new Set(
    work.projects
      ?.filter((p) => p.repository.toLowerCase() === repository)
      .map((p) => p.id),
  );
  const [launch] = (work.assignments ?? [])
    .filter(
      (a) =>
        a.profile === "conflict-fixer" &&
        a.prNumber === number &&
        here.has(a.projectId),
    )
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  if (!launch || launch.done || launch.status === "failed") return;
  return { launch, end: endOf(launch, work) };
}

export function isFixing(pr: Pick<PR, "url" | "number">, work: Work) {
  const fix = latestFix(pr, work);
  return !!fix && fix.end === undefined;
}

// What to say about the latest fix of each pull request that has conflicts.
export const fixesOf = (prs: PR[], work: Work): Fix[] =>
  prs.flatMap((pr): Fix[] => {
    const fix = pr.conflicts && latestFix(pr, work);
    if (!fix) return [];
    const { launch, end } = fix;
    const agentId = agentIdOf(launch);
    if (end === undefined) return [{ url: pr.url, state: "fixing", agentId }];
    return !pr.conflictsUnsure && since(end) > settledAfter
      ? [{ url: pr.url, state: "remain", agentId }]
      : [];
  });

// The latest fix with what this answer teaches about it, or nothing new. `pr` must
// hold its own answer, not the last known one.
export function settledFix(pr: PR, work: Work): Assignment | undefined {
  const fix = latestFix(pr, work);
  if (!fix) return;
  const { launch, end } = fix;
  const rested = end !== undefined && since(end) > settledAfter;
  // An older list can hold the commit before the revision of the launch.
  const pushed =
    !!pr.headRefOid &&
    pr.headRefOid !== launch.revision &&
    since(Date.parse(launch.createdAt)) > settledAfter;
  if (pr.conflicts === false && (pushed || rested))
    return { ...launch, done: true };
  // An agent that is not listed can come back and still be at work.
  if (rested && !launch.ended && agentOf(launch, work))
    return { ...launch, ended: true };
}
