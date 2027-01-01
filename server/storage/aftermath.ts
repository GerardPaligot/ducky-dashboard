import { createRows } from "./parsed.ts";
import { openDatabase, type At } from "./database.ts";
import { z } from "zod";
import { pullAt } from "../../shared/links.ts";
import { type ProblemReason } from "../../shared/schema/merge-days.ts";
import { type Aftermath } from "../sources/roles.ts";
import { transaction } from "./transaction.ts";

const at = z.iso.datetime();

const flag = z.number().transform((value) => !!value);

const lastRead = z.object({
  // Nothing is missing after this.
  since: at,
  // Everything until then was decided.
  readTo: at,
  triedAt: at,
  failed: flag,
  // Something was not decided at the last read.
  waiting: flag,
  // The commit and the state of the default branch at that read.
  head: z.string(),
});

export type LastRead = z.infer<typeof lastRead>;

const problem = z.object({
  url: z.string(),
  kind: z.enum(["reverted", "broke"]),
  by: z.string(),
});

const doubtedFor = 30 * 24 * 60 * 60_000;

const toReason = ({ by, kind }: z.infer<typeof problem>): ProblemReason =>
  kind === "broke"
    ? { kind, commit: by }
    : by.length === 40
      ? { kind, commit: by }
      : { kind, pull: Number(by) };

const numberOf = (url: string) => Number(url.split("/").at(-1));

const urlOf = (repository: string, number: number | "") =>
  pullAt(repository, 1).toLowerCase().slice(0, -1) + number;

// The merges that had a problem, and when each one landed. It stays when the problem is
// repaired. Only numbers, IDs and times, never a text of the code service. Addresses and
// repositories are in small letters.
export function openAftermath(path: At) {
  const db = openDatabase(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS landedPulls (
      url TEXT PRIMARY KEY, at TEXT NOT NULL
    ) STRICT;
    -- "by" is the number of a pull request, or a commit ID.
    CREATE TABLE IF NOT EXISTS mergeProblems (
      url TEXT NOT NULL, kind TEXT NOT NULL, by TEXT NOT NULL,
      -- When the merge with the problem landed.
      at TEXT NOT NULL,
      PRIMARY KEY (url, kind, by)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS aftermathReads (
      repository TEXT PRIMARY KEY,
      since TEXT NOT NULL, readTo TEXT NOT NULL,
      triedAt TEXT NOT NULL, failed INTEGER NOT NULL, waiting INTEGER NOT NULL,
      head TEXT NOT NULL
    ) STRICT;
  `);
  // The addresses that begin with the one of the repository. The next sign after the
  // numbers is ":".
  const isIn = "url >= $home AND url < $home || ':'";
  const homeOf = (repository: string) => ({ home: urlOf(repository, "") });
  const reads = db.kept(
    "SELECT *, repository AS id FROM aftermathReads WHERE repository=?",
    createRows(lastRead),
  );
  const state = (repository: string): LastRead | undefined =>
    reads(repository.toLowerCase())[0];
  return {
    state,
    // When each pull request landed, by its number.
    landed: (repository: string): Map<number, string> =>
      new Map(
        z
          .array(z.object({ url: z.string(), at }))
          .parse(
            db
              .prepare(`SELECT url, at FROM landedPulls WHERE ${isIn}`)
              .all(homeOf(repository)),
          )
          .map((row) => [numberOf(row.url), row.at]),
      ),
    // By the number of the pull request that had them.
    problems(repository: string): Map<number, ProblemReason[]> {
      const rows = z
        .array(problem)
        .parse(
          db
            .prepare(
              `SELECT url, kind, by FROM mergeProblems WHERE ${isIn} ORDER BY kind DESC, by`,
            )
            .all(homeOf(repository)),
        );
      return new Map(
        [...Map.groupBy(rows, (row) => numberOf(row.url))].map(
          ([number, own]) => [number, own.map(toReason)],
        ),
      );
    },
    // The commits that broke the branch, as long as their checks can run again.
    doubted: (repository: string): string[] =>
      db
        .prepare(
          `SELECT DISTINCT by FROM mergeProblems
          WHERE ${isIn} AND kind='broke' AND at > $from ORDER BY by`,
        )
        .all({
          ...homeOf(repository),
          from: new Date(Date.now() - doubtedFor).toISOString(),
        })
        .map((row) => z.string().parse(row.by)),
    // Before a first read, there is nothing to keep.
    fail: (repository: string, triedAt: string, head: string) =>
      void db
        .prepare(
          "UPDATE aftermathReads SET triedAt=?, failed=1, head=? WHERE repository=?",
        )
        .run(triedAt, head, repository.toLowerCase()),
    // All that one read found. The same answer again changes nothing.
    save(
      repository: string,
      { breaks, from, merges, passed, reverts, to }: Aftermath,
      startedAt: string,
      head: string,
    ) {
      transaction(db, () => {
        // A merge from before the first read is only known by its problem.
        for (const { at, number } of [...merges, ...reverts, ...breaks])
          db.prepare("INSERT OR REPLACE INTO landedPulls VALUES (?,?)").run(
            urlOf(repository, number),
            at,
          );
        const add = db.prepare(
          "INSERT OR IGNORE INTO mergeProblems VALUES (?,?,?,?)",
        );
        for (const { at, commit, number, pull } of reverts)
          add.run(
            ...[urlOf(repository, number), "reverted"],
            ...[String(pull ?? commit), at],
          );
        for (const { at, commit, number } of breaks)
          add.run(urlOf(repository, number), "broke", commit, at);
        // The commit after one of these can be the one that broke the branch.
        const gone = db
          .prepare(
            `DELETE FROM mergeProblems WHERE ${isIn} AND kind='broke'
            AND by IN (SELECT value FROM json_each($passed)) RETURNING at`,
          )
          .all({ ...homeOf(repository), passed: JSON.stringify(passed) })
          .map((row) => z.string().parse(row.at));
        const readTo = [to, ...gone].sort()[0];
        const before = state(repository);
        const since = before && from <= before.readTo ? before.since : from;
        db.prepare(
          "INSERT OR REPLACE INTO aftermathReads VALUES (?,?,?,?,0,?,?)",
        ).run(
          ...[repository.toLowerCase(), since, readTo, startedAt],
          ...[Number(readTo < startedAt), head],
        );
      });
    },
    close: () => db.close(),
  };
}
