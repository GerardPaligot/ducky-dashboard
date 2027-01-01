import { type Outcome } from "./sources/roles.ts";

// What to do with a branch that is already on the code service, before its pull request.
export type Pushed = "empty" | "unread" | "ended" | "none" | { open: number };

// `own`: the commits that neither the default branch nor the start of an early task has.
// Undefined when Git did not answer. `pulls`: all those of the branch, or undefined when the
// code service did not answer.
export function pushedWork(
  own: number | undefined,
  pulls: Pick<Outcome, "number" | "state">[] | undefined,
): Pushed {
  if (own === undefined) return "unread";
  if (own === 0) return "empty";
  if (!pulls) return "unread";
  const open = pulls.find((p) => p.state === "OPEN");
  if (open) return { open: open.number };
  return pulls.length ? "ended" : "none";
}
