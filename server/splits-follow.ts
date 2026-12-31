import {
  completionState,
  describeCompletion,
  isOver,
  lastEvent,
  resultOf,
} from "../shared/completions.ts";
import { type Part, type Split } from "../shared/schema/splits.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { type Following } from "./roadmaps-follow.ts";
import { type Stores } from "./storage/index.ts";

type Followed = Awaited<ReturnType<Following["follow"]>>;

// What became of a part that started. In a plan, a step without a pull request needs the owner
// as soon as another one waits for its merge. A part can also say that it needs no change, and
// then the owner ends it with Done.
export const createPartFollowing = (
  {
    completions,
    workflows,
    written,
  }: Pick<Stores, "completions" | "workflows" | "written">,
  { follow }: Pick<Following, "follow">,
) =>
  async function followPart(
    { parts, projectId }: Pick<Split, "parts" | "projectId">,
    part: Part,
    catalog: Catalog,
  ): Promise<Followed> {
    const { requestId } = part.launch;
    const asStep = () =>
      follow({ projectId, steps: parts }, part, catalog, { needsMerge: true });
    // Its workflow can see the merge first, and that merge also ends the work. The next part
    // still has to wait until its own start has this merge.
    if (part.pull || workflows.run(requestId)?.pull) return asStep();
    const value = completions.get(requestId);
    if (
      (value && lastEvent(value)?.kind === "completed") ||
      written.get(part.taskId)?.doneAt
    )
      return { finished: true, state: { kind: "done" } };
    // The check still reads the result, and then the owner does. So a result alone is never
    // the end of the part.
    if (!value || !resultOf(value) || isOver(value)) return asStep();
    const { needsYou, reason } = describeCompletion(value);
    const rests =
      needsYou ||
      ["asks", "kept", "stopped"].includes(completionState(value).kind);
    return {
      finished: part.finished,
      state: rests
        ? {
            ...{ kind: "held", told: true },
            reason: reason ?? "It found nothing to change. Read its result.",
          }
        : { kind: "working", note: "Ducky checks its result." },
    };
  };
