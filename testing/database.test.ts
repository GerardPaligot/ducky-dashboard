import "./setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openStores } from "../server/storage/index.ts";
import { newDatabase } from "./database.ts";
import { folder } from "./folder.ts";

const open = (t: TestContext, path: string) => {
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  return db;
};
const shape = (db: DatabaseSync) => [
  db.prepare("PRAGMA user_version").get()?.user_version,
  db.prepare("SELECT type, name, sql FROM sqlite_master ORDER BY name").all(),
];
const stars = (db: DatabaseSync) =>
  db.prepare("SELECT projectId FROM stars").all().length;

test("Two copies of the empty database share nothing", (t) => {
  const at = folder("copies");
  const first = open(t, newDatabase(join(at, "first.sqlite")));
  const second = open(t, newDatabase(join(at, "second.sqlite")));
  first.prepare("INSERT INTO stars VALUES (?)").run("invented");
  assert.equal(stars(first), 1);
  assert.equal(stars(second), 0);
  assert.equal(stars(open(t, newDatabase(join(at, "third.sqlite")))), 0);
  // As a second start of the same test.
  assert.equal(stars(open(t, newDatabase(join(at, "first.sqlite")))), 1);
});

test("A copy is what a new database of this code is", (t) => {
  const at = folder("shape");
  const made = join(at, "made.sqlite");
  openStores(made).close();
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2000, 0, 1) });
  const copy = newDatabase(join(at, "copy.sqlite"));
  openStores(copy).close();
  const db = open(t, copy);
  assert.deepEqual(shape(db), shape(open(t, made)));
  // The day when Ducky began to count is the one of the test.
  const since = String(db.prepare("SELECT at FROM resultSince").get()?.at);
  assert.equal(since.slice(0, 10), "2000-01-01");
});
