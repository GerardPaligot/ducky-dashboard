import { type DatabaseSync } from "node:sqlite";

// Older releases cannot read what is about to be written, so a rollback must offer the
// copy that they left.
export function raiseFormat(db: DatabaseSync, format: number) {
  const { user_version: now } = db.prepare("PRAGMA user_version").get()!;
  if (Number(now) < format) db.exec(`PRAGMA user_version = ${format}`);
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
