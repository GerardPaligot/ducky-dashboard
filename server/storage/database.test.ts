import "../../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { folder } from "../../testing/folder.ts";
import { openDatabase } from "./database.ts";

const names = "SELECT id, name FROM things ORDER BY id";

// A database with two invented tables, and a list that counts how often it is made.
function things(t: TestContext) {
  const path = join(folder("database"), "test.sqlite");
  const db = openDatabase(path);
  t.after(() => db.isOpen && db.close());
  db.exec(`
    CREATE TABLE things (id TEXT PRIMARY KEY, name TEXT NOT NULL) STRICT;
    CREATE TABLE parts (
      id TEXT PRIMARY KEY,
      thingId TEXT NOT NULL REFERENCES things(id) ON DELETE CASCADE
    ) STRICT;
    CREATE TABLE others (id TEXT) STRICT;
    INSERT INTO things VALUES ('a', 'first');
    INSERT INTO parts VALUES ('p', 'a');
  `);
  let made = 0;
  const list = db.kept(names, (rows) => {
    made++;
    return rows.map((row) => ({ id: String(row.id), name: String(row.name) }));
  });
  const read = () => list().map((thing) => thing.name);
  return { db, path, list, read, made: () => made };
}

test("A list is read once while nothing changes its table", (t) => {
  const { db, read, made } = things(t);
  read();
  read();
  assert.equal(made(), 1);
  db.prepare("INSERT INTO others VALUES (?)").run("x");
  read();
  assert.equal(made(), 1);
});

test("A list is read again after each kind of write", (t) => {
  const { db, read, made } = things(t);
  read();
  const after = (write: () => unknown, expected: string[]) => {
    const before = made();
    write();
    assert.deepEqual(read(), expected);
    assert.equal(made(), before + 1);
  };
  after(
    () => db.prepare("INSERT INTO things VALUES ('b', 'second')").run(),
    ["first", "second"],
  );
  after(
    () => db.prepare("UPDATE things SET name='1' WHERE id='a'").run(),
    ["1", "second"],
  );
  after(
    () =>
      db
        .prepare(
          "INSERT INTO things VALUES ('a', '2') ON CONFLICT DO UPDATE SET name=excluded.name",
        )
        .run(),
    ["2", "second"],
  );
  after(
    () => db.prepare("UPDATE things SET name='3' RETURNING id").all(),
    ["3", "3"],
  );
  after(() => db.prepare("DELETE FROM things WHERE id='b'").run(), ["3"]);
  after(() => db.exec("UPDATE things SET name='4'"), ["4"]);
});

test("A list is read again after a cascade and a change of a table", (t) => {
  const { db, read } = things(t);
  const parts = db.kept("SELECT id FROM parts", (rows) =>
    rows.map((row) => String(row.id)),
  );
  assert.deepEqual(parts(), ["p"]);
  db.prepare("DELETE FROM things WHERE id='a'").run();
  assert.deepEqual(parts(), []);
  assert.deepEqual(read(), []);
  db.exec("ALTER TABLE things ADD COLUMN size INTEGER");
  db.exec("INSERT INTO things VALUES ('b', 'second', 1)");
  assert.deepEqual(read(), ["second"]);
  db.exec("DROP TABLE things");
  db.exec("CREATE TABLE things (id TEXT, name TEXT) STRICT");
  assert.deepEqual(read(), []);
});

test("A list follows a transaction, its rollback and a write that fails", (t) => {
  const { db, read, made } = things(t);
  read();
  db.exec("BEGIN");
  db.prepare("UPDATE things SET name='new'").run();
  assert.deepEqual(read(), ["new"]);
  db.exec("ROLLBACK");
  assert.deepEqual(read(), ["first"]);
  const before = made();
  assert.throws(() =>
    db.prepare("INSERT INTO things VALUES ('a', 'twice')").run(),
  );
  assert.deepEqual(read(), ["first"]);
  assert.equal(made(), before + 1);
});

test("A list is new just after another connection commits", (t) => {
  const { path, read, made } = things(t);
  read();
  const other = new DatabaseSync(path);
  t.after(() => other.close());
  other.exec("BEGIN IMMEDIATE");
  other.exec("UPDATE things SET name='theirs'");
  assert.deepEqual(read(), ["first"]);
  assert.equal(made(), 1);
  other.exec("COMMIT");
  assert.deepEqual(read(), ["theirs"]);
});

test("A list keeps its answer for each of its values", (t) => {
  const { db } = things(t);
  let made = 0;
  const named = db.kept("SELECT name FROM things WHERE id=?", (rows) => {
    made++;
    return rows.map((row) => String(row.name));
  });
  for (const _ of [1, 2]) {
    assert.deepEqual(named("a"), ["first"]);
    assert.deepEqual(named("b"), []);
  }
  assert.equal(made, 2);
});

test("A caller gets its own array of records that nobody can change", (t) => {
  const { list } = things(t);
  const mine = list();
  mine.push({ id: "z", name: "mine" });
  mine.reverse();
  assert.deepEqual(
    list().map((thing) => thing.id),
    ["a"],
  );
  assert.throws(() => {
    list()[0]!.name = "changed";
  }, TypeError);
});

test("A query is prepared once, and an iteration has its own", (t) => {
  const { db } = things(t);
  db.exec("INSERT INTO things VALUES ('b', 'second')");
  const query = db.prepare(names);
  assert.equal(db.prepare(names), query);
  const seen = [];
  for (const row of query.iterate()) {
    seen.push(row.id);
    assert.equal(query.all().length, 2);
  }
  assert.deepEqual(seen, ["a", "b"]);
  assert.throws(() => db.prepare("DELETE FROM things").iterate(), /all\(\)/);
  db.close();
  assert.throws(() => query.all());
});

test("The database closes with the last store that holds it", (t) => {
  const { db } = things(t);
  openDatabase(db);
  db.close();
  assert.equal(db.isOpen, true);
  assert.equal(db.prepare(names).all().length, 1);
  db.close();
  assert.equal(db.isOpen, false);
});
