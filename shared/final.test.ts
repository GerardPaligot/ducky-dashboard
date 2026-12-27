import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkBlanks, fillMissing, isTest, matchesPath } from "./final.ts";

test("Ducky knows a test from its path", () => {
  for (const path of [
    ...["src/a.test.ts", "a/b.cy.ts", "a_test.go", "test_a.py", "ATest.kt"],
    ...["Tests/A.swift", "AppTests/A.swift", "app/src/androidTest/A.kt"],
    ...["integration-tests/a.ts", "unit_tests/a.py", "spec/a.rb", "e2e/a.ts"],
    ...["conftest.py", "src/__snapshots__/a.snap", "AppTestCase.php"],
  ])
    assert.ok(isTest(path), path);
  for (const path of ["src/latest/a.ts", "contest/a.ts", "src/attest.ts"])
    assert.ok(!isTest(path), path);
});

test("A guarded folder covers all that is in it, with or without a slash", () => {
  for (const [pattern, path] of [
    ["server/storage", "server/storage/a/b.ts"],
    ["server/storage/", "server/storage/a.ts"],
    ["./server/storage/", "server/storage/a.ts"],
    ["./*.sql", "a.sql"],
    ["*.sql", "db/a.sql"],
    ["package.json", "apps/web/package.json"],
    ["server/**/keys.ts", "server/keys.ts"],
    ["server/**/keys.ts", "server/a/b/keys.ts"],
    ["Server/a.ts", "server/a.ts"],
  ])
    assert.ok(matchesPath(pattern, path), `${pattern} covers ${path}`);
  for (const [pattern, path] of [
    ["server/storage", "server/storage.ts"],
    ["server/*.ts", "server/a/b.ts"],
    ["a.ts", "axts"],
    [".github/", "docs/github/a.md"],
  ])
    assert.ok(!matchesPath(pattern, path), `${pattern} leaves ${path}`);
});

test("What is missing cannot leave its quote in the next prompt", () => {
  const text = "One.\nTwo.\rThree.\u2028Four.\u001b[0m $& <key>";
  const [first, ...lines] = fillMissing(checkBlanks.missing, {
    ...{ by: "check", text },
  }).split(/[\n\r\u2028]/u);
  assert.equal(first, "The final check says:");
  assert.equal(lines.length, 4);
  assert.ok(lines.every((line) => line.startsWith("> ")));
  assert.equal(lines[3], "> Four. [0m $& <key>");
});
