import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { folder } from "../../testing/folder.ts";
import { codeOf, type Disk } from "./disk.ts";

// What each `Disk` does with the database of another program.
export async function databases(disk: Disk) {
  const at = folder("databases");
  // A part of an address in a name.
  const path = join(at, "a ?#%.db");
  const traces = () =>
    readdirSync(at)
      .sort()
      .map((name) => [name, statSync(join(at, name)).mtimeMs]);
  const read = (sql = "SELECT x, y, hex(z) AS z FROM a WHERE y>?") =>
    disk.rows(path, sql, sql.includes("?") ? [0] : []);
  const first = { x: "é", y: 1, z: "00FF" };
  await assert.rejects(read(), { code: "ENOENT" });

  const db = new DatabaseSync(path);
  db.exec(`PRAGMA journal_mode=WAL; CREATE TABLE a (x TEXT, y INTEGER, z BLOB);
    INSERT INTO a VALUES ('é', 1, x'00ff')`);
  // Open, with what is not in the file yet.
  const open = traces();
  assert.equal(open.length, 3);
  assert.deepEqual(await read(), [first]);
  assert.deepEqual(traces(), open);
  // The log without its index, as after a copy.
  const other = join(at, "copy.db");
  writeFileSync(other, "");
  writeFileSync(other + "-wal", "something");
  await assert.rejects(disk.rows(other, "SELECT 1"), { code: "EBUSY" });
  for (const name of [other, other + "-wal"]) rmSync(name);
  assert.deepEqual(traces(), open);

  db.close();
  // A time in the past, so that a change shows.
  utimesSync(path, 1, 1);
  const closed = traces();
  assert.equal(closed.length, 1);
  assert.deepEqual(await read(), [first]);
  await assert.rejects(read("DELETE FROM a"), { code: "EPERM" });
  await assert.rejects(read("SELECT nothing FROM a"), { code: "ESQLITE" });
  assert.deepEqual(traces(), closed);
  // Another program changes it at each moment, so what is read can be of two versions.
  let time = 1;
  let isOver = false;
  const touch = () => {
    if (isOver) return;
    utimesSync(path, ++time, time);
    setImmediate(touch);
  };
  touch();
  const codes = new Set<unknown>();
  for (let i = 0; i < 200 && !codes.has("EBUSY"); i++)
    codes.add(await read().then(() => "read", codeOf));
  isOver = true;
  assert.ok(codes.has("EBUSY"));
  assert.deepEqual(await read(), [first]);
  symlinkSync(path, join(at, "link.db"));
  assert.deepEqual(await disk.rows(join(at, "link.db"), "SELECT y FROM a"), [
    { y: 1 },
  ]);

  // Locked by a program that lets nobody read.
  const writer = new DatabaseSync(path);
  try {
    // The index of the log is there, so SQLite itself refuses.
    writer.exec(`INSERT INTO a VALUES ('b', 2, NULL);
      PRAGMA locking_mode=EXCLUSIVE; INSERT INTO a VALUES ('c', 3, NULL)`);
    assert.ok(existsSync(path + "-shm"));
    const refused = await read().catch((error) => error);
    assert.equal(refused.code, "EBUSY");
    assert.ok(!String(refused.message).includes(at));
  } finally {
    writer.close();
  }
  assert.equal((await read()).length, 3);

  // A program that was killed leaves its log and an index that nobody can trust.
  const left = join(at, "left.db");
  const { signal } = spawnSync(process.execPath, [
    "-e",
    `const db = new (require("node:sqlite").DatabaseSync)(process.argv[1]);
    db.exec("PRAGMA journal_mode=WAL; CREATE TABLE a (y); INSERT INTO a VALUES (7)");
    process.kill(process.pid, "SIGKILL");`,
    left,
  ]);
  assert.equal(signal, "SIGKILL");
  const files = () =>
    [left, left + "-wal", left + "-shm"].map((name) => [
      ...[statSync(name).mtimeMs, readFileSync(name).toString("base64")],
    ]);
  const killed = files();
  assert.deepEqual(await disk.rows(left, "SELECT y FROM a"), [{ y: 7 }]);
  assert.deepEqual(files(), killed);
}
