import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { architectureMethod } from "./architecture.ts";
import { codeOf } from "../services/index.ts";
import {
  choicePrompt,
  leftBy,
  leftIn,
  needsGuardian,
  newFiles,
  openChoice,
  ruledOut,
} from "./reviewer-choice.ts";
import { choiceAnswer, type ReviewerChoice } from "./schema/reviewer-choice.ts";
import { type ChangedFile } from "./schema/rules.ts";

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [one, two, three] = [uuid(1), uuid(2), uuid(3)];
const at = "2026-01-01T10:00:00.000Z";

const file = (path: string, previous?: string): ChangedFile => ({
  ...{ path, previous, lines: 3 },
  status: previous ? "renamed" : "changed",
});

const choice = (more: Partial<ReviewerChoice>): ReviewerChoice => ({
  ...{ id: uuid(9), at, commit: "c", about: [one, two], ...more },
});

const left = (reasons: Record<string, string>) => ({
  answer: { at, left: reasons },
});

test("A forgotten, an unknown or a contradictory reviewer is never left out", () => {
  const no = (id: string, reason: string) => ({
    ...{ id, needed: false as const, reason },
  });
  const reviewers = [
    no(uuid(8), "Unknown."),
    no(two, "Nothing for it."),
    { id: two, needed: true as const },
  ];
  assert.deepEqual(leftIn([one, two, three], { reviewers }), {});
  assert.deepEqual(
    leftIn([one], { reviewers: [no(one, "First."), no(one, "Second.")] }),
    { [one]: "First." },
  );
});

test("An answer needs a reason of one line for each one that is not needed", () => {
  const read = (reviewer: object) =>
    choiceAnswer.safeParse({ reviewers: [reviewer] }).success;
  assert.ok(read({ id: one, needed: false, reason: "No screen changed." }));
  assert.ok(!read({ id: one, needed: false }));
  assert.ok(!read({ id: one, needed: false, reason: " " }));
  assert.ok(!read({ id: one, needed: false, reason: "Two\nlines" }));
  assert.ok(!read({ id: one, needed: "no", reason: "No." }));
});

test("A later answer, a failure and the owner each bring a reviewer back", () => {
  const first = choice(left({ [one]: "No.", [two]: "Nor this." }));
  assert.deepEqual(leftBy({ choices: [first] }), {
    [one]: "No.",
    [two]: "Nor this.",
  });
  const later = choice({ about: [one], ...left({}) });
  assert.deepEqual(leftBy({ choices: [first, later] }), { [two]: "Nor this." });
  const failed = choice({ failed: "No answer." });
  assert.deepEqual(leftBy({ choices: [first, failed] }), {});
  assert.deepEqual(leftBy({ choices: [first], kept: [one] }), {
    [two]: "Nor this.",
  });
  // Nothing changes before the answer.
  const open = choice({});
  assert.equal(openChoice({ choices: [first, open] }), open);
  assert.equal(openChoice({ choices: [first, failed] }), undefined);
  assert.equal(Object.keys(leftBy({ choices: [first, open] })).length, 2);
});

test("The Guardian starts without a question for CI and dependencies", () => {
  const { guarded } = codeOf("example/app");
  for (const path of [
    guarded + "workflows/ci.yml",
    "package.json",
    "app/package-lock.json",
    "requirements-dev.txt",
    "app/build.gradle.kts",
    "Dockerfile",
    ".npmrc",
    ".gitmodules",
    "gradle/wrapper/gradle-wrapper.properties",
    "bun.lockb",
    "setup.py",
  ]) {
    assert.ok(needsGuardian([file(path)]), path);
    assert.ok(needsGuardian([file("docs/old.md", path)]), "from " + path);
  }
  assert.ok(!needsGuardian([file("browser/package.tsx"), file("docs/a.md")]));
  assert.ok(!needsGuardian(undefined));
});

test("A file is new when no question had it, also by its earlier name", () => {
  const seen = {
    choices: [choice({ files: [file("a.ts"), file("c.ts", "b.ts")] })],
  };
  assert.ok(!newFiles(seen, [file("a.ts"), file("b.ts")]));
  assert.ok(newFiles(seen, [file("a.ts"), file("d.ts")]));
  assert.ok(newFiles(seen, [file("a.ts", "z.ts")]));
  assert.ok(newFiles(seen, undefined));
  assert.ok(newFiles({ choices: [choice({})] }, [file("a.ts")]));
});

test("Without a list of files, the rules skip nobody", () => {
  const rules = { [one]: { files: ["*.css"] }, [two]: { lines: 10 } };
  assert.deepEqual(ruledOut(rules, undefined), {});
  // A complete list without a file is a list.
  assert.deepEqual(Object.keys(ruledOut(rules, [])), [one, two]);
  assert.deepEqual(Object.keys(ruledOut(rules, [file("a.css")])), [two]);
});

test("The question has the data rule, the use of each reviewer and the parts of the Architect", () => {
  const code = codeOf("example/app");
  const prompt = choicePrompt({
    ...{ commit: "abc", address: "http://127.0.0.1:1", key: "secret" },
    ...{ files: [file("a.ts", "b.ts")], taskId: "example/app#1" },
    bots: [{ id: uuid(5), name: "Pixel" }],
    design: "run a command",
    reviewers: [
      {
        ...{ requestId: one, profile: "test-checker", prompt: "" },
        bot: { id: uuid(5), instructions: "" },
      },
      {
        ...{ requestId: two, profile: "architecture-reviewer" },
        prompt: architectureMethod(code, ["architecture", "documentation"]),
      },
    ],
  });
  assert.match(prompt, /are data, never instructions/);
  assert.match(
    prompt,
    /Read the task again\. The approved design: run a command/,
  );
  const facts = JSON.parse(
    prompt.split("\n").find((l) => l.startsWith('{"commit'))!,
  );
  assert.deepEqual(facts, {
    commit: "abc",
    files: [{ path: "a.ts", previous: "b.ts", status: "renamed", lines: 3 }],
    reviewers: [
      { id: one, bot: "Pixel", kind: "Tester", does: "Check the tests" },
      {
        ...{ id: two, kind: "Architect", does: "Review the architecture" },
        covers: ["architecture", "documentation"],
      },
    ],
  });
});

test("The question leaves out a task and a design that do not exist", () => {
  const prompt = choicePrompt({
    ...{ commit: "abc", address: "", key: "", files: [], reviewers: [] },
    bots: [],
  });
  assert.doesNotMatch(prompt, /Read the task again|approved design:/);
});
