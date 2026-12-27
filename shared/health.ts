// What the default branch of a project needs, and who repairs it.
import { isLaunchBranch } from "./launch.ts";
import { endOf, type Work } from "./launches.ts";
import { repositoryOf } from "./links.ts";
import { type Health, type HealthState } from "./schema/health.ts";
import { type Assignment } from "./schema/launch.ts";
import { type ProfileId } from "./schema/profiles.ts";
import { type PR } from "./schema/pulls.ts";
import { type Snapshot } from "./schema/snapshot.ts";
import { type ShownRun } from "./schema/workflows.ts";
import { goesOn } from "./workflows.ts";

// CI needs some time to start after a merge.
export const startsWithin = 10 * 60_000;

// The jobs that can repair a default branch: those that write code from what they are
// told, and nothing more special.
export const repairJobs: ProfileId[] = ["auto", "custom"];

export const healthItem = (repository: string) =>
  "Main:" + repository.toLowerCase();

export const healthOf = (
  repository: string | undefined,
  { health }: Pick<Snapshot, "health">,
) =>
  health?.find((h) => h.repository.toLowerCase() === repository?.toLowerCase());

export type Red = Extract<HealthState, { kind: "broken" | "untested" }>;

// What needs the owner or a repair. A branch that passed or that runs is not here.
export const redOf = ({ state }: Pick<Health, "state">): Red | undefined =>
  state.kind === "broken" || state.kind === "untested" ? state : undefined;

export const healthLabel = ({ branch }: Pick<Health, "branch">, red: Red) =>
  red.kind === "broken" ? `${branch} is broken` : `${branch} was not tested`;

// Why nothing merges by itself now. Undefined when a merge can go on.
export function holdsMerges({
  branch,
  state,
}: Pick<Health, "branch" | "state">) {
  switch (state.kind) {
    case "broken":
      return `${branch} is broken. Ducky merges this once it passes again.`;
    case "untested":
      return `${branch} was not tested. Ducky merges this once its checks passed.`;
    case "running":
      return state.red
        ? `${branch} did not pass yet. Ducky merges this once its checks passed.`
        : undefined;
  }
}

export type Repair = {
  launch: Assignment;
  // Its agent or its workflow is at work, or its pull request waits for a merge.
  state: "working" | "open";
  pull?: { number: number; url: string };
};

// The page has all of it in the overview. The server reads what it needs.
type Facts = Work & {
  prs: Pick<PR, "branch" | "isCrossRepository" | "number" | "url">[];
  workflows?: { runs: Pick<ShownRun, "dismissed" | "id" | "state">[] };
};

// The launches that can repair this red branch, the latest first. One from before it broke
// repaired something else.
export function repairsSince(
  { repository, state }: Pick<Health, "repository" | "state">,
  { assignments = [], projects }: Pick<Work, "assignments" | "projects">,
) {
  const red = redOf({ state });
  if (!red) return [];
  const here = new Set(
    projects
      ?.filter((p) => p.repository.toLowerCase() === repository.toLowerCase())
      .map((p) => p.id),
  );
  return assignments
    .filter(
      (a) =>
        a.repair &&
        a.status !== "failed" &&
        here.has(a.projectId) &&
        Date.parse(a.createdAt) > Date.parse(red.since.at),
    )
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

// The repair that goes on for this red branch. One that ended without an open pull
// request repaired nothing.
export function repairOf(
  health: Pick<Health, "repository" | "state">,
  { workflows, prs, ...work }: Facts,
): Repair | undefined {
  const name = health.repository.toLowerCase();
  for (const launch of repairsSince(health, work)) {
    const pr = prs.find(
      (p) =>
        repositoryOf(p.url) === name &&
        p.isCrossRepository === false &&
        isLaunchBranch(launch.requestId, p.branch),
    );
    const pull = pr && { number: pr.number, url: pr.url };
    const run = workflows?.runs.find((r) => r.id === launch.requestId);
    if (
      endOf(launch, work) === undefined ||
      (run && !run.dismissed && goesOn(run))
    )
      return { launch, state: "working", pull };
    if (pull) return { launch, state: "open", pull };
  }
}
