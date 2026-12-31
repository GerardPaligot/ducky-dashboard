import { type ComputerId } from "./places.ts";
import {
  limits,
  type LimitRequest,
  type Limits,
  type ProjectLimits,
  type Queue,
} from "./schema/limits.ts";

export const runningName = "Agents at the same time";
export const reviewersName = "Reviewers for one task";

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

// How many agents can work at the same time on a computer.
export const runningOn = (limits: Limits, computer?: ComputerId) =>
  computer
    ? (limits.computers?.find((c) => c.id === computer)?.running ??
      firstLimits.running)
    : limits.running;

export function withLimit(
  limits: Limits = firstLimits,
  request: LimitRequest,
): Limits {
  if (request.type === "mac") return { ...limits, running: request.running };
  if (request.type === "computer") {
    const { id, running } = request;
    const others = (limits.computers ?? []).filter((c) => c.id !== id);
    return { ...limits, computers: [...others, { id, running }] };
  }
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

// An agent that has a place, or waits for one: the checkout of its project, which is absent
// once that is gone, and its computer, which is absent for this Mac.
export type Place = { sourceId?: string; computer?: ComputerId };

// Why an agent of this checkout cannot start now. Undefined when there is a place.
export function noPlaceFor(
  start: Place & { sourceId: string },
  limits: Limits,
  taken: Place[],
  // The starts that have waited longer, the longest first.
  earlier: Place[],
  // What the owner calls another computer.
  name = "another computer",
):
  | { by: NonNullable<Queue["by"]>; full?: ComputerId; note: string }
  | undefined {
  const own = ({ sourceId }: Place) =>
    (sourceId && limitsOf(limits, sourceId).running) || Infinity;
  const inProject = (places: Place[], { sourceId }: Place) =>
    places.filter((place) => place.sourceId === sourceId).length;
  const onComputer = (places: Place[], { computer }: Place) =>
    places.filter((place) => place.computer === computer).length;
  const most = ({ computer }: Place) => {
    const limit = runningOn(limits, computer);
    return limit === "none" ? Infinity : limit;
  };
  // With both, only the limit of the computer holds back the other projects too.
  const reached = (places: Place[], one: Place) =>
    onComputer(places, one) >= most(one)
      ? "mac"
      : inProject(places, one) >= own(one)
        ? "project"
        : undefined;
  const given = [...taken];
  // One that waits only for its own project leaves its place to the next one.
  for (const one of earlier) if (!reached(given, one)) given.push(one);
  const by = reached(given, start);
  if (!by) return;
  const { computer } = start;
  const isFull = by === "mac";
  const count = (isFull ? onComputer : inProject)(taken, start);
  const limit = (isFull ? most : own)(start);
  const where = !isFull
    ? "in this project"
    : computer
      ? "on " + name
      : "on this Mac";
  const agents = limit === 1 ? "agent is" : "agents are";
  return {
    by,
    ...(by === "mac" && computer && { full: computer }),
    note:
      count > limit
        ? `${count} agents are running ${where}, and the limit is ${limit} now.`
        : `${count} of ${limit} ${agents} running ${where}` +
          (count < limit
            ? ", and a start that waited longer goes first."
            : "."),
  };
}
