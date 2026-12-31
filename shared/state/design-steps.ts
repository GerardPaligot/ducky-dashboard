import { needsReview } from "../designs.ts";
import { type ShownDesign } from "../schema/designs.ts";

export type DesignStep =
  "done" | "now" | "next" | "skipped" | "stopped" | "you";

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
