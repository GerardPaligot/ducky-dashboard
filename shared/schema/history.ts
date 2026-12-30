import { z } from "zod";
import { shownDesign } from "./designs.ts";
import { assignment } from "./launch.ts";
import { checkHistory } from "./checks.ts";
import { shownRun } from "./workflows.ts";

// What `GET /api/history` gives: what the overview left out, for one thing that the
// owner opened.
export const history = z.object({
  // Whole, with reports.
  runs: z.array(shownRun),
  designs: z.array(shownDesign),
  // Whole.
  assignments: z.array(assignment),
  // Only for the ID of a project.
  answers: checkHistory.optional(),
});

export type History = z.infer<typeof history>;
