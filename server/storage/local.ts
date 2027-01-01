import { createRows } from "./parsed.ts";
import { openDatabase, type At } from "./database.ts";
import { z } from "zod";
import { type FindingKind } from "../../shared/schema/finding-kinds.ts";
import {
  findingCounts,
  localFinding,
  localReview,
  type FindingCounts,
  type LocalFinding,
  type LocalReview,
  type SentFixes,
} from "../../shared/schema/local.ts";
import { checkProof, type CheckProof } from "../../shared/schema/proofs.ts";
import {
  localReport,
  reportHead,
  type LocalReport,
  type ReportHead,
} from "../../shared/schema/reports.ts";
import { transaction } from "./transaction.ts";

const recordOf = (row: Record<string, unknown>): unknown =>
  JSON.parse(z.string().parse(row.record));

// The same as `isHeld` in `shared/improvements.ts`, for one without an answer.
const held =
  "(record ->> '$.toRead' IS NOT NULL AND record ->> '$.askedAt' IS NULL)";

const fixedAs = (kind: FindingKind) =>
  `count(*) FILTER (WHERE record ->> '$.answer.kind' = 'fixed'
                AND record ->> '$.kind' = '${kind}')`;

// The heads of the lists need no text.
const headOf = `json_remove(record, '$.checked', '$.notChecked', '$.criteria', '$.said', '$.parts', '$.bugs', '$.followed', '$.notFollowed')`;

// What a report from before the proofs said, none of it with a proof.
const oldTold = `(SELECT json_group_array(json_object(
  'number', value -> '$.number', 'line', value -> '$.number',
  'state', value ->> '$.state', 'proven', json('false')))
  FROM json_each(record, '$.criteria'))`;

// The rows of a list without a text.
const bareRows = `(SELECT json_group_array(
  json(json_remove(
    iif(value -> '$.proof' IS NULL, value, json_set(value, '$.proven', json('true'))),
    '$.about', '$.why', '$.proof')) ORDER BY key)
  FROM json_each(record, '$.rows'))`;

const toFinding = (row: Record<string, unknown>) =>
  localFinding.parse(recordOf(row));

// What the bots found before the pull request of a task, and what became of it.
export function openLocal(path: At) {
  const db = openDatabase(path);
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
    -- What each bot of a workflow says that it checked, also on the code service.
    CREATE TABLE IF NOT EXISTS localReports (
      id TEXT PRIMARY KEY, runId TEXT NOT NULL, digest TEXT NOT NULL,
      record TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS localReportsOf ON localReports(runId);
    -- The last list of the success criteria that a final check gave, for each workflow.
    CREATE TABLE IF NOT EXISTS checkProofs (
      runId TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
    -- Once for each report from before the proofs, so that its numbers stay without its texts.
    UPDATE localReports SET record=json_set(record, '$.told', json(${oldTold}))
      WHERE record -> '$.told' IS NULL AND record -> '$.criteria' IS NOT NULL;
  `);
  const heads = `SELECT id, ${headOf} AS record FROM localReports`;
  const toHeads = createRows(reportHead);
  const everyHead = db.kept(`${heads} ORDER BY rowid`, toHeads);
  const everyProof = db.kept(
    `SELECT runId AS id, json_set(record, '$.rows', json(${bareRows})) AS record FROM checkProofs`,
    createRows(checkProof),
  );
  const toFindings = createRows(localFinding);
  const findingsOf = db.kept(
    "SELECT id, record FROM localFindings WHERE runId=? ORDER BY rowid",
    toFindings,
  );
  const everyCount = db.kept(
    `SELECT runId AS id, count(*) AS found,
              count(*) FILTER (WHERE record ->> '$.answer.kind' = 'fixed') AS fixed,
              count(*) FILTER (WHERE record ->> '$.answer.kind' = 'refused') AS refused,
              count(*) FILTER (WHERE record -> '$.answer' IS NULL AND NOT ${held}) AS open,
              count(*) FILTER (WHERE record -> '$.answer' IS NULL AND ${held}) AS toRead,
              ${fixedAs("bug")} AS fixedBugs,
              ${fixedAs("test")} AS fixedTests,
              ${fixedAs("improvement")} AS fixedImprovements,
              count(*) FILTER (WHERE record ->> '$.secret'
                AND record ->> '$.replacedAt' IS NULL) AS secrets
            FROM localFindings GROUP BY runId`,
    createRows(
      z
        .looseObject({ id: z.string() })
        .transform((row): [string, FindingCounts] => [
          row.id,
          findingCounts.parse(row),
        ]),
    ),
  );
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
    table: "localReviews" | "localFixes" | "localReports",
    id: string,
  ): string | undefined => {
    const row = db.prepare(`SELECT digest FROM ${table} WHERE id=?`).get(id);
    return row && z.string().parse(row.digest);
  };
  // The first report of a launch counts.
  const insertReport = (report: LocalReport, digest: string) =>
    db
      .prepare(
        "INSERT INTO localReports VALUES (?,?,?,?) ON CONFLICT DO NOTHING",
      )
      .run(report.id, report.runId, digest, JSON.stringify(report)).changes ===
    1;
  return {
    // False when its launch has one already.
    addReport: insertReport,
    reportDigest: (id: string) => digestOf("localReports", id),
    reports: (runId: string): LocalReport[] =>
      db
        .prepare("SELECT record FROM localReports WHERE runId=? ORDER BY rowid")
        .all(runId)
        .map((row) => localReport.parse(recordOf(row))),
    // Those of every run at once, without reading the texts.
    reportHeads: (since?: string): Map<string, ReportHead[]> =>
      Map.groupBy(
        since === undefined
          ? everyHead()
          : toHeads(
              db
                .prepare(`${heads} WHERE record ->> '$.at' >= ? ORDER BY rowid`)
                .all(since),
            ),
        (r) => r.runId,
      ),
    // Takes the place of the last list of its workflow.
    saveProof: (proof: CheckProof) =>
      void db
        .prepare("INSERT OR REPLACE INTO checkProofs VALUES (?,?)")
        .run(proof.runId, JSON.stringify(proof)),
    proof(runId: string): CheckProof | undefined {
      const row = db
        .prepare("SELECT record FROM checkProofs WHERE runId=?")
        .get(runId);
      return row && checkProof.parse(recordOf(row));
    },
    // The last list of every run at once, without a text.
    proofHeads: (): Map<string, CheckProof> =>
      new Map(everyProof().map((head) => [head.runId, head])),
    // What a reviewer sent, once. False when it is here already.
    addReview(
      review: LocalReview,
      digest: string,
      findings: LocalFinding[],
      report?: LocalReport,
    ) {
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
        if (report) insertReport(report, digest);
      });
      return true;
    },
    reviewDigest: (id: string) => digestOf("localReviews", id),
    fixDigest: (id: string) => digestOf("localFixes", id),
    // The answers to one message, once.
    answer(
      send: string,
      digest: string,
      { answers }: Pick<SentFixes, "answers">,
      report?: LocalReport,
    ) {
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
        if (report) insertReport(report, digest);
      });
      return true;
    },
    // The owner wants these corrected too. All of them, or none.
    ask(ids: string[]) {
      const askedAt = new Date().toISOString();
      transaction(db, () => {
        for (const id of ids) {
          const known = finding(id);
          if (known) save({ ...known, askedAt });
        }
      });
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
    findings: (runId: string): LocalFinding[] => findingsOf(runId),
    // The same as `countFindings` for every run at once, without reading the texts. A run
    // without a finding has none.
    counts: (): Map<string, FindingCounts> => new Map(everyCount()),
    // The runs that still have a text, for the days that it stays.
    withText: (): string[] =>
      db
        .prepare(
          `SELECT runId FROM localFindings WHERE record ->> '$.text' IS NOT NULL
          UNION SELECT runId FROM localReviews WHERE record ->> '$.note' IS NOT NULL
          UNION SELECT runId FROM localReports WHERE record -> '$.checked' IS NOT NULL
          UNION SELECT runId FROM checkProofs WHERE EXISTS (
            SELECT 1 FROM json_each(record, '$.rows') WHERE value -> '$.about' IS NOT NULL)`,
        )
        .all()
        .map((row) => z.string().parse(row.runId)),
    // The branch of the task was replayed, so its commits have other IDs. All, or none.
    moveCommits(runId: string, moved: Map<string, string>) {
      const now = (commit: string) => moved.get(commit) ?? commit;
      transaction(db, () => {
        for (const known of this.findings(runId))
          save({
            ...{ ...known, commit: now(known.commit) },
            ...(known.answer?.kind === "fixed" && {
              answer: { ...known.answer, commit: now(known.answer.commit) },
            }),
          });
        for (const [table, records] of [
          ["localReviews", this.reviews(runId)],
          ["localReports", this.reports(runId)],
        ] as const)
          for (const known of records)
            db.prepare(`UPDATE ${table} SET record=? WHERE id=?`).run(
              JSON.stringify({ ...known, commit: now(known.commit) }),
              known.id,
            );
      });
    },
    // Keeps only the numbers, the types and what became of each finding.
    forget(runId: string) {
      transaction(db, () => {
        db.prepare(
          "UPDATE localFindings SET record=json_remove(record, '$.file', '$.line', '$.text', '$.proof', '$.answer.reason') WHERE runId=?",
        ).run(runId);
        db.prepare(
          "UPDATE localReviews SET record=json_remove(record, '$.note') WHERE runId=?",
        ).run(runId);
        db.prepare(
          "UPDATE localReports SET record=json_remove(record, '$.checked', '$.notChecked', '$.criteria', '$.said', '$.parts', '$.bugs', '$.followed', '$.notFollowed', '$.goals[0].why', '$.goals[1].why', '$.goals[2].why', '$.goals[3].why', '$.goals[4].why', '$.goals[5].why') WHERE runId=?",
        ).run(runId);
        db.prepare(
          `UPDATE checkProofs SET record=json_set(record, '$.rows', json(${bareRows})) WHERE runId=?`,
        ).run(runId);
      });
    },
    close: () => db.close(),
  };
}

export type Local = ReturnType<typeof openLocal>;
