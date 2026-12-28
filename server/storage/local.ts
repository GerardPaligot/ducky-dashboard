import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import {
  findingCounts,
  localFinding,
  localReview,
  type FindingCounts,
  type LocalFinding,
  type LocalReview,
  type SentFixes,
} from "../../shared/schema/local.ts";
import { transaction } from "./transaction.ts";

const recordOf = (row: Record<string, unknown>): unknown =>
  JSON.parse(z.string().parse(row.record));

const toFinding = (row: Record<string, unknown>) =>
  localFinding.parse(recordOf(row));

// What the bots found before the pull request of a task, and what became of it.
export function openLocal(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    -- A row for each reviewer that answered, also without a finding. The digest tells the
    -- same answer from another one.
    CREATE TABLE IF NOT EXISTS localReviews (
      id TEXT PRIMARY KEY, runId TEXT NOT NULL, digest TEXT NOT NULL,
      record TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS localReviewsOf ON localReviews(runId);
    CREATE TABLE IF NOT EXISTS localFindings (
      id TEXT PRIMARY KEY, runId TEXT NOT NULL, record TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS localFindingsOf ON localFindings(runId);
    -- The messages to who fixes the findings that got their answers.
    CREATE TABLE IF NOT EXISTS localFixes (
      id TEXT PRIMARY KEY, digest TEXT NOT NULL
    ) STRICT;
  `);
  const save = (value: LocalFinding) =>
    void db
      .prepare("UPDATE localFindings SET record=? WHERE id=?")
      .run(JSON.stringify(value), value.id);
  const finding = (id: string) => {
    const row = db
      .prepare("SELECT record FROM localFindings WHERE id=?")
      .get(id);
    return row && toFinding(row);
  };
  const digestOf = (
    table: "localReviews" | "localFixes",
    id: string,
  ): string | undefined => {
    const row = db.prepare(`SELECT digest FROM ${table} WHERE id=?`).get(id);
    return row && z.string().parse(row.digest);
  };
  return {
    // What a reviewer sent, once. False when it is here already.
    addReview(review: LocalReview, digest: string, findings: LocalFinding[]) {
      const { id, runId } = review;
      if (digestOf("localReviews", id)) return false;
      transaction(db, () => {
        db.prepare("INSERT INTO localReviews VALUES (?,?,?,?)").run(
          ...([id, runId, digest, JSON.stringify(review)] as const),
        );
        for (const value of findings)
          db.prepare("INSERT INTO localFindings VALUES (?,?,?)").run(
            ...([value.id, runId, JSON.stringify(value)] as const),
          );
      });
      return true;
    },
    reviewDigest: (id: string) => digestOf("localReviews", id),
    fixDigest: (id: string) => digestOf("localFixes", id),
    // The answers to one message, once.
    answer(send: string, digest: string, { answers }: SentFixes) {
      if (digestOf("localFixes", send)) return false;
      const at = new Date().toISOString();
      transaction(db, () => {
        db.prepare("INSERT INTO localFixes VALUES (?,?)").run(send, digest);
        for (const { id, secret, ...given } of answers) {
          const known = finding(id);
          if (!known) continue;
          save({
            ...known,
            // The reviewer said so already, or who fixes it found out.
            ...((secret || known.secret) && { secret: true }),
            answer:
              given.answer === "fixed"
                ? { kind: "fixed", at, commit: given.commit }
                : { kind: "refused", at, reason: given.reason },
          });
        }
      });
      return true;
    },
    // The owner replaced the secret.
    replaced(id: string) {
      const known = finding(id);
      if (known?.secret && !known.replacedAt)
        save({ ...known, replacedAt: new Date().toISOString() });
    },
    reviews: (runId: string): LocalReview[] =>
      db
        .prepare("SELECT record FROM localReviews WHERE runId=? ORDER BY rowid")
        .all(runId)
        .map((row) => localReview.parse(recordOf(row))),
    findings: (runId: string): LocalFinding[] =>
      db
        .prepare(
          "SELECT record FROM localFindings WHERE runId=? ORDER BY rowid",
        )
        .all(runId)
        .map(toFinding),
    // The same as `countFindings` for every run at once, without reading the texts. A run
    // without a finding has none.
    counts: (): Map<string, FindingCounts> =>
      new Map(
        db
          .prepare(
            `SELECT runId, count(*) AS found,
              count(*) FILTER (WHERE record ->> '$.answer.kind' = 'fixed') AS fixed,
              count(*) FILTER (WHERE record ->> '$.answer.kind' = 'refused') AS refused,
              count(*) FILTER (WHERE record -> '$.answer' IS NULL) AS open,
              count(*) FILTER (WHERE record ->> '$.secret'
                AND record ->> '$.replacedAt' IS NULL) AS secrets
            FROM localFindings GROUP BY runId`,
          )
          .all()
          .map((row) => [
            z.string().parse(row.runId),
            findingCounts.parse(row),
          ]),
      ),
    // The runs that still have a text, for the days that it stays.
    withText: (): string[] =>
      db
        .prepare(
          `SELECT runId FROM localFindings WHERE record ->> '$.text' IS NOT NULL
          UNION SELECT runId FROM localReviews WHERE record ->> '$.note' IS NOT NULL`,
        )
        .all()
        .map((row) => z.string().parse(row.runId)),
    // Keeps only the numbers, the types and what became of each finding.
    forget(runId: string) {
      transaction(db, () => {
        db.prepare(
          "UPDATE localFindings SET record=json_remove(record, '$.file', '$.line', '$.text', '$.answer.reason') WHERE runId=?",
        ).run(runId);
        db.prepare(
          "UPDATE localReviews SET record=json_remove(record, '$.note') WHERE runId=?",
        ).run(runId);
      });
    },
    close: () => db.close(),
  };
}

export type Local = ReturnType<typeof openLocal>;
