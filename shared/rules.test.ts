import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  alwaysReviews,
  conditionOf,
  reviewsWhen,
  examplesOf,
  exceptDocumentation,
  isInList,
  ruleState,
  rulesOf,
  skippedOf,
  whySkipped,
} from "./rules.ts";
import { rule, type ChangedFile, type ReviewRule } from "./schema/rules.ts";

const file = (
  path: string,
  lines = 10,
  more: Partial<ChangedFile> = {},
): ChangedFile => ({ path, status: "changed", lines, ...more });

const none = "no changed file is in its list";
const onlyDocs = "only documentation changed";

test("A reviewer with a list is skipped when no changed file is in it", () => {
  const skipped = (files: string[], ...paths: string[]) =>
    whySkipped(
      { files },
      paths.map((path) => file(path)),
    );
  assert.equal(skipped(["browser/"], "server/a.ts", "browser/b.ts"), undefined);
  assert.equal(skipped(["browser/"], "server/a.ts"), none);
  assert.equal(skipped(["browser/"], "docs/guide.md"), onlyDocs);
  assert.equal(skipped(["browser/"], "docs/guide.md", "server/a.ts"), none);
  assert.equal(
    skipped(exceptDocumentation, "README.md", "docs/a.png"),
    onlyDocs,
  );
  assert.equal(skipped(exceptDocumentation, "README.md", "a.ts"), undefined);
  assert.equal(skipped(["no/such/folder"], "a.ts"), none);
  assert.equal(skipped(["a.ts"]), none);
});

test("A line with ! takes files away, whatever the order of the lines", () => {
  for (const list of [
    ["browser/", "!browser/demo/"],
    ["!browser/demo/", "browser/"],
  ]) {
    assert.ok(isInList(list, "browser/a.ts"));
    assert.ok(!isInList(list, "browser/demo/a.ts"));
    assert.ok(!isInList(list, "server/a.ts"));
  }
  assert.ok(isInList(["!*.md"], "server/a.ts"));
});

test("A renamed file counts with both paths, and a deleted one with its path", () => {
  const files = ["browser/"];
  const moved = { status: "renamed", previous: "browser/a.ts" } as const;
  assert.equal(
    whySkipped({ files }, [file("server/a.ts", 0, moved)]),
    undefined,
  );
  assert.equal(
    whySkipped({ files: exceptDocumentation }, [
      file("docs/a.md", 0, { ...moved, previous: "src/a.ts" }),
    ]),
    undefined,
  );
  const gone = { status: "removed" } as const;
  assert.equal(
    whySkipped({ files }, [file("browser/a.ts", 4, gone)]),
    undefined,
  );
  assert.equal(whySkipped({ files }, [file("server/a.ts", 4, gone)]), none);
});

test("A reviewer with a number of lines counts the whole change", () => {
  const rule = { lines: 50 };
  assert.equal(
    whySkipped(rule, [file("a.ts", 30), file("b.md", 20)]),
    undefined,
  );
  assert.equal(
    whySkipped(rule, [file("a.ts", 12)]),
    "only 12 lines changed, and it starts at 50",
  );
  assert.equal(
    whySkipped(rule, [file("a.ts", 1)]),
    "only 1 line changed, and it starts at 50",
  );
});

test("With both conditions, both must be true", () => {
  const rule = { files: ["browser/"], lines: 50 };
  assert.equal(
    whySkipped(rule, [file("browser/a.ts", 1), file("server/a.ts", 49)]),
    undefined,
  );
  assert.equal(whySkipped(rule, [file("server/a.ts", 80)]), none);
  assert.match(whySkipped(rule, [file("browser/a.ts", 9)])!, /^only 9 lines/);
});

test("A rule needs a condition, and lines that name files of the repository", () => {
  for (const ok of [
    { files: ["src/", "!*.md"] },
    { lines: 1 },
    { files: [".github/"], lines: 100_000 },
  ])
    assert.ok(rule.safeParse(ok).success, JSON.stringify(ok));
  for (const wrong of [
    {},
    { files: [] },
    ...["", "!", "/src", "!/src", "! src", "a\nb", "a".repeat(257)].map(
      (line) => ({ files: [line] }),
    ),
    { files: Array(51).fill("a") },
    ...[0, 1.5, 100_001].map((lines) => ({ lines })),
  ])
    assert.ok(!rule.safeParse(wrong).success, JSON.stringify(wrong));
});

test("The page says a rule in words", () => {
  assert.equal(
    conditionOf({ files: exceptDocumentation, lines: 50 }),
    "more than documentation changed and at least 50 lines changed",
  );
  assert.equal(conditionOf({ files: ["a"] }), "a changed file is in its list");
  assert.equal(
    reviewsWhen("Bee", { byLead: true, rule: { files: ["a"] } }),
    "Bee reviews only when a changed file is in its list. Bee reviews only if the Chief of Staff says that it is needed.",
  );
});

test("A control says a rule in a few words", () => {
  assert.equal(ruleState(), "Always");
  assert.equal(ruleState({ lines: 1 }), "1 line or more");
  assert.equal(
    ruleState({ files: exceptDocumentation, lines: 20 }),
    "Not for documentation, 20 lines or more",
  );
  assert.equal(ruleState({ files: ["a"] }), "Files in its list");
});

const bots = ["a", "b", "c"].map((name) => ({ id: name }));

test("The first reviewer of the code never gets a rule, and neither does one that the owner wants", () => {
  assert.equal(alwaysReviews(["tester", "reviewer", "reviewer"]), 1);
  assert.equal(alwaysReviews(["tester", "perf-reviewer"]), 0);
  const rules = bots.map(({ id }): ReviewRule => ({
    sourceId: "/app",
    botId: id,
    lines: 5,
  }));
  const steps = bots.map((bot, i) => ({
    ...{ bot, requestId: "request-" + bot.id },
    profile: i ? ("reviewer" as const) : ("tester" as const),
  }));
  const given = (...args: Parameters<typeof rulesOf>) =>
    Object.keys(rulesOf(...args) ?? {});
  assert.deepEqual(given(steps, rules, "/app"), ["request-a", "request-c"]);
  assert.deepEqual(given(steps, rules, "/app", ["c"]), ["request-a"]);
  // Without the first one, the next one takes its place.
  const left = steps.filter((s) => s.bot.id !== "b");
  assert.deepEqual(given(left, rules, "/app"), ["request-a"]);
  assert.equal(rulesOf(steps.slice(1, 2), rules, "/app"), undefined);
  assert.equal(rulesOf(steps, rules, "/other"), undefined);
});

test("The form counts the skipped pull requests, and shows files that still exist", () => {
  const pulls = [
    {
      number: 4,
      files: [file("README.md"), file("src/old.ts", 3, { status: "removed" })],
    },
    {
      number: 3,
      files: [
        file("src/new.ts", 1, { status: "renamed", previous: "src/was.ts" }),
        file("src/old.ts"),
      ],
    },
    { number: 2, files: [file("src/was.ts"), file("docs/a.md")] },
    // Not all of its files are known.
    { number: 1, files: [file("docs/a.md")], partial: true as const },
  ];
  assert.equal(skippedOf({ files: ["nothing/"] }, { pulls }), 3);
  assert.equal(skippedOf({ files: ["src/new.ts"] }, { pulls }), 2);
  assert.equal(skippedOf({ files: exceptDocumentation }, { pulls }), 0);
  assert.deepEqual(examplesOf(["src/"], { pulls }), {
    matches: ["src/new.ts"],
    others: ["README.md", "docs/a.md"],
  });
  assert.deepEqual(examplesOf(["src/"], { pulls: [] }), {
    ...{ matches: [], others: [] },
  });
});
