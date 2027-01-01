import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  renameSync,
} from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openStores } from "../server/storage/index.ts";
import { folder } from "./folder.ts";

// `npm test` gives one folder to all the files of a run.
const place = process.env.DUCKY_EMPTY_DATABASE ?? folder("empty-database");
const empty = join(place, "empty.sqlite");

// Made once for each run, from the code of this branch. Two files that start together can
// each make one, and the last one stays.
function make() {
  const own = join(place, String(process.pid));
  mkdirSync(own);
  const draft = join(own, "draft.sqlite");
  openStores(draft).close();
  const db = new DatabaseSync(draft);
  // The day when Ducky began to count. Each test has its own clock.
  db.exec("DELETE FROM resultSince");
  db.close();
  chmodSync(draft, 0o400);
  renameSync(draft, empty);
}

// Gives this path its own copy of an empty database, and returns the path. A file that is
// there stays, as after a restart. A test of an older format makes its file itself.
export function newDatabase(path: string) {
  if (existsSync(path)) return path;
  if (!existsSync(empty)) make();
  copyFileSync(empty, path);
  chmodSync(path, 0o600);
  return path;
}
