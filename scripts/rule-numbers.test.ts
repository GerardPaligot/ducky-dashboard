import "../testing/setup.ts";
import { folder, temporary } from "../testing/folder.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import {
  still,
  withReturns,
  type RulesWorld,
} from "../server/learned-rules.fixture.ts";

const script = fileURLToPath(new URL("rule-numbers.mjs", import.meta.url));

// The command makes its folder in the one of this process.
function run(...given: string[]) {
  const before = readdirSync(temporary);
  const { status, stderr, stdout } = spawnSync(
    ...[process.execPath, [script, ...given]],
    { encoding: "utf8" },
  );
  const left = readdirSync(temporary).filter((name) => !before.includes(name));
  return { left, status, stderr, stdout };
}

const words =
  /^(Rule \d+|at most \d+ pull requests? can count since|no subject yet, so nothing can count before a look|\d+ of \d+ before|no number from before|\d+ returns in \d+ make it come back|too early below 10|\d+ of \d+ in the looks|Comes back|Too early|Seen less|Not seen again|No longer in the project|no look yet)$/;
const totals =
  /^(\d+ merged rules?|(Comes back|Too early|Seen less|Not seen again|No longer in the project|No look yet|Accepted, without a merge in the database): \d+)$/;

// The output of the command, which has nothing of the project.
function numbersOf(g: RulesWorld) {
  const content = () => {
    const db = new DatabaseSync(g.w.dbPath, { readOnly: true });
    const rows = db
      .prepare("SELECT name FROM sqlite_schema WHERE type='table'")
      .all()
      .map(({ name }) => [name, db.prepare(`SELECT * FROM "${name}"`).all()]);
    db.close();
    return JSON.stringify(rows);
  };
  const file = () =>
    createHash("sha256").update(readFileSync(g.w.dbPath)).digest("hex");
  const before = [file(), content()];
  const { left, status, stderr, stdout } = run(g.w.dbPath);
  assert.equal(status, 0, stderr);
  assert.deepEqual([file(), content()], before);
  assert.deepEqual(left, []);
  const lines = stdout.trim().split("\n");
  for (const line of lines)
    if (line.startsWith("Rule "))
      for (const part of line.split("; ")) assert.match(part, words);
    else assert.match(line, totals);
  return lines;
}

test("The command says how many pull requests can count for a rule, and only numbers", async (t: TestContext) => {
  const { g, id, back } = await withReturns(t);
  // Reviews of another subject, and one that failed, cannot count.
  g.work(2, { use: "security-reviewer" });
  g.work(1, { end: "failed", known: false });
  // Ducky did not look for the merge yet, so only the workflow knows it.
  const url = `https://github.com/example/app/pull/7`;
  const { mergedAt } = g.starts.get(7)!;
  const { openResults } = await import("../server/storage/results.ts");
  const results = openResults(g.w.dbPath);
  results.savePull(url, { state: "merged", mergedAt, stamp: "" }, []);
  results.close();
  const [first, ...rest] = numbersOf(g);
  assert.equal(
    first,
    "Rule 1; at most 10 pull requests can count since; 3 of 10 before; 3 returns in 10 make it come back; no look yet",
  );
  assert.ok(rest.includes("1 merged rule"));
  assert.ok(rest.includes("No look yet: 1"));

  // After a look, it has a state too.
  assert.equal((await g.sends([], [still(id, back.slice(0, 1))])).status, 200);
  const later = numbersOf(g);
  assert.match(later[0], /; 1 of 10 in the looks; Seen less$/);
  assert.ok(later.includes("Seen less: 1"));
});

test("The command says nothing about a database that it cannot read", () => {
  const place = folder("private-name");
  mkdirSync(join(place, "home"));
  const broken = join(place, "home", "ducky.sqlite");
  writeFileSync(broken, "private ".repeat(200));
  for (const path of [broken, join(place, "missing.sqlite")]) {
    const { left, status, stderr, stdout } = run(path);
    assert.equal(status, 1);
    assert.equal(stdout, "");
    assert.match(stderr, /^Ducky could not read this database: \w+\.\n$/);
    assert.deepEqual(left, []);
  }
  assert.deepEqual(readdirSync(place), ["home"]);
  assert.equal(run().status, 1);
});
