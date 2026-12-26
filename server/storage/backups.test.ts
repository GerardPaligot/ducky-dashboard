import assert from "node:assert/strict";
import {
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { backUp, backUpDaily, restore } from "./backups.ts";
import { openStores } from "./index.ts";

function world(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), "ducky-backups-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const path = join(folder, "test.sqlite");
  const sql = (text: string, file = path) => {
    const db = new DatabaseSync(file);
    try {
      return db.prepare(text).all();
    } finally {
      db.close();
    }
  };
  sql("CREATE TABLE note (value TEXT)");
  const backups = join(folder, "backups");
  return {
    path,
    backups,
    sql,
    write: (value: string) => sql(`INSERT INTO note VALUES ('${value}')`),
    notes: (file?: string) =>
      sql("SELECT value FROM note", file).map((row) => row.value),
    names: () => readdirSync(backups).sort(),
  };
}
const day = (n: number) => new Date(2026, 0, n, 12);

test("One copy a day, and the last seven stay", (t) => {
  const f = world(t);
  f.write("first");
  backUpDaily(f.path, day(1));
  f.write("later");
  backUpDaily(f.path, day(1));
  assert.deepEqual(f.notes(join(f.backups, "daily-2026-01-01.sqlite")), [
    "first",
  ]);
  backUp(f.path, "release-a.sqlite");
  // The Mac was off on some days, which must not shorten the history.
  for (const n of [2, 3, 10, 11, 12, 13, 14]) backUpDaily(f.path, day(n));
  assert.deepEqual(f.names(), [
    ...["02", "03", "10", "11", "12", "13", "14"].map(
      (n) => `daily-2026-01-${n}.sqlite`,
    ),
    "release-a.sqlite",
  ]);
});

test("Only the owner can read a copy", (t) => {
  const f = world(t);
  const file = backUp(f.path, "a.sqlite");
  assert.equal(statSync(f.backups).mode & 0o777, 0o700);
  assert.equal(statSync(file).mode & 0o777, 0o600);
});

test("A damaged database replaces no copy", (t) => {
  const f = world(t);
  f.write("good");
  const file = backUp(f.path, "a.sqlite");
  writeFileSync(f.path, "damaged".repeat(1000));
  assert.throws(() => backUp(f.path, "a.sqlite"));
  assert.throws(() => backUpDaily(f.path, day(1)));
  assert.deepEqual(f.names(), ["a.sqlite"]);
  assert.deepEqual(f.notes(file), ["good"]);
});

test("A restore keeps what it replaces", (t) => {
  const f = world(t);
  f.write("old");
  backUp(f.path, "a.sqlite");
  f.write("new");
  const replaced = restore(f.path, "a.sqlite");
  assert.deepEqual(f.notes(), ["old"]);
  assert.deepEqual(f.notes(replaced), ["old", "new"]);
  assert.throws(() => restore(f.path, "missing.sqlite"));
  assert.deepEqual(f.notes(), ["old"]);
});

test("A copy that cannot be compared pauses the starts, and a damaged one replaces nothing", (t) => {
  const f = world(t);
  const paused = () => {
    const { plans, close } = openStores(f.path);
    const value = plans.paused();
    close();
    return value;
  };
  assert.equal(paused(), false);
  const copy = backUp(f.path, "a.sqlite");
  f.sql("INSERT INTO workflowRuns VALUES ('a', '{}')", copy);
  restore(f.path, "a.sqlite");
  assert.equal(paused(), true);
  writeFileSync(copy, "damaged".repeat(1000));
  f.write("kept");
  assert.throws(() => restore(f.path, "a.sqlite"));
  assert.deepEqual(f.notes(), ["kept"]);
});
