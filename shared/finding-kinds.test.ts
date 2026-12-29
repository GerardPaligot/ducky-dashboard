import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { kindRules, kindsLine, problemsOfFinding } from "./finding-kinds.ts";
import { type Corrects } from "./schema/finding-kinds.ts";
import { type ProfileId } from "./schema/profiles.ts";

const requestId = "00000000-0000-4000-8000-000000000001";
const proof = { way: "code" as const, how: "Read it.", result: "It is empty." };

const rules = (
  where: "ducky" | "pull" | "answer",
  corrects: Corrects = "all",
  profile: ProfileId = "reviewer",
) =>
  kindRules({
    ...{ where, corrects, profile, requestId, repository: "example/app" },
  });

test("Every place says the kinds, the proof and that a secret is a bug", () => {
  for (const where of ["ducky", "pull", "answer"] as const)
    for (const corrects of ["all", "bugs"] as const) {
      const text = rules(where, corrects);
      assert.match(text, /`bug`: something goes wrong, and you prove it/);
      assert.match(text, /Without a proof it is no bug/);
      assert.match(text, /A secret in a commit is always a bug/);
      assert.match(text, /never the steps to use a security problem/);
    }
});

test("Only the place of the findings says how to write them", () => {
  assert.match(rules("ducky"), /"proof":\{"way":"code"/);
  assert.doesNotMatch(rules("ducky"), /<!-- ducky|Number your findings/);
  assert.match(rules("answer"), /in your answer\.$/);
  assert.doesNotMatch(rules("answer"), /<!-- ducky|In the JSON/);
  const pull = rules("pull");
  assert.ok(pull.includes(`<!-- ducky:${requestId} 1 bug --> 🤖`));
  assert.match(pull, /Never put the proof on GitHub/);
});

test("On the pull request, a bug and a secret are always on a line", () => {
  for (const corrects of ["all", "bugs"] as const)
    assert.match(
      rules("pull", corrects),
      /Put a bug, also a secret, or a missing test always on a line/,
    );
  const text = /Put every improvement in the text of the review/;
  assert.match(rules("pull", "bugs"), text);
  assert.doesNotMatch(rules("pull"), text);
  assert.doesNotMatch(rules("ducky", "bugs"), text);
});

test("What a bot could not check keeps the mark without a number", () => {
  const gap = /could not check keeps the mark above, without a number/;
  assert.match(rules("pull", "all", "tester"), gap);
  assert.doesNotMatch(rules("pull"), gap);
  assert.doesNotMatch(rules("ducky", "all", "tester"), gap);
});

test("A bug needs a proof, and a secret is a bug without one", () => {
  const at = (...given: Parameters<typeof problemsOfFinding>) =>
    problemsOfFinding(...given).map((p) => p.at);
  assert.deepEqual(at({ kind: "bug" }, true), ["proof"]);
  assert.deepEqual(at({ kind: "bug", proof }, true), []);
  assert.deepEqual(at({ kind: "test" }, true), []);
  assert.deepEqual(at({ kind: "improvement" }, true), []);
  assert.deepEqual(at({ kind: "bug", secret: true }, true), []);
  for (const kind of ["test", "improvement"] as const)
    assert.deepEqual(at({ kind, secret: true }, true), ["kind"]);
  assert.deepEqual(at({}, true), ["kind"]);
  // An older prompt does not ask for it.
  assert.deepEqual(at({}, false), []);
});

test("The line of the kinds leaves out each zero", () => {
  assert.equal(
    kindsLine({ bug: 2, test: 1, improvement: 0 }, 3),
    "2 bugs corrected · 1 missing test corrected · 3 improvements to read",
  );
  assert.equal(
    kindsLine({ bug: 0, test: 0, improvement: 0 }, 1),
    "1 improvement to read",
  );
  assert.equal(kindsLine({ bug: 0, test: 0, improvement: 0 }, 0), "");
});
