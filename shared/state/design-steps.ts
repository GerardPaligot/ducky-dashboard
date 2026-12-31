import { chiefOf } from "../blocked.ts";
import { isOpen, needsReview } from "../designs.ts";
import { type ShownDesign } from "../schema/designs.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import { workflowOf } from "../workflows-bots.ts";
import { designEntry, projectFor } from "./work.ts";

export type DesignStep =
  "done" | "now" | "next" | "skipped" | "stopped" | "you";

// The words of a step, also of a workflow.
export const stepWords: Record<DesignStep, string> = {
  done: "Done",
  now: "Now",
  next: "Next",
  skipped: "Not needed",
  stopped: "Stopped here",
  you: "Needs you",
};

// Where the two steps before the code are.
export function designSteps(
  design: ShownDesign,
): Record<"write" | "approve", DesignStep> {
  const { state } = design;
  switch (state.kind) {
    case "working":
      return { write: "now", approve: "next" };
    case "review":
      return { write: "done", approve: needsReview(design) ? "you" : "now" };
    case "missing":
      return { write: "you", approve: "next" };
    case "approved":
      return { write: "done", approve: "done" };
    case "skipped":
      return { write: "skipped", approve: "skipped" };
    case "stopped":
      return { write: "stopped", approve: "next" };
  }
}

// Who approves it: `chief` is the bot, when a Chief of Staff does.
export function approverOf(design: ShownDesign, data: Snapshot) {
  const { byLead, decides } = design;
  const sourceId = projectFor(designEntry(design), data)?.sourceId ?? "";
  const { final } = workflowOf(data.workflows?.saved, sourceId);
  const lead = isOpen(design) ? decides === "lead" : !!byLead;
  return {
    lead,
    chief: lead ? chiefOf(data.bots, sourceId, final) : undefined,
  };
}
