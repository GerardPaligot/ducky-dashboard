import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRead, watchReads, why } from "./refreshes.ts";

function heard() {
  const lines: string[] = [];
  watchReads({
    projectsOf: (where) => (where === "example/a" ? ["a"] : undefined),
    report: (line) => void lines.push(line),
  });
  return lines;
}

test("A read without a reason is heard", () => {
  const lines = heard();
  checkRead("GitHub pulls", "example/a");
  assert.deepEqual(lines, [
    "A read without a reason: GitHub pulls. This is a bug.",
  ]);
});

test("A read for a refresh that is not in the list is heard", () => {
  const lines = heard();
  why.run({ kind: "refresh", name: "nightly" as "work" }, () =>
    checkRead("GitHub pulls"),
  );
  assert.match(lines.join(), /unknown refresh/);
});

test("A read about another project than its reason is heard", () => {
  const lines = heard();
  why.run({ kind: "decision", projectId: "a" }, () =>
    checkRead("GitHub pulls", "example/a"),
  );
  assert.deepEqual(lines, []);
  why.run({ kind: "decision", projectId: "b" }, () =>
    checkRead("GitHub pulls", "example/a"),
  );
  assert.match(lines.join(), /another project/);
});
