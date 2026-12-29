import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  agentsOf,
  casesOf,
  isUsable,
  knownBugs,
  markedId,
  resultOf,
  sameVersion,
  unusable,
} from "./bug-tests.ts";
import {
  type TestCase,
  type TestFinding,
  type Version,
} from "./schema/bug-tests.ts";
import { type ProfileId } from "./schema/profiles.ts";
import { type ResultFinding } from "./schema/results.ts";

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const commit = (letter: string) => letter.repeat(40);
const time = (n: number) => `2026-01-0${n}T10:00:00.000Z`;

const step = (n: number, botId: number, use: ProfileId = "reviewer") => ({
  ...{ id: uuid(n), projectId: uuid(1), botId: uuid(botId), use, asked: 0 },
  waited: { place: 0, ci: 0, you: 0 },
});

const finding = (
  id: string,
  stepId: number | undefined,
  more: Partial<ResultFinding> = {},
): ResultFinding => ({
  ...{ id, pull: 7, url: "https://example.com/7#" + id, at: time(1) },
  ...{
    stepId: stepId ? uuid(stepId) : undefined,
    fate: "fixed",
    importance: "bug",
  },
  ...more,
});

const launch = (n: number, revision?: string, workflow?: number) => ({
  ...{ requestId: uuid(n), revision },
  workflow: workflow === undefined ? undefined : uuid(workflow),
});

const find = (
  findings: ResultFinding[],
  more: Partial<Parameters<typeof knownBugs>[0]> = {},
) =>
  knownBugs({
    results: {
      findings,
      steps: [step(10, 20), step(11, 21, "security-reviewer")],
    },
    launches: [launch(10, commit("a"), 30), launch(11, commit("b"))],
    ...{ local: [], tests: [], takenOut: new Set() },
    ...more,
  });

test("Several findings about one problem are one bug, whoever found them", () => {
  const bugs = find([
    finding("5", 11, { problem: "4", at: time(2) }),
    finding("4", 10, { problem: "4", fate: "open" }),
    // The same number in another pull request is another problem.
    finding("9", 11, { problem: "4", pull: 8 }),
  ]);
  assert.deepEqual(
    bugs.map((b) => [b.pull, b.findings, b.foundBy, b.comment]),
    [
      [7, ["4", "5"], [uuid(20), uuid(21)], 4],
      [8, ["9"], [uuid(21)], 9],
    ],
  );
  assert.deepEqual(
    bugs[0].readings.map((r) => [r.finding, r.commit, r.runId]),
    [
      ["4", commit("a"), uuid(30)],
      ["5", commit("b"), undefined],
    ],
  );
});

test("Only a real bug that was fixed is known", () => {
  assert.deepEqual(
    find([
      finding("1", 10, { fate: "refused" }),
      finding("2", 10, { importance: "test" }),
      finding("3", 10, { importance: undefined }),
      finding("4", 10, { fate: "open" }),
    ]),
    [],
  );
});

test("A bug without a commit or a text cannot be used, and says why", () => {
  const reasons = (...args: Parameters<typeof find>) =>
    find(...args).map((b) => [b.reason, isUsable(b)]);
  assert.deepEqual(reasons([finding("1", undefined)]), [
    [unusable.revision, false],
  ]);
  assert.deepEqual(reasons([finding("1", 12)], { launches: [launch(12)] }), [
    [unusable.revision, false],
  ]);
  assert.deepEqual(reasons([finding("123.1", 10)]), [[unusable.text, false]]);
  assert.deepEqual(reasons([finding("1", 10)]), [[undefined, true]]);
});

test("The number of a thread comes before the text that Ducky has", () => {
  const inDucky = uuid(10) + ".1";
  const local = [
    { id: inDucky, type: "fix" as const, file: "a.ts", text: "Invented." },
  ];
  const group = (...ids: string[]) =>
    ids.map((id, i) => finding(id, 10, { problem: "p", at: time(i + 1) }));
  assert.equal(find(group("123.1", "456"))[0].comment, 456);
  const [both] = find(group(inDucky, "456"), { local });
  assert.deepEqual([both.comment, both.text], [456, undefined]);
  const [text] = find(group("123.1", inDucky), { local });
  assert.deepEqual([text.comment, text.text?.text], [undefined, "Invented."]);
  // Its text was removed.
  const [gone] = find(group(inDucky), {
    local: [{ ...local[0], text: undefined }],
  });
  assert.equal(gone.reason, unusable.text);
});

test("A bug is taken out with any of its findings", () => {
  const [bug] = find(
    [finding("1", 10, { problem: "1" }), finding("2", 11, { problem: "1" })],
    { takenOut: new Set(["2"]) },
  );
  assert.deepEqual([bug.takenOut, isUsable(bug)], [true, false]);
});

const label = (n: number) => "f-" + String(n).padStart(8, "0");

const found = (n: number, more: Partial<TestFinding> = {}): TestFinding => ({
  ...{ label: label(n), type: "fix", file: "a.ts", text: `Finding ${n}.` },
  ...more,
});

const review = (n: number, labels: TestFinding[], minutes = 1) => ({
  ...{ id: uuid(n), state: "sent" as const, found: labels },
  startedAt: "2026-01-01T10:00:00.000Z",
  endedAt: new Date(
    Date.parse("2026-01-01T10:00:00.000Z") + minutes * 60_000,
  ).toISOString(),
});

const testCase = (more: Partial<TestCase> = {}): TestCase => ({
  ...{ pull: 7, commit: commit("a"), start: commit("c"), runId: uuid(30) },
  ...{ bugs: [], reviews: [], rows: [] },
  comparison: { id: uuid(99), state: "sent" },
  ...more,
});

test("What the owner marked in the test of another bot is a known bug", () => {
  const marked = {
    ...{ id: uuid(50), botId: uuid(22), createdAt: time(3) },
    cases: [
      testCase({
        reviews: [
          review(51, [found(1, { marked: true }), found(2)]),
          review(52, [found(3, { marked: true })]),
        ],
        rows: [{ labels: [label(1), label(3)] }, { labels: [label(2)] }],
      }),
    ],
  };
  const [bug, ...others] = find([], { tests: [marked] });
  assert.deepEqual(others, []);
  const ids = [1, 3].map((n) => markedId(uuid(50), label(n)));
  assert.deepEqual([bug.findings, bug.foundBy], [ids, [uuid(22)]]);
  assert.equal(bug.text!.text, "Finding 1.");
  assert.deepEqual(bug.readings[0], {
    ...{ finding: ids[0], commit: commit("a"), start: commit("c") },
    ...{ runId: uuid(30), at: time(3) },
  });
  const [out] = find([], { tests: [marked], takenOut: new Set([ids[1]]) });
  assert.equal(out.takenOut, true);
});

const ready = (
  pull: number,
  id: string,
  readings: [string, number, number?][],
) => ({
  ...{ pull, findings: [id], comment: Number(id), takenOut: false },
  readings: readings.map(([letter, day, run]) => ({
    ...{ finding: id, commit: commit(letter), at: time(day) },
    start: commit("0"),
    runId: run === undefined ? undefined : uuid(run),
  })),
});

test("A case takes the commit with the most bugs, then the oldest one", () => {
  const [most] = casesOf(
    [
      ready(7, "1", [
        ["a", 1],
        ["b", 2, 30],
      ]),
      ready(7, "2", [["b", 3, 31]]),
    ],
    10,
  );
  assert.deepEqual(
    [most.commit, most.runId, most.bugs.map((b) => [b.id, b.comment])],
    [
      commit("b"),
      uuid(30),
      [
        ["B1", 1],
        ["B2", 2],
      ],
    ],
  );
  const [oldest] = casesOf(
    [ready(7, "1", [["b", 2]]), ready(7, "2", [["a", 1]])],
    10,
  );
  assert.deepEqual(
    [oldest.commit, oldest.bugs.map((b) => b.findings)],
    [commit("a"), [["2"]]],
  );
});

test("The pull requests with the most bugs come first, then the latest", () => {
  const bugs = [
    ready(1, "1", [["a", 1]]),
    ready(1, "2", [["a", 1]]),
    ready(2, "3", [["b", 1]]),
    ready(3, "4", [["c", 1]]),
    { ...ready(4, "5", [["d", 1]]), takenOut: true },
  ];
  const pulls = (most: number) => casesOf(bugs, most).map((c) => c.pull);
  assert.deepEqual(pulls(10), [1, 3, 2]);
  assert.deepEqual(pulls(2), [1, 3]);
});

const as = (instructions: string, more = {}): Version => ({
  settings: {
    ...{ orchestrator: "paseo", account: "work", provider: "claude" },
    ...more,
  },
  instructions,
});

test("The account and the spaces around the instructions make no other version", () => {
  assert.equal(
    sameVersion(as("Look."), as(" Look.\n", { account: "home" })),
    true,
  );
  for (const other of [
    as("Look twice."),
    as("Look.", { model: "opus" }),
    as("Look.", { provider: "codex" }),
    as("Look.", { orchestrator: "orca" }),
  ])
    assert.equal(sameVersion(as("Look."), other), false);
  assert.equal(
    sameVersion(
      as("", { model: "opus", reasoning: "high" }),
      as("", { model: "opus", reasoning: "low" }),
    ),
    false,
  );
});

const bugsOf = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    ...{ id: `B${i + 1}`, findings: [String(i + 1)], comment: i + 1 },
  }));

const cost = (amount: number) => ({
  tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
  amount,
});

// The first version finds `before` bugs and the second one `after`, all of them different.
const compared = (before: number, after: number) => {
  const own = (from: number, count: number) =>
    Array.from({ length: count }, (_, i) => found(from + i));
  const [first, second] = [own(100, before), own(200, after)];
  return testCase({
    bugs: bugsOf(before + after),
    reviews: [review(1, first, 2), review(2, second, 5)],
    rows: [...first, ...second].map((f, i) => ({
      ...{ labels: [f.label], bug: `B${i + 1}` },
    })),
  });
};

const versions = [as("Before."), as("After.")];

const count = (cases: TestCase[], bot = as("Before.")) =>
  resultOf({ versions, cases }, bot, () => cost(1));

test("From three bugs, a difference is clear", () => {
  assert.equal(count([compared(3, 1)]).clear, false);
  assert.equal(count([compared(4, 1)]).clear, true);
  assert.equal(count([compared(1, 4)]).clear, true);
  const one = { versions: [as("Before.")], cases: [compared(4, 0)] };
  assert.equal(resultOf(one, as("Before."), () => cost(1)).clear, undefined);
});

test("Each version has its bugs, its other findings, its cost and its time", () => {
  const one = testCase({
    bugs: bugsOf(4),
    reviews: [
      review(1, [found(1), found(2), found(3)], 2),
      review(2, [found(4), found(5, { marked: true })], 5),
    ],
    rows: [
      { labels: [label(1), label(4)], bug: "B1" },
      { labels: [label(2)], bug: "B2" },
      { labels: [label(3), label(5)] },
    ],
    unread: ["B4"],
  });
  const result = resultOf({ versions, cases: [one] }, as("Before."), (id) =>
    id === uuid(1) ? cost(2) : undefined,
  );
  assert.deepEqual([result.bugs, result.unread], [3, 1]);
  assert.deepEqual(
    result.versions.map((v) => [v.found, v.others, v.time]),
    [
      [2, 1, 120_000],
      [1, 1, 300_000],
    ],
  );
  assert.equal(result.versions[0].cost!.amount, 2);
  assert.equal(result.versions[1].cost!.partial, true);
  assert.deepEqual(
    result.versions.map((v) => v.only.map((b) => b.findings)),
    [[["2"]], []],
  );
  // The one that the owner marked, so that they can undo it.
  assert.deepEqual(
    result.others.map((o) => [o.label, o.versions, o.marked]),
    [[label(5), [0, 1], true]],
  );
});

test("A case left out or not compared counts for no version", () => {
  const whole = compared(2, 1);
  const result = count([
    whole,
    { ...compared(4, 0), pull: 8, leftOut: "Its agent stopped." },
    { ...compared(4, 0), pull: 9, rows: undefined },
  ]);
  assert.deepEqual(
    [result.bugs, result.versions.map((v) => v.found)],
    [3, [2, 1]],
  );
  assert.deepEqual(result.leftOut, [{ pull: 8, reason: "Its agent stopped." }]);
});

test("A result is old when the bot equals none of its versions", () => {
  assert.equal(count([]).old, false);
  assert.equal(count([], as("After.")).old, false);
  assert.equal(count([], as("Another one.")).old, true);
  assert.equal(
    resultOf({ versions, cases: [] }, undefined, () => cost(1)).old,
    true,
  );
});

test("Two versions of ten pull requests need thirty agents at most", () => {
  assert.deepEqual(agentsOf(10, 2), { reviews: 20, comparisons: 10 });
});
