import { createParsed } from "./parsed.ts";
import { openDatabase, type At } from "./database.ts";
import { z } from "zod";
import { branchName, type BranchName } from "../../shared/schema/branches.ts";
import { branchNames, raiseFormat } from "./format.ts";
import { transaction } from "./transaction.ts";

// The two names of a branch, for the launches whose bot asked for one, and which launch each
// key belongs to.
export function openBranches(path: At) {
  const db = openDatabase(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS branchNames (
      launch TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS branchKeys (
      launch TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, late INTEGER NOT NULL
    ) STRICT;
  `);
  const parsed = createParsed(branchName);
  const keptList = db.kept(
    "SELECT launch, record FROM branchNames ORDER BY rowid",
    (rows) => rows.map((row) => parsed(row.launch, row.record)),
  );
  const keptOne = db.kept(
    "SELECT launch, record FROM branchNames WHERE launch=?",
    (rows) => rows.map((row) => parsed(row.launch, row.record)),
  );
  const of = (launch: string): BranchName | undefined => keptOne(launch)[0];
  const save = (value: BranchName) => {
    raiseFormat(db, branchNames);
    db.prepare(
      "INSERT INTO branchNames VALUES (?,?) ON CONFLICT(launch) DO UPDATE SET record=excluded.record",
    ).run(value.launch, JSON.stringify(value));
  };
  return {
    list: (): BranchName[] => keptList(),
    of,
    save,
    // Remembers that a pull request is its own, once.
    bind: (launch: string, number: number) =>
      transaction(db, () => {
        const known = of(launch);
        if (known && !known.pulls.includes(number))
          save({ ...known, pulls: [...known.pulls, number] });
      }),
    // Only the hash, so the database cannot give a key away. `late` says that the work was
    // over already.
    saveKey(launch: string, hash: string, late: boolean) {
      db.prepare("INSERT OR REPLACE INTO branchKeys VALUES (?,?,?)").run(
        ...[launch, hash, Number(late)],
      );
    },
    ownerOf(hash: string): { launch: string; late: boolean } | undefined {
      const row = db
        .prepare("SELECT launch, late FROM branchKeys WHERE hash=?")
        .get(hash);
      return row && { launch: z.string().parse(row.launch), late: !!row.late };
    },
    close: () => db.close(),
  };
}
