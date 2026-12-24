import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const keptDays = 7;

export const backupFolder = (dbPath: string) =>
  join(dirname(dbPath), "backups");

// Safe while Ducky runs. The copy gets its name only when it is complete.
export function backUp(dbPath: string, name: string) {
  const folder = backupFolder(dbPath);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const file = join(folder, name);
  const draft = file + ".new";
  rmSync(draft, { force: true });
  const db = new DatabaseSync(dbPath, { readOnly: true, timeout: 5000 });
  try {
    db.prepare("VACUUM INTO ?").run(draft);
  } finally {
    db.close();
  }
  chmodSync(draft, 0o600);
  renameSync(draft, file);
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

// Ducky must be stopped. Returns where the replaced database went.
export function restore(dbPath: string, name: string) {
  const folder = backupFolder(dbPath);
  const draft = dbPath + ".new";
  copyFileSync(join(folder, name), draft);
  const replaced = join(folder, "replaced.sqlite");
  // An unfinished write must stay with the database that it belongs to.
  for (const end of ["", "-journal"]) {
    rmSync(replaced + end, { force: true });
    if (existsSync(dbPath + end)) renameSync(dbPath + end, replaced + end);
  }
  renameSync(draft, dbPath);
  return replaced;
}
