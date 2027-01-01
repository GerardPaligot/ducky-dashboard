import { openDatabase, type At } from "./database.ts";
import { z } from "zod";
import { type KeptAnswer } from "../sources/sources.ts";
import { transaction } from "./transaction.ts";

const answer = z.object({
  // The one that the service gave it.
  name: z.string(),
  key: z.string(),
  readAt: z.number(),
  value: z.string().transform((text): unknown => JSON.parse(text)),
});

// The last answers of the services that are paused, because nothing reads them again after
// a restart.
export function openAnswers(path: At) {
  const db = openDatabase(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS pausedAnswers (
      name TEXT NOT NULL, key TEXT NOT NULL, readAt INTEGER NOT NULL,
      value TEXT NOT NULL, PRIMARY KEY (name, key)
    ) STRICT;
  `);
  const list = (): KeptAnswer[] =>
    db
      .prepare("SELECT * FROM pausedAnswers")
      .all()
      .map((row) => answer.parse(row));
  return {
    list,
    // Those of everything that is paused now. One without a value stays as it is.
    save(answers: KeptAnswer[]) {
      transaction(db, () => {
        for (const { key, name } of list())
          if (!answers.some((a) => a.name === name && a.key === key))
            db.prepare("DELETE FROM pausedAnswers WHERE name=? AND key=?").run(
              name,
              key,
            );
        for (const { key, name, readAt, value } of answers)
          if (readAt !== undefined && value !== undefined)
            db.prepare(
              "INSERT OR REPLACE INTO pausedAnswers VALUES (?,?,?,?)",
            ).run(name, key, readAt, JSON.stringify(value));
      });
    },
    close: () => db.close(),
  };
}
