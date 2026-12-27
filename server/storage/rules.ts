import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { reviewRule, type ReviewRule } from "../../shared/schema/rules.ts";

// When each reviewer is needed. In a table of its own, because an older release cannot
// read a workflow with another field.
export function openRules(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS reviewRules (
      botId TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
  `);
  return {
    list: (): ReviewRule[] =>
      db
        .prepare("SELECT record FROM reviewRules ORDER BY rowid")
        .all()
        .map((row) =>
          reviewRule.parse(JSON.parse(z.string().parse(row.record))),
        ),
    save: (value: ReviewRule) =>
      void db
        .prepare("INSERT OR REPLACE INTO reviewRules VALUES (?,?)")
        .run(value.botId, JSON.stringify(value)),
    // Without a rule, it always reviews.
    remove: (botId: string) =>
      void db.prepare("DELETE FROM reviewRules WHERE botId=?").run(botId),
    close: () => db.close(),
  };
}

export type Rules = ReturnType<typeof openRules>;
