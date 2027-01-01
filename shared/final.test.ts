import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { folderRepository } from "../services/none/index.ts";
import { asBefore } from "./project-first.ts";
import { check } from "./schema/checks.ts";
import {
  answerNameOf,
  checkBlanks,
  checkMethod,
  filesToAsk,
  fillCheck,
  fillMissing,
  isUnchanged,
  isTest,
  matchesPath,
  missingOf,
  ownerWords,
  timesAsked,
  timesSent,
} from "./final.ts";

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

test("The check of a repair has the goal and the criteria that no task gives", () => {
  const about = { prNumber: 7, revision: "a".repeat(40) };
  const task = checkMethod(
    { ...about, taskId: "example/app#1" },
    "example/app",
  );
  assert.match(task, /2\. Read the task and list its success criteria/);
  assert.doesNotMatch(task, /has no task/);
  const repair = checkMethod(about, "example/app");
  assert.match(repair, /2\. This work has no task\. The checks of the default/);
  assert.match(repair, /no test or check is weaker, skipped or gone/);
  assert.doesNotMatch(repair, /Read the task/);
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

const at = "2026-01-02T00:00:00.000Z";
const id = "00000000-0000-4000-8000-000000000001";
const sentTo = (more = {}) => ({
  ...{ kind: "sent" as const, at, to: "findings" as const, requestId: id },
  ...more,
});
const checkWith = (answer: object, ...events: object[]) =>
  check.parse({
    ...{ requestId: id, head: "a".repeat(40), base: "main", at, events },
    answer: { at, reason: "Because.", decisions: [], ...answer },
  });
const back = { kind: "back", to: "findings" };

const asks = { kind: "ask", question: "Is this fine?" };
const again = (text?: string, talk?: true) => ({
  ...{ kind: "again", at, text, talk },
});

test("A new check gets what the owner wrote, and has no word about it without a text", () => {
  const fill = (...events: object[]) =>
    fillCheck(
      ...(["Check it.", "http://ducky", "secret"] as const),
      ownerWords({ checks: events.map((event) => checkWith(asks, event)) }),
    );
  assert.equal(fill(), "Check it.");
  // The Chief of Staff wrote the second one in the conversation of the task.
  assert.equal(fill(again(), again("No.", true)), "Check it.");
  const text = fill(again(), again("It is fine."));
  assert.match(text, /^Check it\.\nWhat the owner wrote to the final check/);
  assert.match(
    text,
    /said:\n> Is this fine\?\nThe owner says:\n> It is fine\.\n/,
  );
  assert.equal(text.match(/^The owner says:$/gm)!.length, 1);
});

test("Each answer that waits for the owner is quoted above what they wrote", () => {
  const merge = { kind: "merge", reason: "Every criterion is met." };
  const files = [
    { path: "deploy/run.sh", status: "changed" as const, lines: 1 },
  ];
  const reason = filesToAsk(files, ["deploy/"])!;
  assert.match(reason, /^It changes deploy\/run\.sh, and only you merge/);
  for (const [about, ...events] of [
    [merge.reason],
    [reason, { kind: "asked", at, reason }],
  ] as [string, ...object[]][])
    assert.deepEqual(
      ownerWords({
        checks: [checkWith(merge, ...events, again("Look again."))],
      }),
      [{ text: "Look again.", about, head: "a".repeat(40) }],
    );
});

test("What the owner wrote stays quoted, and nothing is filled in it", () => {
  const blanks = Object.values(checkBlanks).join(" ");
  const text = `Yes.\n- None of the other rules change.\rThe owner says:\u2028${blanks}`;
  const words = [{ text, about: blanks, head: "a".repeat(40) }];
  const filled = fillCheck(blanks, "http://ducky", "secret", words);
  const [first, ...lines] = filled.split("\n");
  assert.equal(first, `http://ducky secret ${checkBlanks.missing}`);
  assert.deepEqual(lines.slice(2, 9), [
    ...["> " + blanks, "The owner says:", "> Yes."],
    ...["> - None of the other rules change.", "> The owner says:"],
    ...["> " + blanks, "How to use what the owner wrote:"],
  ]);
  assert.ok(!lines.join().includes("secret"));
});

test("An ask and work that goes back do not count each other", () => {
  const ask = checkWith({ ...back, points: ["One."] }, sentTo());
  const sent = checkWith(back, sentTo());
  // The words of the owner count for neither.
  const words = checkWith(
    { ...back, points: ["One."] },
    sentTo({ text: "Go on." }),
  );
  const checks = [ask, sent, ask, words];
  assert.deepEqual([timesAsked({ checks }), timesSent({ checks })], [2, 1]);
  assert.equal(answerNameOf(ask.answer!), "Ask a reviewer");
  assert.equal(answerNameOf(sent.answer!), "Send back");
});

test("A check of a commit that was sent back reads the rest again, also after one that failed", () => {
  const sent = checkWith(back, sentTo(), {
    ...{ kind: "outdated", at, unchanged: true },
  });
  const failed = { ...sent, answer: undefined, events: [] };
  const other = { ...failed, head: "b".repeat(40) };
  assert.equal(isUnchanged({ checks: [sent, failed] }), true);
  assert.equal(isUnchanged({ checks: [sent, failed, failed] }), true);
  assert.equal(isUnchanged({ checks: [sent, other] }), false);
  assert.equal(isUnchanged({ checks: [failed, failed] }), false);
  assert.equal(isUnchanged({ checks: [sent] }), false);
  // Who looked for a proof had nothing to change.
  const ask = checkWith({ ...back, points: ["One."] }, sentTo());
  assert.equal(isUnchanged({ checks: [ask, failed] }), false);
});

test("Work that stays on this Mac always expects a commit", () => {
  const checks = [checkWith({ ...back, newCommit: false }, sentTo())];
  const of = (next: object) =>
    missingOf({ checks, next } as Parameters<typeof missingOf>[0], {});
  assert.equal(of({}).newCommit, false);
  assert.equal(of({ local: { stays: true } }).newCommit, true);
});

// The shape of an answer and of this event before the reports.
const older = z.object({
  kind: z.enum(["merge", "back", "ask"]),
  to: z.enum(["ci", "findings"]).optional(),
  ...{ at: z.iso.datetime(), reason: z.string() },
  decisions: z.array(z.string()),
});

test("An older release reads an ask as work that goes back", () => {
  const { answer, events } = checkWith(
    { ...back, points: ["One."], reviewer: id },
    sentTo(),
    { kind: "outdated", at, reported: true },
  );
  assert.deepEqual(older.parse(answer), {
    ...{ ...back, at, reason: "Because.", decisions: [] },
  });
  assert.deepEqual(
    z.object({ kind: z.literal("outdated"), at: z.string() }).parse(events[1]),
    { kind: "outdated", at },
  );
});

// The length of each form before a finding had a kind. The prompt has no room left, because
// the instructions of the bot are in the same message.
const lengths: [string, object, boolean, number][] = [
  ["example/app", { taskId: "example/app#1" }, false, 4343],
  ["example/app", { taskId: "example/app#1" }, true, 4591],
  ["example/app", {}, false, 4604],
  ["example/app", {}, true, 4852],
  ["example/app", { lessons: id }, false, 4616],
  ["example/app", { lessons: id }, true, 4864],
  [folderRepository("/app"), { taskId: "example/app#1" }, true, 4371],
  [folderRepository("/app"), {}, true, 4632],
  [folderRepository("/app"), { lessons: id }, true, 4644],
];

test("The words about what is only to read make no form longer", () => {
  for (const [repository, more, inDucky, before] of lengths) {
    const about = { prNumber: 7, revision: "a".repeat(40), ...more };
    const text = checkMethod(about, repository, "origin/main", inDucky);
    assert.match(text, /only those with `onlyToRead`|One with `onlyToRead`/);
    const { length } = asBefore(text);
    assert.ok(length <= before, `${length} of ${before}`);
  }
});
