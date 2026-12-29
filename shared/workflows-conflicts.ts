import { isLaunchBranch } from "./launch.ts";
import { conflictLimit } from "./schema/launch.ts";
import { type PR } from "./schema/pulls.ts";
import { type Snapshot } from "./schema/snapshot.ts";
import { type ShownRun } from "./schema/workflows.ts";
import { workflowOf } from "./workflows-bots.ts";
import { goesOn, isReviewing, isWatching } from "./workflows-runs.ts";

type Conflicted = Pick<
  PR,
  "url" | "branch" | "isCrossRepository" | "draft" | "intoDefault"
>;

type Watched = Pick<Snapshot, "workflows" | "projects" | "plans" | "fixes">;

const isBeingFixed = (url: string, fixes: Watched["fixes"]) =>
  !!fixes?.some(
    (f) => f.url.toLowerCase() === url.toLowerCase() && f.state === "fixing",
  );

// The workflow that can fix the conflicts of this pull request.
const solverOf = (pr: Conflicted, { workflows }: Watched) =>
  workflows?.runs.find(
    (r) =>
      !r.dismissed &&
      r.conflicts &&
      // It keeps its pull request only once the author ended. Until then, only its own
      // branch leads to it.
      (r.pull
        ? r.pull.url.toLowerCase() === pr.url.toLowerCase()
        : isLaunchBranch(r.id, pr.branch) && pr.isCrossRepository === false),
  );

// Whether a workflow takes care of the conflicts of this pull request, so they do not
// need the owner. `data` is the overview.
export function handlesConflicts(pr: Conflicted, data: Watched) {
  const run = solverOf(pr, data);
  if (!run || !(goesOn(run) || isWatching(run))) return false;
  const { state } = run;
  if (
    state.kind === "waiting" &&
    state.step === "conflicts" &&
    isBeingFixed(pr.url, data.fixes)
  )
    return true;
  const project = data.projects?.find((p) => p.id === run.projectId);
  return (
    !!project &&
    workflowOf(data.workflows?.saved, project.sourceId).on &&
    !data.plans?.paused &&
    !pr.draft &&
    pr.intoDefault !== false
  );
}

// Whether it also starts another fix. At its limit, it takes the conflicts once more,
// only to stop and ask for the owner.
export const solvesConflicts = (pr: Conflicted, data: Watched) =>
  handlesConflicts(pr, data) &&
  solverOf(pr, data)!.conflicts!.requestIds.length < conflictLimit;

// What the task says about conflicts that came during a review or a fix, which goes on.
// `you` is set when nobody else fixes them. `data` is the overview.
export function conflictsNote(
  { pull, state, steps }: Pick<ShownRun, "pull" | "state" | "steps">,
  data: Watched & Pick<Snapshot, "prs">,
): { text: string; you: boolean } | undefined {
  if (!pull || state.kind !== "waiting") return;
  // Conflicts from before the first review are solved before it starts.
  const reviewing = state.step === "review" && steps.some(isReviewing);
  if (state.step !== "fix" && !reviewing) return;
  const url = pull.url.toLowerCase();
  const pr = data.prs.find((p) => p.url.toLowerCase() === url);
  if (!pr?.conflicts || pr.conflictsUnsure || isBeingFixed(url, data.fixes))
    return;
  const you = !solvesConflicts(pr, data);
  return {
    text:
      "The pull request also has conflicts. " +
      (you
        ? "No bot fixes them now, so you have to do it."
        : "Ducky fixes them after this step."),
    you,
  };
}
