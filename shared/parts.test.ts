import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { codeOf } from "../services/index.ts";
import { architectureMethod } from "./architecture.ts";
import {
  partHead,
  partLimits,
  partRules,
  partsAsked,
  partsFor,
  partsIn,
  problemsOfParts,
} from "./parts.ts";
import { allParts, partRow, purposeOf, type Part } from "./schema/parts.ts";
import { type Run } from "./schema/workflows.ts";

const [architecture, simplicity, documentation] = allParts;

// Every list of parts that an Architect can have.
const lists: Part[][] = [
  [architecture],
  [architecture, simplicity],
  [architecture, documentation],
  [...allParts],
];

const found = (part: Part, count: number) =>
  Array.from({ length: count }, () => ({ part }));

const rows = (parts: readonly Part[]) =>
  parts.map((part) => ({ part, checked: "The files.", leftOut: 0 }));

test("Another reviewer takes its part, and the architecture always stays", () => {
  assert.deepEqual(partsFor([]), allParts);
  assert.deepEqual(partsFor(["reviewer", undefined, "tester"]), allParts);
  assert.deepEqual(partsFor(["simplifier"]), [architecture, documentation]);
  assert.deepEqual(partsFor(["docs-reviewer"]), [architecture, simplicity]);
  assert.deepEqual(
    partsFor(["docs-reviewer", "architecture-reviewer", "simplifier"]),
    [architecture],
  );
});

test("The purpose names only the parts that are asked", () => {
  assert.deepEqual(lists.map(purposeOf), [
    "Review the architecture, without editing code.",
    "Review the architecture and simplicity, without editing code.",
    "Review the architecture and documentation, without editing code.",
    "Review the architecture, simplicity, and documentation, without editing code.",
  ]);
});

test("A prompt says which parts it asks for, and an older one asks for none", () => {
  for (const parts of lists) {
    const method = architectureMethod(codeOf(), parts);
    assert.deepEqual(partsIn("Before.\n" + method + "\nAfter."), parts);
  }
  const older = "Never post more than five, most serious first.";
  assert.deepEqual(partsIn("Report only what you can prove.\n" + older), []);
  // A text that only speaks of a part is no request.
  assert.deepEqual(partsIn(`Say ${partHead(simplicity)}.`), []);
  // The words after the limit can change.
  assert.deepEqual(partsIn('Part "simplicity", at most 4 of them'), [
    simplicity,
  ]);
});

test("A part that is not asked is left to the other reviewers", () => {
  assert.deepEqual(
    lists.map(
      (parts) =>
        architectureMethod(codeOf(), parts).match(
          /^Leave (.*) to other reviewers\.$/m,
        )?.[1],
    ),
    [
      "bugs, speed, extra code, documentation, and missing tests",
      "bugs, speed, documentation, and missing tests",
      "bugs, speed, extra code, and missing tests",
      "bugs, speed, and missing tests",
    ],
  );
});

test("Only a review of the workflow, or one by hand, has parts", () => {
  const prompt = architectureMethod(codeOf(), allParts);
  const run = {
    next: { review: [{ requestId: "step" }] },
  } as unknown as Run;
  assert.deepEqual(partsAsked(prompt, undefined, "hand"), allParts);
  assert.deepEqual(partsAsked(prompt, run, "step"), allParts);
  // The final check asks this one for a proof.
  assert.deepEqual(partsAsked(prompt, run, "asked"), []);
});

test("The rules say how each place gets the part", () => {
  const ducky = partRules(allParts, "ducky");
  assert.match(ducky, /exactly one part: architecture, simplicity, documentat/);
  assert.match(ducky, /The part is not the kind, and both are needed/);
  assert.match(ducky, /"part":"documentation"/);
  assert.match(ducky, /did not try the removal/);
  assert.doesNotMatch(ducky, /<!--|in your answer/);
  const pull = partRules([architecture, simplicity], "pull");
  assert.match(pull, /directly after the mark .* `<!-- part:simplicity -->`/);
  assert.doesNotMatch(pull, /documentation|In the JSON/);
  const answer = partRules([architecture], "answer");
  assert.match(answer, /in your answer/);
  assert.doesNotMatch(answer, /removal|<!--|In the JSON/);
});

test("Each part has its own limit, and a secret does not count", () => {
  assert.deepEqual(partLimits, {
    architecture: 5,
    simplicity: 3,
    documentation: 5,
  });
  const full = allParts.flatMap((part) => found(part, partLimits[part]));
  assert.deepEqual(problemsOfParts(full, rows(allParts), allParts), []);
  for (const part of allParts) {
    const secret = { part, secret: true };
    assert.deepEqual(
      problemsOfParts([...full, secret], undefined, allParts),
      [],
    );
    const [problem, ...rest] = problemsOfParts(
      [...full, { part }],
      undefined,
      allParts,
    );
    assert.equal(rest.length, 0);
    assert.equal(problem.at, "findings");
    assert.match(
      problem.problem,
      RegExp(`"${part}" has .* ${partLimits[part]}`),
    );
  }
});

test("A finding needs a part that was asked, and a report a row for each", () => {
  const asked = [architecture, documentation];
  const ats = (...given: Parameters<typeof problemsOfParts>) =>
    problemsOfParts(...given).map((p) => p.at);
  const list = [{ part: architecture }, {}, { part: simplicity }];
  assert.deepEqual(ats(list, rows(asked), asked), [
    "findings.1.part",
    "findings.2.part",
  ]);
  // A secret has a part too.
  assert.deepEqual(ats([{ secret: true }], undefined, asked), [
    "findings.0.part",
  ]);
  for (const wrong of [
    [],
    [architecture],
    [architecture, architecture],
    [architecture, simplicity],
    [...asked, documentation],
  ])
    assert.deepEqual(ats([], rows(wrong), asked), ["parts"], wrong.join());
  // Without a report, there is no row to give.
  assert.deepEqual(ats([], undefined, asked), []);
  // Nothing is checked for an agent that was asked for no part.
  assert.deepEqual(ats([{}, ...found(simplicity, 9)], [], []), []);
});

test("The row of a part is one line and a number", () => {
  const [row] = rows([architecture]);
  assert.ok(partRow.safeParse(row).success);
  for (const wrong of [
    { checked: "" },
    { checked: "One\ntwo" },
    { checked: "x".repeat(301) },
    { leftOut: -1 },
    { leftOut: 1.5 },
    { leftOut: 1001 },
    { more: 1 },
  ])
    assert.ok(
      !partRow.safeParse({ ...row, ...wrong }).success,
      JSON.stringify(wrong).slice(0, 40),
    );
});
