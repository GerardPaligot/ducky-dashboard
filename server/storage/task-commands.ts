import { createRows } from "./parsed.ts";
import { openDatabase, type At } from "./database.ts";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  commands,
  kept,
  type Commands,
  type CommandsRequest,
  type Kept,
} from "../../shared/schema/task-commands.ts";
import { ownCommands, raiseFormat } from "./format.ts";
import { recordOf } from "./records.ts";
import { transaction } from "./transaction.ts";

// The task lists that a command of the owner reads: the commands, and what the last run of
// each one gave.
export function openTaskCommands(path: At) {
  const db = openDatabase(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS taskCommands (
      id TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS keptLists (
      id TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
  `);
  const one = db.kept(
    "SELECT id, record FROM taskCommands WHERE id=?",
    createRows(commands),
  );
  const every = db.kept(
    "SELECT id, record FROM taskCommands ORDER BY rowid",
    createRows(commands),
  );
  const get = (id: string): Commands | undefined => one(id)[0];
  return {
    get,
    all: (): Commands[] => every(),
    // Undefined when the list changed since `revision`, or is not there.
    save({ id, revision, confirmed: _, ...chosen }: CommandsRequest) {
      let saved: Commands | undefined;
      transaction(db, () => {
        const known = id === undefined ? undefined : get(id);
        if (id !== undefined && (!known || known.revision !== revision)) return;
        const {
          confirmedAt: __,
          id: ___,
          revision: now = 0,
          ...before
        } = known ?? {};
        // An absent command and one that is undefined are the same.
        const isSame = isDeepStrictEqual(
          before,
          JSON.parse(JSON.stringify(chosen)),
        );
        saved = {
          ...{ id: id ?? randomUUID(), ...chosen },
          revision: isSame ? now : now + 1,
          confirmedAt: new Date().toISOString(),
        };
        // Before a project can use the list.
        raiseFormat(db, ownCommands);
        db.prepare("INSERT OR REPLACE INTO taskCommands VALUES (?,?)").run(
          saved.id,
          JSON.stringify(saved),
        );
      });
      return saved;
    },
    kept(id: string): Kept | undefined {
      const row = db.prepare("SELECT record FROM keptLists WHERE id=?").get(id);
      const { data } = kept.safeParse(row && recordOf(row));
      // One of another release is read again.
      return data;
    },
    keep: (id: string, value: Kept) =>
      void db
        .prepare("INSERT OR REPLACE INTO keptLists VALUES (?,?)")
        .run(id, JSON.stringify(value)),
    close: () => db.close(),
  };
}

export type TaskCommands = ReturnType<typeof openTaskCommands>;
