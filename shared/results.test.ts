import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  aboutIn,
  broughtIn,
  isAbout,
  isEnough,
  median,
  projectResults,
  regroup,
  repairsSomething,
  resultsOf,
  reviewersIn,
  toCsv,
  typeOf,
  versionsOf,
  workedFor,
} from "./results.ts";
import {
  results,
  type ResultFinding,
  type Results,
  type ResultStep,
} from "./schema/results.ts";

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const [first, second] = [uuid(1), uuid(2)];
const project = uuid(9);
const now = Date.parse("2026-06-30T12:00:00.000Z");
const day = 86_400_000;
const ago = (days: number) => new Date(now - days * day).toISOString();
const none = { place: 0, ci: 0, you: 0 };

const review = (
  botId: string,
  pull: number,
  more: Partial<ResultStep> = {},
): ResultStep => ({
  ...{ id: `${botId} ${pull}`, projectId: project, use: "reviewer" },
  ...{ botId, pull, startedAt: ago(1), endedAt: ago(1), end: "finished" },
  ...{ waited: none, asked: 0, findings: "known" },
  ...more,
});

const finding = (
  id: string,
  { botId = "", pull = 1 }: Partial<ResultStep>,
  more: Partial<ResultFinding> = {},
): ResultFinding => ({
  ...{ id, pull, url: `https://github.com/example/app/pull/${pull}#${id}` },
  ...{ stepId: `${botId} ${pull}`, at: ago(1), fate: "open", ...more },
});

const of = (more: Partial<Results>): Results =>
  results.parse({
    ...{ since: ago(365), repository: "example/app", steps: [] },
    ...{ findings: [], pulls: [], works: [], causes: [], ...more },
  });

test("Twenty pull requests are enough to compare, and nineteen are not", () => {
  const many = (count: number) =>
    of({
      steps: Array.from({ length: count }, (_, i) => review(first, i + 1)),
    });
  for (const [count, enough] of [
    [19, false],
    [20, true],
  ] as const) {
    const { clean, pulls } = resultsOf(many(count), first, { now });
    // The number is there in both cases.
    assert.deepEqual([pulls.length, clean.length], [count, count]);
    assert.equal(isEnough(pulls.length), enough);
  }
  // Two reviews of one pull request are one pull request.
  const twice = of({
    steps: [review(first, 1), review(first, 1, { id: "again" })],
  });
  assert.equal(resultsOf(twice, first, { now }).pulls.length, 1);
});

test("Only a review that ended well can say that there was nothing", () => {
  const found = of({
    steps: [
      review(first, 1),
      review(first, 2, { end: "failed" }),
      review(first, 3, { end: "stopped" }),
      review(first, 4, { findings: "unsure" }),
      review(first, 5, { findings: "private" }),
      review(first, 6, {
        ...{ end: "skipped", startedAt: undefined, readyAt: ago(1) },
        ...{ reason: "Only documentation changed.", findings: undefined },
      }),
    ],
  });
  const { clean, ends, pulls, unsure } = resultsOf(found, first, { now });
  assert.deepEqual([pulls, clean, unsure], [[1, 4, 5], [1], [4, 5]]);
  assert.deepEqual(
    [ends.finished, ends.failed, ends.stopped, ends.skipped],
    [3, 1, 1, 1],
  );
});

test("A problem of two bots is of neither alone, and one that nobody compared is not counted", () => {
  const [a, b] = [review(first, 1), review(second, 1)];
  const bug = { importance: "bug" } as const;
  const found = of({
    steps: [a, b],
    findings: [
      finding("1", a, { ...bug, problem: "1" }),
      finding("2", b, { ...bug, problem: "1" }),
      // The same bot twice is still one bot.
      finding("3", a, { ...bug, problem: "3" }),
      finding("4", a, { ...bug, problem: "3" }),
      finding("5", b),
    ],
  });
  const ids = (list: ResultFinding[]) => list.map((f) => f.id);
  const mine = resultsOf(found, first, { now });
  const theirs = resultsOf(found, second, { now });
  assert.deepEqual([ids(mine.only), ids(theirs.only)], [["3", "4"], []]);
  assert.deepEqual(ids(mine.importance.bug), ["1", "3", "4"]);
  assert.deepEqual(ids(theirs.unjudged), ["5"]);
});

test("The cost of a real bug counts a problem once, and stays unknown without a price", () => {
  const cost = (amount?: number) => ({
    cost: {
      known: {
        tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
        amount,
      },
    },
  });
  const a = review(first, 1, cost(4));
  const bugs = ["1", "2"].map((id) =>
    finding(id, a, { importance: "bug", problem: "1" }),
  );
  const perBug = (steps: ResultStep[], findings = bugs) =>
    resultsOf(of({ steps, findings }), first, { now }).perBug;
  assert.equal(perBug([a, review(first, 2, cost(2))]), 6);
  assert.equal(perBug([a], []), undefined);
  assert.equal(perBug([review(first, 1, { cost: {} })]), undefined);
});

test("A period and a version of the instructions choose the reviews", () => {
  const found = of({
    steps: [
      review(first, 1, { startedAt: ago(80), instructions: "old" }),
      review(first, 2, { startedAt: ago(20), instructions: "old" }),
      review(first, 3, { startedAt: ago(5), instructions: "new" }),
    ],
  });
  const pulls = (options: object) =>
    resultsOf(found, first, { now, ...options }).pulls;
  assert.deepEqual(pulls({ days: 30 }), [2, 3]);
  assert.deepEqual(pulls({ days: 90 }), [1, 2, 3]);
  assert.deepEqual(pulls({ instructions: "old" }), [1, 2]);
  assert.deepEqual(versionsOf(found, first), [
    { instructions: "new", since: ago(5) },
    { instructions: "old", since: ago(80) },
  ]);
});

test("A bot that only skipped is a reviewer, and a problem counts for who reviewed its cause", () => {
  const skipped = review(second, 1, {
    ...{ end: "skipped", startedAt: undefined, readyAt: ago(1) },
  });
  const found = of({
    // A problem of these days, in what it read long before them.
    steps: [
      review(first, 1, { startedAt: ago(60), endedAt: ago(60) }),
      ...[review(first, 2), skipped],
    ],
    causes: [
      { ...{ projectId: project, item: { pull: 8 } }, cause: 2, at: ago(1) },
      {
        ...{ projectId: project, item: { taskId: "example/app#3" } },
        ...{ cause: 1, at: ago(1) },
      },
      { ...{ projectId: project, item: { pull: 9 } }, cause: 5, at: ago(1) },
      { ...{ projectId: project, item: { pull: 7 } }, cause: 2, at: ago(45) },
    ],
  });
  assert.deepEqual(reviewersIn(found), [first, second]);
  assert.equal(resultsOf(found, first, { days: 30, now }).causes.length, 2);
  assert.equal(resultsOf(found, first, { now }).causes.length, 3);
  // It did not read that one.
  assert.equal(resultsOf(found, second, { now }).causes.length, 0);
});

test("A question is not work, and an end that nobody saw has no time", () => {
  const step = review(first, 1, { startedAt: ago(1), endedAt: ago(0) });
  assert.equal(workedFor({ ...step, asked: day / 4 }), (day * 3) / 4);
  assert.equal(workedFor({ ...step, endedAt: undefined }), undefined);
  assert.deepEqual(
    [median([]), median([3, 1, 2]), median([4, 2])],
    [...[undefined, 2, 3]],
  );
});

test("A project compares its last days with those before, once it recorded them", () => {
  const merged = (pull: number, days: number) => ({
    ...{ number: pull, url: "", state: "merged", failures: 0 },
    mergedAt: ago(days),
  });
  const work = (pull: number, days: number, more = {}) => ({
    ...{ id: uuid(100 + pull), projectId: project, pull, startedAt: ago(days) },
    ...{ sentBack: 0, conflicts: 0, questions: 0, changes: 0 },
    ...{ asked: 0, waited: none },
    ...more,
  });
  const found = {
    pulls: [merged(1, 2), merged(2, 3), merged(3, 40)],
    works: [work(1, 4), work(2, 7, { changes: 1 }), work(3, 41)],
    // The same checkout can be in another project.
    causes: [project, uuid(8)].map((projectId) => ({
      ...{ projectId, item: { pull: 9 }, cause: 1, at: ago(1) },
    })),
  } as Partial<Results>;
  const { before, now: last } = projectResults(of(found), project, 30, now);
  assert.deepEqual(
    [last.pulls, last.toMerge, last.straight, last.problems],
    [2, 3 * day, 1, 1],
  );
  assert.deepEqual([before?.pulls, before?.toMerge], [1, day]);
  const young = of({ ...found, since: ago(59) });
  assert.equal(projectResults(young, project, 30, now).before, undefined);
  assert.equal(projectResults(of(found), uuid(8), 30, now).now.pulls, 0);
});

test("The start of a title says the type of a change", () => {
  assert.equal(typeOf("feat(tasks)!: list them"), "feat");
  assert.equal(typeOf("Update: everything"), "other");
  assert.equal(typeOf("No type"), "other");
  for (const title of ["fix: the list", "A crash of the page", "Broken tabs"])
    assert.ok(repairsSomething(title), title);
  for (const title of ["feat: a prefix", "Debug panel", "docs: the guide"])
    assert.ok(!repairsSomething(title), title);
});

test("The export has a line for each fact, and no cell that a sheet would run", () => {
  const a = review(first, 1, {
    model: "=cmd()",
    reason: 'He said "no", twice',
  });
  const csv = toCsv(
    of({
      steps: [a],
      findings: [finding("1", a, { importance: "bug" }), finding("2", {})],
      causes: [{ projectId: project, item: { pull: 8 }, cause: 1, at: ago(1) }],
    }),
    (id) => (id === first ? "Reviewer" : undefined),
  );
  const [head, step, one, two, problem, ...rest] = csv.split("\r\n");
  assert.equal(rest.length, 0);
  assert.match(step, /^step,.*,Reviewer,reviewer,/);
  assert.match(step, /,'=cmd\(\),/);
  assert.match(step, /"He said ""no"", twice"/);
  assert.match(one, /^finding,1,Reviewer,.*,open,.*,bug,/);
  assert.match(two, /^finding,2,Unknown,/);
  assert.match(problem, /^problem,.*,1$/);
  const width = head.split(",").length;
  assert.equal(one.split(",").length, width);
});

test("A finding that moves takes the importance of its new problem, or gives its own", () => {
  const all = [
    { id: "11", importance: "bug", problem: "11" },
    { id: "12", importance: "test", problem: "11" },
    { id: "13", importance: "none", problem: "13" },
    { id: "14" },
  ] as Pick<ResultFinding, "id" | "importance" | "problem">[];
  const move = (id: string, to?: string) =>
    regroup(
      all,
      all.find((f) => f.id === id)!,
      all.find((f) => f.id === to),
    ).map((f) => [f.id, f.importance, f.problem]);
  assert.deepEqual(move("12", "13"), [
    ["11", "bug", "11"],
    ["13", "none", "12"],
    ["12", "none", "12"],
  ]);
  // Nobody judged this one.
  assert.deepEqual(move("13", "14"), [
    ["14", "none", "13"],
    ["13", "none", "13"],
  ]);
  assert.deepEqual(move("12"), [
    ["11", "bug", "11"],
    ["12", "test", "12"],
  ]);
  assert.deepEqual(move("12", "11"), []);
});

test("A finding that only the owner can judge stays not judged when a group changes", () => {
  const own = { id: "11", problem: "11", byItself: true };
  const other = { id: "12", importance: "bug", problem: "11" } as const;
  const third = { id: "13" };
  const all = [own, other, third];
  const move = (...given: [(typeof all)[number], (typeof all)[number]?]) =>
    regroup(all, ...given).map((f) => [f.id, f.importance, f.problem]);
  assert.deepEqual(move(other), [
    ["11", undefined, "11"],
    ["12", "bug", "12"],
  ]);
  // It brings nothing to a problem that nobody judged.
  assert.deepEqual(move(own, third), [
    ["12", "bug", "12"],
    ["13", undefined, "11"],
    ["11", undefined, "11"],
  ]);
  assert.deepEqual(move(third, own), [
    ["11", undefined, "11"],
    ["12", "bug", "11"],
    ["13", "bug", "11"],
  ]);
});

test("The numbers of a reviewer come from what became of each comment, and nothing is hidden", () => {
  const [a, b, old] = [
    review(first, 1),
    review(first, 2),
    review(second, 3, { startedAt: ago(40), endedAt: ago(40) }),
  ];
  const alone = review("", 4, { id: "alone", botId: undefined });
  const { reviewers, unknown } = broughtIn(
    of({
      steps: [a, b, old, alone],
      findings: [
        finding("1", a, { fate: "fixed" }),
        finding("2", a, { fate: "fixed" }),
        finding("3", a, { fate: "refused" }),
        // Nobody answered it.
        finding("4", b),
        finding("5", b, { fate: "closed" }),
        finding("6", b, { fate: "unknown" }),
        finding("7", old, { at: ago(40), fate: "fixed" }),
        // From before the mark of the reviewers.
        finding("8", {}, { stepId: undefined }),
        finding("9", {}, { stepId: undefined, at: ago(31) }),
        // No bot started this agent.
        finding("10", {}, { stepId: "alone" }),
      ],
    }),
    { now },
  );
  assert.deepEqual(
    reviewers.map(({ botId, comments, fates, pulls }) => [
      ...[botId, pulls.length, comments.length],
      ...[fates.fixed, fates.refused, fates.open].map((f) => f.length),
      ...[fates.closed, fates.unknown].map((f) => f.length),
    ]),
    // The second one reviewed nothing in the last 30 days.
    [[first, 2, 6, 2, 1, 1, 1, 1]],
  );
  assert.deepEqual(
    unknown.comments.map((f) => f.id),
    ["8", "10"],
  );
  assert.deepEqual(
    [unknown.fates.open.length, unknown.fates.fixed.length],
    [2, 0],
  );
});

test("What the last 30 days need gives the same numbers as the whole project", () => {
  const old = { startedAt: ago(40), endedAt: ago(40) };
  const steps = [
    review(first, 1),
    // Its comment came later, and must keep its author.
    review(first, 2, old),
    review(first, 3, old),
    review(second, 4, { startedAt: undefined, readyAt: ago(2) }),
  ];
  const all = of({
    steps,
    findings: [
      finding("1", steps[0], { fate: "fixed" }),
      finding("2", steps[1], { at: ago(3) }),
      finding("3", steps[1], { at: ago(40) }),
      finding("4", steps[2], { at: ago(40) }),
      finding("5", { pull: 5 }, { stepId: undefined }),
    ],
  });
  const about = aboutIn(new URLSearchParams("days=30"))!;
  assert.deepEqual(about, { days: 30 });
  const isAsked = isAbout(about, all.steps, all.findings, now);
  const some = {
    ...{ ...all, steps: all.steps.filter(isAsked) },
    findings: all.findings.filter(({ pull }) => isAsked({ pull })),
  };
  assert.deepEqual(broughtIn(some, { now }), broughtIn(all, { now }));
  assert.deepEqual(
    [some.steps.map((s) => s.pull), some.findings.map((f) => f.id)],
    [
      [1, 2, 4],
      ["1", "2", "3", "5"],
    ],
  );
  // Only the periods that the page offers.
  assert.equal(aboutIn(new URLSearchParams("days=31")), undefined);
});
