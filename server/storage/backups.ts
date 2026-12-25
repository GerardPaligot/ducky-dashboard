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

// An older copy can hold a plan that has started since. Only the owner can tell.
function pausePlans(path: string) {
  const db = new DatabaseSync(path);
  try {
    const known = db
      .prepare("SELECT 1 FROM sqlite_master WHERE name='plansPaused'")
      .get();
    if (known && db.prepare("SELECT 1 FROM plans").get())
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
  pausePlans(draft);
  const replaced = join(folder, "replaced.sqlite");
  // An unfinished write must stay with the database that it belongs to.
  for (const end of ["", "-journal"]) {
    rmSync(replaced + end, { force: true });
    if (existsSync(dbPath + end)) renameSync(dbPath + end, replaced + end);
  }
  renameSync(draft, dbPath);
  return replaced;
}
