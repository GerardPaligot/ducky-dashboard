import { answererOf, chiefOf } from "./blocked.ts";
import { checkState, lastCheck, mergingOf } from "./final.ts";
import { ownerHours } from "./schema/later.ts";
import { type Approving } from "./schema/checks.ts";
import { type Snapshot } from "./schema/snapshot.ts";
import { type ShownRun } from "./schema/workflows.ts";
import { botsAt, workflowOf } from "./workflows-bots.ts";

// Who approves the designs of a checkout now. `chosen` is what the owner chose, if anything.
export function approverOf(
  sourceId: string,
  { bots, workflows }: Pick<Snapshot, "bots" | "workflows">,
): { by: Approving["by"]; chosen?: Approving["by"]; why: string } {
  const { final, on } = workflowOf(workflows?.saved, sourceId);
  const chosen = workflows?.approving?.find((a) => a.sourceId === sourceId)?.by;
  const chief = chiefOf(bots, sourceId, final);
  const you = (why: string) => ({ by: "you" as const, chosen, why });
  if (chosen === "you") return you("You approve each design.");
  if (!chief)
    return you(
      "You approve each design, because this project has no Chief of Staff.",
    );
  if (!on)
    return you(
      "You approve each design, because the workflow of this project is off.",
    );
  if (chosen === "later")
    return {
      ...{ by: chosen, chosen },
      why: `You approve each design. After ${ownerHours} hours without an answer, ${chief.name} decides.`,
    };
  return { by: "lead", chosen, why: `${chief.name} approves each design.` };
}

// Whether a project lets Ducky merge, also what already started: the owner chose it, and
// a teammate still does the final check.
export const letsMerge = (
  sourceId: string,
  { bots, workflows }: Pick<Snapshot, "bots" | "workflows">,
) =>
  botsAt("final", workflowOf(workflows?.saved, sourceId), bots).length > 0 &&
  mergingOf(workflows?.merging, sourceId).by === "lead";

// Whether Ducky merges the next tasks of a project after the answer "Merge".
export const mergesItself = (
  sourceId: string,
  data: Pick<Snapshot, "bots" | "workflows">,
) =>
  workflowOf(data.workflows?.saved, sourceId).on && letsMerge(sourceId, data);

// Who answers the blocked agents of a project now. Without a Chief of Staff or without its
// workflow, the owner.
export function answererNow(
  sourceId: string,
  {
    bots,
    follows,
    workflows,
  }: Pick<Snapshot, "bots" | "follows" | "workflows">,
) {
  const { final, on } = workflowOf(workflows?.saved, sourceId);
  const { answering } = workflows ?? {};
  return on && chiefOf(bots, sourceId, final)
    ? answererOf({ answering, follows }, sourceId)
    : "you";
}

// Whether the Chief of Staff answers them, without the owner first.
export const answersItself = (
  sourceId: string,
  data: Parameters<typeof answererNow>[1],
) => answererNow(sourceId, data) === "lead";

// Who merged the pull request of a workflow after its final check, if someone did.
export function mergerOf(run: Pick<ShownRun, "checks">) {
  const last = lastCheck(run);
  const state = last && checkState(last);
  return state?.kind === "merged" ? state.by : undefined;
}
