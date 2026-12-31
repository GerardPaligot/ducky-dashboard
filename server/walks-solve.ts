import { firstOf } from "../shared/launch.ts";
import { needsOwner } from "../shared/roadmaps.ts";
import { type WalkStep } from "../shared/schema/splits.ts";
import { decisionOn } from "./decisions.ts";
import { seenBy } from "./linked.ts";
import { uncheckedTools } from "./messages.ts";
import { type Catalog, type Directory } from "./orchestrators/index.ts";
import { withNewIds } from "./roadmaps-shape.ts";
import { ok, refuse, type Answer } from "./route.ts";
import { type Stores } from "./storage/index.ts";

// How a plan or a split reads and changes the step that the owner looked at.
type Holder = {
  // What to say when the step is not as the page showed it.
  changed: string;
  projectId: () => string | undefined;
  // The step, while it accepts this click.
  find: () => WalkStep | undefined;
  changeStep: (change: Partial<WalkStep>) => void;
  // What became of its work. Absent for an agent that only reads.
  catchUp?: (
    step: WalkStep,
    catalog: Catalog,
  ) => Promise<Partial<WalkStep> | undefined>;
};

// Tries a step again, or leaves it out. The same for a plan and for a split.
export function createSolving(
  {
    designs,
    projects,
    workflows,
  }: Pick<Stores, "designs" | "projects" | "workflows">,
  directory: Directory,
) {
  return async function solve(
    type: "retry" | "leave",
    launchId: string,
    { catchUp, changed, changeStep, find, projectId }: Holder,
  ): Promise<Answer> {
    const step = find();
    if (!step) return refuse(409, changed);
    if (type === "leave") {
      changeStep({ state: { kind: "left" } });
      return ok();
    }
    if (step.state.kind === "stopped" && step.state.lost)
      return refuse(409, "Choose Go on without it, or leave it out.");
    const again = {
      ...{ state: { kind: "waiting" as const }, again: true as const },
      since: new Date().toISOString(),
    };
    const first = projects.assignment(firstOf(step.launch).requestId);
    const design = projects.assignment(launchId)
      ? undefined
      : designs.ofWork(launchId);
    if (design && !decisionOn(design, projects))
      return refuse(
        409,
        "The design of this step has no approval yet. Decide about it first, or stop it.",
      );
    // Nothing started, so there is nothing to start twice.
    if (step.state.kind === "stopped" && !first) {
      changeStep(again);
      return ok();
    }
    const catalog = await directory();
    const linked = projects.list().find((p) => p.id === projectId());
    const { errors, reasons } = linked ? seenBy(linked, catalog) : catalog;
    if (errors.length)
      return refuse(502, uncheckedTools({ ...catalog, errors, reasons }));
    const launched = [launchId, first?.requestId];
    const agentIds = launched.map(
      (id) => id && projects.assignment(id)?.agentId,
    );
    if (
      catalog.agents.some(
        (a) =>
          (agentIds.includes(a.id) ||
            (a.launchId && launched.includes(a.launchId))) &&
          ["running", "waiting"].includes(a.status),
      )
    )
      return refuse(409, "Its agent still works. Stop it first, or wait.");
    if (catchUp) {
      const late = await catchUp(step, catalog);
      if (!late?.state)
        return refuse(
          502,
          "Ducky could not check what became of this step. Try again in a minute.",
        );
      if (!find()) return refuse(409, changed);
      // Its work can have gone on since the last check.
      if (!needsOwner(late.state)) {
        changeStep(late);
        return refuse(409, changed);
      }
    } else if (!find()) return refuse(409, changed);
    const launch = withNewIds(step.launch);
    changeStep({ ...again, launch, finished: undefined, pull: undefined });
    // What started from its code waits for the new one, or it would wait forever.
    workflows.moveEarly(launchId, launch.requestId);
    designs.moveEarly(launchId, launch.requestId);
    return ok();
  };
}
