import {
  limits,
  type LimitRequest,
  type Limits,
  type ProjectLimits,
  type Queue,
} from "./schema/limits.ts";

export const runningName = "Agents at the same time";
export const reviewersName = "Reviewers for one pull request";

// What applies until the owner changes it.
export const firstLimits: Limits = limits.parse({ running: 3, projects: [] });
const firstReviewers = 6;

export const limitsOf = (
  { projects }: Limits = firstLimits,
  sourceId: string,
): ProjectLimits =>
  projects.find((p) => p.sourceId === sourceId) ?? {
    sourceId,
    reviewers: firstReviewers,
  };

export function withLimit(
  limits: Limits = firstLimits,
  request: LimitRequest,
): Limits {
  if (request.type === "mac") return { ...limits, running: request.running };
  if (request.type === "account")
    return { ...limits, account: request.account };
  const { sourceId } = request;
  const { running, reviewers } = limitsOf(limits, sourceId);
  const next: ProjectLimits =
    request.type === "reviewers"
      ? { sourceId, running, reviewers: request.reviewers }
      : {
          ...{ sourceId, reviewers },
          running: request.running === "same" ? undefined : request.running,
        };
  const others = limits.projects.filter((p) => p.sourceId !== sourceId);
  return { ...limits, projects: [...others, next] };
}

// Why an agent of this checkout cannot start now. Undefined when there is a place.
export function noPlaceFor(
  sourceId: string,
  limits: Limits,
  // The checkout of each agent that has a place. Absent once its project is gone.
  taken: (string | undefined)[],
  // The checkouts of the starts that have waited longer, the longest first.
  earlier: string[],
): { by: NonNullable<Queue["by"]>; note: string } | undefined {
  const own = (id: string) => limitsOf(limits, id).running;
  const inProject = (places: typeof taken, id: string) =>
    places.filter((place) => place === id).length;
  // With both, only the limit of the Mac holds back the other projects too.
  const reached = (places: typeof taken, id: string) =>
    limits.running !== "none" && places.length >= limits.running
      ? "mac"
      : inProject(places, id) >= (own(id) ?? Infinity)
        ? "project"
        : undefined;
  const given = [...taken];
  // One that waits only for its own project leaves its place to the next one.
  for (const id of earlier) if (!reached(given, id)) given.push(id);
  const by = reached(given, sourceId);
  if (!by) return;
  const [count, limit, where] =
    by === "mac"
      ? [taken.length, Number(limits.running), "on this Mac"]
      : [inProject(taken, sourceId), own(sourceId)!, "in this project"];
  const agents = limit === 1 ? "agent is" : "agents are";
  return {
    by,
    note:
      count > limit
        ? `${count} agents are running ${where}, and the limit is ${limit} now.`
        : `${count} of ${limit} ${agents} running ${where}` +
          (count < limit
            ? ", and a start that waited longer goes first."
            : "."),
  };
}
