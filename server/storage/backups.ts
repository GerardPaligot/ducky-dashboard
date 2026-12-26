import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const keptDays = 7;

export const backupFolder = (dbPath: string) =>
  join(dirname(dbPath), "backups");

// The copy gets its name only when it is complete.
export function copyDatabase(db: DatabaseSync, file: string) {
  const draft = file + ".new";
  rmSync(draft, { force: true });
  db.prepare("VACUUM INTO ?").run(draft);
  chmodSync(draft, 0o600);
  renameSync(draft, file);
}

// Safe while Ducky runs.
export function backUp(dbPath: string, name: string) {
  const folder = backupFolder(dbPath);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const file = join(folder, name);
  const db = new DatabaseSync(dbPath, { readOnly: true, timeout: 5000 });
  try {
    copyDatabase(db, file);
  } finally {
    db.close();
  }
  return file;
}

export function backUpDaily(dbPath: string, now = new Date()) {
  const folder = backupFolder(dbPath);
  // Swedish dates look like 2026-01-31.
  const name = `daily-${now.toLocaleDateString("sv")}.sqlite`;
  if (existsSync(join(folder, name))) return;
  backUp(dbPath, name);
  const days = readdirSync(folder).filter((n) =>
    /^daily-[\d-]+\.sqlite$/.test(n),
  );
  for (const old of days.sort().slice(0, -keptDays)) rmSync(join(folder, old));
}

// The daily copies of a running server, and why there is none today.
export function openBackups(dbPath?: string) {
  let problem: string | undefined;
  return {
    problem: () => problem,
    keepDaily() {
      if (!dbPath) return;
      try {
        backUpDaily(dbPath);
        problem = undefined;
      } catch {
        problem =
          "Today's copy could not be made. Check the free disk space and ~/.ducky/backups.";
      }
    },
    close: () => {},
  };
}

// Two databases with the same format can be read by the same release.
export function databaseFormat(dbPath: string) {
  const db = new DatabaseSync(dbPath, { readOnly: true, timeout: 5000 });
  try {
    return JSON.stringify([
      db.prepare("PRAGMA user_version").get(),
      db.prepare("SELECT name, sql FROM sqlite_master ORDER BY name").all(),
    ]);
  } finally {
    db.close();
  }
}

// The database as a release left it.
export const releaseCopy = (commit: string) => `release-${commit}.sqlite`;

// When a rollback may have to use this release's copy, says when it was made.
export function copyNeeded(dbPath: string, commit: string) {
  const copy = join(backupFolder(dbPath), releaseCopy(commit));
  if (!existsSync(copy) || !existsSync(dbPath)) return;
  if (databaseFormat(copy) === databaseFormat(dbPath)) return;
  return statSync(copy).mtime.toISOString();
}

// A workflow that can still start something, also when the owner resumes it.
const canGoOn = `(json_extract(record, '$.dismissed') IS NULL AND (
  json_extract(record, '$.state.kind') IN ('waiting', 'stopped') OR (
    json_extract(record, '$.state.kind') = 'ready' AND
    json_extract(record, '$.next.conflicts') IS NOT NULL)))`;

// An older copy can hold a plan, or a step of a workflow, that has started since.
// Only the owner can tell.
function holdStarts(path: string) {
  const db = new DatabaseSync(path);
  const has = (table: string, rows: string) =>
    db.prepare("SELECT 1 FROM sqlite_master WHERE name=?").get(table) &&
    db.prepare(rows).get();
  try {
    // A message to the author leaves no branch, so nothing shows that it was already
    // sent. The owner does that step.
    for (const [step, sent] of [
      ["open", "publications"],
      ["fix", "assignments"],
    ])
      if (has("workflowRuns", "SELECT 1") && has(sent, "SELECT 1"))
        db.exec(`
          UPDATE workflowRuns SET record = json_remove(record, '$.next.${step}')
          WHERE ${canGoOn}
            AND json_extract(record, '$.next.${step}.bot') IS NULL
            AND json_extract(record, '$.next.${step}.requestId')
              NOT IN (SELECT requestId FROM ${sent})`);
    // The same for the conflicts, which a ready task can still get. The fixes that the
    // copy knows stay.
    if (has("workflowRuns", "SELECT 1") && has("assignments", "SELECT 1"))
      db.exec(`
        UPDATE workflowRuns SET record = json_set(record,
          '$.next.conflicts.requestIds', json((
            SELECT json_group_array(value)
            FROM json_each(record, '$.next.conflicts.requestIds')
            WHERE value IN (SELECT requestId FROM assignments))))
        WHERE ${canGoOn}
          AND json_extract(record, '$.next.conflicts') IS NOT NULL
          AND json_extract(record, '$.next.conflicts.bot') IS NULL`);
    if (
      has("plansPaused", "SELECT 1 FROM plans") ||
      has("workflowRuns", "SELECT 1 FROM workflowRuns WHERE " + canGoOn)
    )
      db.exec("INSERT OR IGNORE INTO plansPaused VALUES (1)");
  } finally {
    db.close();
  }
}

// Ducky must be stopped. Returns where the replaced database went.
export function restore(dbPath: string, name: string) {
  const folder = backupFolder(dbPath);
  const draft = dbPath + ".new";
  copyFileSync(join(folder, name), draft);
  holdStarts(draft);
  const replaced = join(folder, "replaced.sqlite");
  // An unfinished write must stay with the database that it belongs to.
  for (const end of ["", "-journal"]) {
    rmSync(replaced + end, { force: true });
    if (existsSync(dbPath + end)) renameSync(dbPath + end, replaced + end);
  }
  renameSync(draft, dbPath);
  return replaced;
}
