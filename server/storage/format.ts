import { type DatabaseSync } from "node:sqlite";

// Older releases cannot read what is about to be written, so a rollback must offer the
// copy that they left.
export function raiseFormat(db: DatabaseSync, format: number) {
  const { user_version: now } = db.prepare("PRAGMA user_version").get()!;
  if (Number(now) < format) db.exec(`PRAGMA user_version = ${format}`);
}

// Until this format, a workflow had three reviewers at most.
export function raiseForReviewers(db: DatabaseSync, reviewers: unknown[] = []) {
  if (reviewers.length > 3) raiseFormat(db, 9);
}
