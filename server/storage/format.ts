import { type DatabaseSync } from "node:sqlite";
import { withoutLeft } from "../../shared/roadmaps.ts";
import { type Step } from "../../shared/schema/roadmaps.ts";

export const formatOf = (db: DatabaseSync) =>
  Number(db.prepare("PRAGMA user_version").get()!.user_version);

// Older releases cannot read what is about to be written, so a rollback must offer the
// copy that they left.
export function raiseFormat(db: DatabaseSync, format: number) {
  if (formatOf(db) < format) db.exec(`PRAGMA user_version = ${format}`);
}

// For the bots of a workflow, or the steps of a task. Until format 9, it had three
// reviewers at most, and until format 11 no final check.
export function raiseForSteps(
  db: DatabaseSync,
  { review = [], final }: { review?: unknown[]; final?: unknown } = {},
) {
  if (review.length > 3) raiseFormat(db, 9);
  if (final) raiseFormat(db, 11);
}

// Until this format, a step could wait for ten others at most.
export const longWaits = { format: 12, before: 10 };

// An older release also reads the waits without the steps that the owner left out.
export const hasLongWait = (steps: Step[]) =>
  [...steps, ...withoutLeft(steps)].some(
    (s) => s.after.length > longWaits.before,
  );

export function raiseForWaits(db: DatabaseSync, steps: Step[]) {
  if (hasLongWait(steps)) raiseFormat(db, longWaits.format);
}
