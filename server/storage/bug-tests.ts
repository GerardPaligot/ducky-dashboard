import { createRows } from "./parsed.ts";
import { openDatabase, type At } from "./database.ts";
import { z } from "zod";
import { markedId } from "../../shared/bug-tests.ts";
import {
  bugTest,
  type BugTest,
  type TestFinding,
} from "../../shared/schema/bug-tests.ts";
import { transaction } from "./transaction.ts";

const testOf = (row: Record<string, unknown>): BugTest =>
  bugTest.parse(JSON.parse(z.string().parse(row.record)));

const withoutText = ({ label, type, kind, secret, marked }: TestFinding) => ({
  ...{ label, type, kind, secret, marked },
});

// The tests of the reviewers on known bugs, and the bugs that the owner took out. An older
// release ignores these tables.
export function openBugTests(path: At) {
  const db = openDatabase(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS bugTests (
      id TEXT PRIMARY KEY, projectId TEXT NOT NULL, record TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS bugsTakenOut (
      sourceId TEXT NOT NULL, pull INTEGER NOT NULL, finding TEXT NOT NULL,
      PRIMARY KEY (sourceId, pull, finding)
    ) STRICT;
  `);
  const toTests = createRows(bugTest);
  const now = db.kept(
    "SELECT id, record FROM bugTests WHERE json_extract(record,'$.state.kind')='running' ORDER BY rowid",
    toTests,
  );
  const every = db.kept(
    "SELECT id, record FROM bugTests ORDER BY rowid",
    toTests,
  );
  const get = (id: string): BugTest | undefined => {
    const row = db.prepare("SELECT record FROM bugTests WHERE id=?").get(id);
    return row && testOf(row);
  };
  const all = (): BugTest[] => every();
  const save = (test: BugTest) =>
    void db
      .prepare("UPDATE bugTests SET record=? WHERE id=?")
      .run(JSON.stringify(test), test.id);
  const outs = () =>
    db
      .prepare("SELECT finding FROM bugsTakenOut")
      .all()
      .map((row) => z.string().parse(row.finding));
  return {
    get,
    all,
    add: (test: BugTest) =>
      void db
        .prepare("INSERT INTO bugTests VALUES (?,?,?)")
        .run(test.id, test.projectId, JSON.stringify(test)),
    // The latest first.
    of: (projectId: string): BugTest[] =>
      db
        .prepare(
          "SELECT record FROM bugTests WHERE projectId=? ORDER BY rowid DESC",
        )
        .all(projectId)
        .map(testOf),
    running: (): BugTest[] => now(),
    // Nothing waits between the read and the write. Without a new value, nothing changes.
    change(
      id: string,
      update: (test: BugTest) => BugTest | undefined,
    ): BugTest | undefined {
      let changed: BugTest | undefined;
      transaction(db, () => {
        const known = get(id);
        changed = known && update(known);
        if (changed) save(changed);
      });
      return changed;
    },
    takeOut: (sourceId: string, pull: number, findings: string[]) =>
      transaction(db, () => {
        for (const finding of findings)
          db.prepare("INSERT OR IGNORE INTO bugsTakenOut VALUES (?,?,?)").run(
            ...([sourceId, pull, finding] as const),
          );
      }),
    putBack: (sourceId: string, pull: number, findings: string[]) =>
      transaction(db, () => {
        for (const finding of findings)
          db.prepare(
            "DELETE FROM bugsTakenOut WHERE sourceId=? AND pull=? AND finding=?",
          ).run(sourceId, pull, finding);
      }),
    // The IDs of the findings.
    takenOut: (sourceId: string): Set<string> =>
      new Set(
        db
          .prepare("SELECT finding FROM bugsTakenOut WHERE sourceId=?")
          .all(sourceId)
          .map((row) => z.string().parse(row.finding)),
      ),
    // Forgets the texts of the tests that ended before this moment. Those of a finding that
    // the owner marked stay as long as it is a known bug.
    forgetTexts: (before: string) =>
      transaction(db, () => {
        const tests = all();
        const out = new Set(outs());
        const kept = new Set(
          tests.flatMap((test) =>
            test.cases.flatMap(({ reviews }) =>
              reviews
                .flatMap((review) => review.found ?? [])
                .filter((found) => found.marked)
                .map((found) => markedId(test.id, found.label))
                .filter((id) => !out.has(id)),
            ),
          ),
        );
        for (const test of tests) {
          if (test.state.kind === "running" || test.state.at >= before)
            continue;
          const cases = test.cases.map((one) => ({
            ...one,
            bugs: one.bugs.map((bug) => {
              if (!bug.text || bug.findings.some((id) => kept.has(id)))
                return bug;
              const { text: _, ...rest } = bug;
              return { ...rest, textRemoved: true as const };
            }),
            reviews: one.reviews.map((review) => ({
              ...review,
              found: review.found?.map((found) =>
                kept.has(markedId(test.id, found.label))
                  ? found
                  : withoutText(found),
              ),
            })),
          }));
          const next = { ...test, cases };
          if (JSON.stringify(next) !== JSON.stringify(test)) save(next);
        }
      }),
    close: () => db.close(),
  };
}

export type BugTests = ReturnType<typeof openBugTests>;
