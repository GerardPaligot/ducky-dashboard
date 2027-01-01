import {
  agentIdOf,
  endedLaunch,
  endOf,
  hasRested,
  launchesOn,
  settledAfter,
  since,
  type Pull,
  type Work,
} from "./launches.ts";
import { type Fix } from "./schema/conflicts.ts";
import { type Assignment } from "./schema/launch.ts";
import { type PR } from "./schema/pulls.ts";

function latestFix(pr: Pull, work: Work) {
  const [launch] = launchesOn(pr, ["conflict-fixer"], work);
  if (!launch || launch.done || launch.status === "failed") return;
  return { launch, end: endOf(launch, work) };
}

export function isFixing(pr: Pull, work: Work) {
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
    return !pr.conflictsUnsure && hasRested(end, launch.shown)
      ? [{ url: pr.url, state: "remain", agentId }]
      : [];
  });

// The latest fix with what this answer teaches about it, or nothing new. `pr` must
// hold its own answer, not the last known one.
export function settledFix(pr: PR, work: Work): Assignment | undefined {
  const [last] = launchesOn(pr, ["conflict-fixer"], work);
  if (last?.done) return endedLaunch(last, work);
  const fix = latestFix(pr, work);
  if (!fix) return;
  const { launch, end } = fix;
  // An older list can hold the commit before the revision of the launch.
  const pushed =
    !!pr.headRefOid &&
    pr.headRefOid !== launch.revision &&
    since(Date.parse(launch.createdAt)) > settledAfter;
  if (pr.conflicts === false && (pushed || hasRested(end, launch.shown)))
    return { ...launch, done: true };
  return endedLaunch(launch, work);
}
