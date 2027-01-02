import "../testing/setup.ts";
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { readCall, sendCall } from "../shared/call.ts";
import { folder } from "../testing/folder.ts";
import { countPrompts, whatIsLeft } from "./left.ts";
import { asCurl } from "./prompts.ts";
import { giveCurl } from "./return.ts";

const now = `Send it with \`${sendCall("<key>", "/api/end")}\`, "quoted".`;
const old = asCurl(now);

// A database with a prompt in a record, as Ducky saves it, and one in a column of its own.
function saved(prompt: string, state = "waiting") {
  const dbPath = join(folder("return"), "projects.sqlite");
  const db = new DatabaseSync(dbPath);
  const record = JSON.stringify({
    state: { kind: state },
    request: { prompt },
  });
  db.exec("CREATE TABLE plans (id TEXT, record TEXT, at INTEGER)");
  db.exec("CREATE TABLE said (text TEXT)");
  db.prepare("INSERT INTO plans VALUES ('a', ?, 1)").run(record);
  db.prepare("INSERT INTO said VALUES (?)").run(prompt);
  db.close();
  return dbPath;
}

function read(dbPath: string) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const { record } = db.prepare("SELECT record FROM plans").get()!;
  const { text } = db.prepare("SELECT text FROM said").get()!;
  db.close();
  return [JSON.parse(String(record)).request.prompt, text];
}

test("A return gives each saved prompt the calls that the version before compares", () => {
  const dbPath = saved(now);
  assert.notEqual(old, now);
  giveCurl(dbPath);
  assert.deepEqual(read(dbPath), [old, old]);
  // The next update reads them as they are, and a second return changes nothing.
  giveCurl(dbPath);
  assert.deepEqual(read(dbPath), [old, old]);
  // It creates no database.
  giveCurl(join(folder("return"), "none.sqlite"));
});

test("The line at the start counts only what still needs the code from before", () => {
  assert.equal(countPrompts(saved(now)), 0);
  assert.equal(countPrompts(saved(readCall("<key>", "/api/end"))), 0);
  // The one in its own column says no state.
  assert.equal(countPrompts(saved(old, "over")), 1);
  const dbPath = saved(old);
  const root = join(dbPath, "..");
  const [door, keys, release] = ["door", "projects-keys", "releases/one"].map(
    (name) => join(root, name),
  );
  for (const path of [door, keys, release])
    mkdirSync(path, { recursive: true });
  symlinkSync("releases/one", join(root, "previous"));
  for (const name of ["new.header", "old.header"])
    writeFileSync(join(keys, name), "");
  utimesSync(join(keys, "old.header"), 1000, 1000);
  assert.equal(
    whatIsLeft({
      ...{ dbPath, door: join(door, "command.sock") },
      now: Date.now() + 3 * 24 * 60 * 60_000 + 60_000,
    }),
    "days since the update: 3, keys of agents from before: 1, saved prompts with curl: 2, previous versions from before: 1",
  );
});
