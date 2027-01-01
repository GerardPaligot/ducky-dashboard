import { createParsed } from "./parsed.ts";
import { openDatabase, type At } from "./database.ts";
import { z } from "zod";
import { talk, type Talk } from "../../shared/schema/talks.ts";
import { raiseFormat, talks as format } from "./format.ts";
import { transaction } from "./transaction.ts";

// The conversations of the tasks with the Chief of Staff, the oldest first. Of each work,
// only the last one counts.
export function openTalks(path: At) {
  const db = openDatabase(path);
  const toKept = createParsed(talk);
  const keptList = db.kept(
    "SELECT id, record FROM talks ORDER BY rowid",
    (rows) => rows.map((row) => toKept(row.id, row.record)),
  );
  db.exec(`
    CREATE TABLE IF NOT EXISTS talks (
      id TEXT PRIMARY KEY, work TEXT NOT NULL, record TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS talksOfWork ON talks (work);
    CREATE TABLE IF NOT EXISTS talkKeys (
      hash TEXT PRIMARY KEY, talkId TEXT NOT NULL
    ) STRICT;
  `);
  const parse = (row: Record<string, unknown>) =>
    talk.parse(JSON.parse(z.string().parse(row.record)));
  const get = (id: string) => {
    const row = db.prepare("SELECT record FROM talks WHERE id=?").get(id);
    return row && parse(row);
  };
  const ofWork = db.kept(
    "SELECT id, record FROM talks WHERE work=? ORDER BY rowid",
    (rows) => rows.map((row) => toKept(row.id, row.record)),
  );
  const of = (work: string): Talk[] => ofWork(work);
  const replace = (value: Talk) =>
    db
      .prepare("UPDATE talks SET record=? WHERE id=?")
      .run(JSON.stringify(value), value.id);
  return {
    list: (): Talk[] => keptList(),
    of,
    last: (work: string) => of(work).at(-1),
    // Adds one that starts next, in the place of the earlier ones of this work.
    add(value: Talk) {
      raiseFormat(db, format);
      db.prepare("INSERT INTO talks VALUES (?,?,?)").run(
        ...[value.id, value.work, JSON.stringify(value)],
      );
    },
    // Why its agent did not start.
    fail(id: string, failed: string) {
      const known = get(id);
      if (known) replace({ ...known, failed });
    },
    // Its work was merged, so it is over for good.
    end(id: string) {
      const known = get(id);
      if (known && !known.merged) replace({ ...known, merged: true });
    },
    // One whose agent never started. Nothing was said there.
    remove(id: string) {
      transaction(db, () => {
        db.prepare("DELETE FROM talks WHERE id=?").run(id);
        db.prepare("DELETE FROM talkKeys WHERE talkId=?").run(id);
      });
    },
    act(id: string, action: Talk["actions"][number]) {
      const known = get(id);
      if (known) replace({ ...known, actions: [...known.actions, action] });
    },
    // Only the hash, so the database cannot give a key away. Each message of Ducky brings a
    // new key, and the earlier ones of the conversation still work.
    saveKey(id: string, hash: string) {
      db.prepare("INSERT OR IGNORE INTO talkKeys VALUES (?,?)").run(hash, id);
    },
    ownerOf(hash: string): Talk | undefined {
      const row = db
        .prepare("SELECT talkId FROM talkKeys WHERE hash=?")
        .get(hash);
      return row && get(z.string().parse(row.talkId));
    },
    close: () => db.close(),
  };
}
