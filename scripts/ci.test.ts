import "../testing/setup.ts";
import { world } from "./app.fixture.ts";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const commit = "a".repeat(40);
const url = "https://github.com/sample/app/actions/runs/7";
const ended = (conclusion: string) => [
  { databaseId: 7, status: "completed", conclusion, url },
];

// A gh that knows pull request 12 and the runs of the current commit. Another question
// fails, and the wait would then not end at once.
function github(mergeable: string, runs: object[]) {
  const f = world();
  f.command("git", `[ "$*" = "rev-parse HEAD" ] && echo ${commit}\n`);
  const pull = JSON.stringify({ headRefOid: commit, mergeable });
  f.command(
    "gh",
    `case "$*" in
  "pr view 12 --json headRefOid,mergeable" | "pr view --json headRefOid,mergeable") echo '${pull}' ;;
  "run list --workflow CI --commit ${commit} --limit 1 --json databaseId,status,conclusion,url") echo '${JSON.stringify(runs)}' ;;
  *) exit 1 ;;
esac
`,
  );
  return f;
}

test("With conflicts, the command ends without a result and never says that CI runs", () => {
  for (const args of [["12"], []]) {
    const { status, stdout } = github("CONFLICTING", []).run("ci.mjs", args);
    assert.equal(status, 2);
    assert.equal(
      stdout,
      "CI did not run for aaaaaaa, because the pull request has conflicts.\n",
    );
  }
});

test("A run that ended gives its link and its result, also with conflicts", () => {
  const good = github("CONFLICTING", ended("success")).run("ci.mjs", ["12"]);
  assert.equal(good.status, 0);
  assert.equal(
    good.stdout,
    `CI has a run for aaaaaaa: ${url}\nCI passed for aaaaaaa.\n`,
  );
  for (const conclusion of ["failure", "cancelled"]) {
    const f = github("MERGEABLE", ended(conclusion));
    const { status, stdout } = f.run("ci.mjs", ["12"]);
    assert.equal(status, 1);
    assert.ok(stdout.includes(url));
    assert.match(stdout, new RegExp(`it ended with "${conclusion}"`));
    assert.match(stdout, /gh run view 7 --log-failed$/m);
  }
});

test("What never changes ends the command at once, without a result", () => {
  const cases: [RegExp, string, (f: ReturnType<typeof world>) => void][] = [
    [/number of the pull request/, "topic", () => {}],
    [/Git could not read/, "12", (f) => f.noGit()],
    [/sign in/, "12", (f) => f.command("gh", "exit 4\n")],
  ];
  for (const [text, number, change] of cases) {
    const f = github("MERGEABLE", ended("success"));
    change(f);
    const { status, stdout } = f.run("ci.mjs", [number]);
    assert.equal(status, 2);
    assert.match(stdout, text);
    assert.doesNotMatch(stdout, /CI passed|has a run/);
  }
  // Only Git is on this computer.
  const f = github("MERGEABLE", ended("success"));
  rmSync(join(f.top, "bin/gh"));
  const { status, stdout } = f.run("ci.mjs", ["12"], {
    PATH: join(f.top, "bin"),
  });
  assert.equal(status, 2);
  assert.match(stdout, /Install gh/);
});
