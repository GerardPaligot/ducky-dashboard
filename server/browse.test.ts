import "../testing/setup.ts";
import { folder } from "../testing/folder.ts";
import { test } from "node:test";
import { diskHere } from "./computers/disk.ts";
import assert from "node:assert/strict";
import { mkdirSync, type Dirent } from "node:fs";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { listFolders } from "./browse.ts";

test("A folder that macOS asks about does not hold the caller, or the other folders", async (t) => {
  const home = folder("home");
  const guarded = ["Desktop", "Documents", "Downloads"];
  for (const name of [...guarded, "work"]) mkdirSync(join(home, name));
  const { readdir } = fs;
  const asked: ((entries: Dirent[]) => void)[] = [];
  const reads: string[] = [];
  t.mock.method(fs, "readdir", (path: string, options: object) => {
    reads.push(path);
    return guarded.some((name) => path === join(home, name))
      ? new Promise((resolve) => asked.push(resolve))
      : readdir(path, options as { withFileTypes: true });
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const open = (name: string) =>
    listFolders(diskHere, home, new Set(), join(home, name)).then(
      (list) => list.id,
      (error: Error) => error.message,
    );
  const reach = async (count: number) => {
    while (reads.length < count) await new Promise(setImmediate);
  };
  // Each one starts to wait at its own time, so the clock goes on until all have an answer.
  const waitFor = async (answers: Promise<string>[]) => {
    let left = answers.length;
    for (const answer of answers) void answer.then(() => left--);
    while (left) {
      await new Promise(setImmediate);
      t.mock.timers.tick(5000);
    }
    return Promise.all(answers);
  };
  const first = [open("Desktop"), open("Desktop"), open("Documents")];
  for (const answer of await waitFor(first))
    assert.match(answer, /^Your Mac waits for you.*Allow it on your Mac/);
  // Everyone shares the read of a folder.
  assert.deepEqual(reads.map((path) => path.split("/").at(-1)).sort(), [
    "Desktop",
    "Documents",
  ]);
  // A third one would leave too few threads for the rest of Ducky.
  assert.match(await open("Downloads"), /^Your Mac waits for you/);
  assert.equal(reads.length, 2);
  assert.equal(await open("work"), join(home, "work"));
  // The owner allows them.
  for (const allow of asked) allow([]);
  const again = open("Desktop");
  await reach(4);
  asked.at(-1)!([]);
  assert.equal(await again, join(home, "Desktop"));
});
