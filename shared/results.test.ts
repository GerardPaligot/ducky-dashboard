import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { folderRepository } from "../services/none/index.ts";
import { noCost, periodOf, type Spent } from "./costs.ts";
import {
  broughtIn,
  compareReviewers,
  costOfBot,
  coversLast,
  decisionsIn,
  isEnough,
  median,
  noTurn,
  numbersOf,
  projectResults,
  regroup,
  repairsSomething,
  resultsOf,
  reviewersIn,
  toResultCheck,
  typeOf,
  versionsOf,
  workedFor,
  workflowIn,
} from "./results.ts";
import { toCsv } from "./results-csv.ts";
import { type Check } from "./schema/checks.ts";
import { type ProjectCosts } from "./schema/costs.ts";
import {
  results,
  type ResultCheck,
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
    ...{
      findings: [],
      pulls: [],
      works: [],
      checks: [],
      causes: [],
      workCauses: [],
      ...more,
    },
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
      // Its own bot did the final check, so nobody judged it.
      finding("6", b, { problem: "6" }),
    ],
  });
  const ids = (list: ResultFinding[]) => list.map((f) => f.id);
  const mine = resultsOf(found, first, { now });
  const theirs = resultsOf(found, second, { now });
  assert.deepEqual([ids(mine.only), ids(theirs.only)], [["3", "4"], []]);
  assert.deepEqual(ids(mine.importance.bug), ["1", "3", "4"]);
  assert.deepEqual(ids(theirs.unjudged), ["5", "6"]);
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

// `count` reviews of a bot in pull requests of its own, the first one with these findings.
const reviewed = (n: number, count: number, ...values: string[]) => {
  const steps = Array.from({ length: count }, (_, i) =>
    review(uuid(n), n * 100 + i),
  );
  const findings = values.map((value, i) =>
    finding(`${n}-${i}`, steps[0], {
      ...(value && { importance: value as "bug", problem: `${n}-${i}` }),
    }),
  );
  return { steps, findings };
};

const compared = (parts: ReturnType<typeof reviewed>[], options = {}) =>
  compareReviewers(
    of({
      steps: parts.flatMap((p) => p.steps),
      findings: parts.flatMap((p) => p.findings),
    }),
    { now, ...options },
  );

const idsOf = (list: { botId: string }[]) => list.map((r) => r.botId);

test("The reviewers with enough pull requests come first, each part with the most real bugs first", () => {
  const { enough, few } = compared([
    // Without a finding, then with the most findings, but no missing test.
    reviewed(1, 22),
    reviewed(2, 20, "bug", "none", "none", "none", ""),
    // Its findings decide, also one that nobody judged. Then its missing test, then its bugs.
    reviewed(3, 20, "bug", "test", "none"),
    reviewed(4, 20, "bug", "test", "none", ""),
    reviewed(5, 20, "bug", "bug"),
    // One pull request is missing.
    reviewed(6, 19, "test"),
    reviewed(7, 19, "bug", "bug", "bug"),
  ]);
  assert.deepEqual(idsOf(enough), [5, 4, 3, 2, 1].map(uuid));
  assert.deepEqual(idsOf(few), [7, 6].map(uuid));
  const { judged, total, worked } = enough.at(-1)!;
  assert.deepEqual([judged.length, total, worked], [0, 0, true]);
});

test("Only the judged findings that were compared can be those of one reviewer", () => {
  const step = review(first, 1);
  const { few } = compareReviewers(
    of({
      steps: [step, review(second, 2, { end: "skipped" })],
      findings: [
        finding("1", step, { importance: "bug", problem: "1" }),
        // Its own bot did the final check.
        finding("2", step, { problem: "2" }),
        finding("3", step),
        // Only the owner judged it.
        finding("4", step, { importance: "test" }),
      ],
    }),
    { now },
  );
  const [a, b] = few;
  assert.deepEqual([a.judged.length, a.total], [2, 4]);
  assert.deepEqual([a.matched.length, a.own.only.length], [1, 1]);
  assert.deepEqual([a.worked, b.worked], [true, false]);
});

test("A reviewer whose review failed, was stopped or has an unknown end still worked", () => {
  for (const end of ["failed", "stopped", "unsure"] as const) {
    const steps = [review(first, 1, { end })];
    const { few } = compareReviewers(of({ steps }), { now });
    assert.equal(few[0].worked, true, end);
  }
});

test("Only the reviews of the project and of these days are compared", () => {
  const { steps, findings } = reviewed(1, 20, "bug");
  const other = steps.map((s) => ({ ...s, projectId: uuid(8) }));
  assert.equal(compared([{ steps, findings }], { days: 30 }).enough.length, 1);
  const old = steps.map((s) => ({ ...s, startedAt: ago(40) }));
  const { few } = compared([{ steps: old, findings }], { days: 30 });
  assert.deepEqual([few[0].total, few[0].worked], [0, false]);
  const about = { projectId: project };
  assert.deepEqual(compared([{ steps: other, findings }], about), {
    ...{ enough: [], few: [] },
  });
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
  assert.deepEqual([last.straightShare, before?.straightShare], [0.5, 1]);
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
  assert.match(problem, /^problem,.*,1,,$/);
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

const priced = (amount?: number, more = {}) => ({
  ...{ tokens: { ...noCost.tokens, output: 1000 }, amount, ...more },
});
const paid = (amount?: number) => ({ cost: { known: priced(amount) } });

// What the bots used, each time at once.
const costsOf = (...used: [botId: string, days: number, amount?: number][]) => {
  const spent = used.map(([botId, days, amount], i): Spent => ({
    // The periods of the costs end at this moment.
    at: new Date(Date.now() - days * day).toISOString(),
    cost: priced(amount, amount === undefined ? { partial: true } : {}),
    turn: { launch: String(i), botId, step: "auto" },
  }));
  return {
    periods: [periodOf(30, spent, [])],
    merged: [],
  } as ProjectCosts;
};

const run = uuid(50);
const checked = (n: number, more: Partial<ResultCheck> = {}): ResultCheck => ({
  ...{ id: "check " + n, projectId: project, runId: run, botId: first },
  ...{ at: ago(1), ...more },
});

const mainOf = (
  kind: "implementer" | "reviewer" | "chief" | "assistant",
  found: Partial<Results>,
  costs = costsOf([first, 1, 12]),
) =>
  numbersOf({ id: first, kind }, project, { results: of(found), costs }, now);

const merged = (number: number, days = 1) => ({
  ...{ number, url: "", state: "merged" as const, failures: 0 },
  mergedAt: ago(days),
});

test("Without a code service, a bot counts the times that it worked", () => {
  const found = { repository: folderRepository("/work/notes") };
  const once = { count: 1, each: { amount: 12 } };
  for (const kind of ["implementer", "reviewer"] as const)
    assert.deepEqual(mainOf(kind, found)?.main, { kind: "other", ...once });
  // A final check stays one.
  assert.equal(mainOf("chief", found)?.main.kind, "check");
});

test("The result of a writer is its merged pull requests, with all that each one cost", () => {
  const wrote = (pull: number, more = {}) =>
    review(first, pull, { use: "auto", findings: undefined, ...more });
  const found = {
    steps: [
      wrote(1, paid(4)),
      wrote(2, paid(1)),
      // Work of before these days, for a pull request that was merged in them.
      wrote(2, { ...paid(3), id: "old", startedAt: ago(40) }),
      // It only checked this one.
      wrote(6, { ...paid(80), use: "final-checker" }),
      // Neither of these was merged in these days.
      wrote(3, paid(50)),
      wrote(4, paid(60)),
      // The same checkout can be in another project.
      wrote(5, { ...paid(70), projectId: uuid(8) }),
    ],
    pulls: [
      ...[merged(1), merged(2), merged(5), merged(6)],
      { ...merged(3), state: "closed" as const, mergedAt: undefined },
      merged(4, 45),
    ],
  };
  const own = mainOf("implementer", found)!;
  assert.deepEqual(own.main, { kind: "code", count: 2, each: { amount: 4 } });
  // The whole cost is the one of the costs.
  assert.equal(own.cost?.amount, 12);
  assert.equal(own.before.main?.kind, "code");
  // Some of the work on one of them is from before the first record.
  const [one, ...rest] = found.pulls;
  const older = {
    ...found,
    pulls: [{ ...one, older: true as const }, ...rest],
  };
  assert.deepEqual(mainOf("implementer", older)!.main.each, {
    ...{ amount: 4, partial: true },
  });
  // The older work on a pull request that it did not write says nothing about it.
  const others = [...found.pulls, { ...merged(7), older: true as const }];
  const apart = mainOf("implementer", { ...found, pulls: others })!.main;
  assert.deepEqual(apart.each, { amount: 4 });
});

test("The result of a reviewer is its real bugs, and without one there is no cost for a bug", () => {
  const steps = [review(first, 1, paid(4)), review(first, 2, paid(2))];
  const [bug, test, better] = (["bug", "test", "improvement"] as const).map(
    (importance, i) => finding(String(i), steps[0], { importance }),
  );
  const again = finding("9", steps[1], { importance: "bug", problem: "0" });
  const same = { ...bug, problem: "0" };
  assert.deepEqual(
    mainOf("reviewer", { steps, findings: [same, again, test] })!.main,
    {
      ...{ kind: "review", count: 2, bugs: 1, unjudged: 0 },
      ...{ improvements: 0, tests: 1, each: { amount: 6 } },
    },
  );
  assert.deepEqual(
    mainOf("reviewer", {
      steps,
      findings: [test, better, finding("5", steps[1])],
    })!.main,
    {
      ...{ kind: "review", count: 2, bugs: 0, unjudged: 1 },
      ...{ improvements: 1, tests: 1, each: undefined },
    },
  );
});

test("The result of a Chief of Staff counts each final check, and not its agents", () => {
  // One agent did both of the first ones.
  const steps = [1, 2].map((n) =>
    review(first, n, { ...paid(n), id: "check " + n, use: "final-checker" }),
  );
  const checks = [
    checked(1, { answer: "merge", alone: true }),
    checked(2, { answer: "ask" }),
    // From before Ducky recorded its cost, and one that nobody answered.
    checked(3, { answer: "back", alone: true }),
    checked(4),
    checked(5, { at: ago(31), answer: "merge", alone: true }),
    checked(6, { projectId: uuid(8), answer: "merge", alone: true }),
    checked(7, { botId: second, answer: "merge", alone: true }),
  ];
  assert.deepEqual(mainOf("chief", { steps, checks })!.main, {
    ...{ kind: "check", count: 4, alone: 2, each: { amount: 1.5 } },
  });
});

test("A Chief of Staff whose costs nobody has still did its final checks", () => {
  const checks = [checked(1, { answer: "merge", alone: true })];
  const own = mainOf("chief", { checks }, costsOf())!;
  assert.equal(own.cost, undefined);
  assert.deepEqual(own.main, {
    ...{ kind: "check", count: 1, alone: 1, each: undefined },
  });
});

test("The part that waited is unknown without a pull request, and never more than all", () => {
  const shareOf = (you: number) => {
    const work = {
      ...{ id: run, projectId: project, pull: 1, startedAt: ago(3) },
      ...{ sentBack: 0, conflicts: 0, questions: 0, changes: 0, asked: 0 },
      waited: { ...none, you },
    };
    const found = of({ pulls: [merged(1)], works: you ? [work] : [] });
    return projectResults(found, project, 7, now).now.share;
  };
  assert.equal(shareOf(0), undefined);
  assert.equal(shareOf(day / 2), 0.25);
  // Ducky looks once a minute, so a wait can end after the merge.
  assert.equal(shareOf(2.1 * day), 1);
});

test("A reviewer of a checkout has only its work of the project that asks", () => {
  const steps = [review(first, 1), review(first, 2, { projectId: uuid(8) })];
  const pulls = (projectId?: string) =>
    resultsOf(of({ steps }), first, { now, projectId }).pulls;
  assert.deepEqual([pulls(project), pulls()], [[1], [1, 2]]);
  // One that only wrote code here is no reviewer of this project.
  const found = of({
    steps: [
      review(first, 1, { projectId: uuid(8) }),
      review(first, 2, { use: "auto", findings: undefined }),
    ],
  });
  assert.deepEqual(reviewersIn(found, project), []);
  assert.deepEqual(reviewersIn(found, uuid(8)), [first]);
  assert.deepEqual(broughtIn(found, { now, projectId: project }).reviewers, []);
});

test("Another bot counts how many times it worked", () => {
  const costs = costsOf([first, 1, 3], [first, 2, 5], [first, 40, 9]);
  const own = mainOf("assistant", {}, costs)!;
  assert.deepEqual(own.main, { kind: "other", count: 2, each: { amount: 4 } });
  assert.equal(own.before.cost?.amount, 9);
});

test("A bot that did not work in these days has no number, not even 0", () => {
  assert.equal(mainOf("implementer", {}, costsOf([second, 1, 3])), undefined);
  assert.equal(mainOf("implementer", {}, costsOf([first, 31, 3])), undefined);
  // It started, and nobody could read its cost.
  const started = { steps: [review(first, 1, { cost: {} })] };
  const own = mainOf("reviewer", started, costsOf())!;
  assert.equal(own.cost, undefined);
});

test("A price that nobody knows makes a cost unknown, or the least that it can be", () => {
  const unpriced = costsOf([first, 1, undefined]);
  const bug = finding("1", { botId: first, pull: 1 }, { importance: "bug" });
  const eachOf = (steps: ResultStep[]) =>
    mainOf("reviewer", { steps, findings: [bug] }, unpriced)!.main.each;
  assert.deepEqual(eachOf([review(first, 1, { cost: {} })]), {
    ...{ amount: undefined, partial: true },
  });
  assert.deepEqual(
    eachOf([review(first, 1, paid(4)), review(first, 2, { cost: {} })]),
    { amount: 4, partial: true },
  );
  const { cost, main } = mainOf("assistant", {}, unpriced)!;
  assert.deepEqual([cost?.amount, cost?.partial], [undefined, true]);
  assert.deepEqual(main.each, { amount: undefined, partial: true });
});

test("Ducky does not compare with days that it did not record", () => {
  const since = (days: number) =>
    mainOf("reviewer", { steps: [review(first, 1)], since: ago(days) })!;
  assert.equal(since(59).before.main, undefined);
  assert.ok(since(61).before.main);
  const last = (days: number) => coversLast(of({ since: ago(days) }), 7, now);
  assert.deepEqual([last(6), last(8)], [false, true]);
});

test("A deleted bot keeps its cost, which is the same everywhere", () => {
  const costs = costsOf([second, 1, 3], [first, 1, 7]);
  assert.equal(costOfBot(costs, second, 30)?.amount, 3);
  assert.equal(costOfBot(costs, uuid(7), 30), undefined);
  const { reviewers } = broughtIn(of({ steps: [review(second, 1)] }), { now });
  assert.deepEqual(
    reviewers.map((r) => r.botId),
    [second],
  );
});

test("The final checks of a project say how each one ended, and what the owner still did", () => {
  const checks = [
    checked(1, { answer: "merge", alone: true, merged: "ducky" }),
    // A second one of the same task.
    checked(2, { answer: "merge", alone: true, merged: "ducky" }),
    checked(3, { answer: "back", alone: true, sent: true }),
    checked(4, { answer: "ask", merged: "you" }),
    checked(5, { answer: "ask", merged: "you", sent: true }),
    checked(6, { answer: "ask" }),
    checked(7, { answer: "merge", merged: "you", runId: uuid(51) }),
    checked(8),
    checked(9, { at: ago(8), answer: "back", alone: true }),
    checked(10, { answer: "review", alone: true, sent: true }),
  ];
  const found = of({ checks });
  assert.deepEqual(decisionsIn(found, project, 7, now), {
    ...{ checks: 9, merge: 3, back: 1, ask: 3, review: 1, unanswered: 1 },
    ...{ answered: 8, alone: 4, merged: 1, agreed: 1 },
  });
  assert.equal(decisionsIn(found, project, 30, now).checks, 10);
  assert.equal(decisionsIn(found, uuid(8), 30, now).checks, 0);
});

test("A final check without an answer was not decided alone", () => {
  const check = { requestId: uuid(1), at: ago(1), events: [] } as object;
  const of = (more: object) => toResultCheck({ ...check, ...more } as Check);
  const asked = { kind: "asked", at: ago(1), reason: "No answer" };
  const answered = { answer: { kind: "merge" } };
  assert.equal(of({}).alone, undefined);
  assert.equal(of({ events: [asked] }).alone, undefined);
  assert.equal(of(answered).alone, true);
  assert.equal(of({ ...answered, events: [asked] }).alone, undefined);
  assert.equal(of({ answer: { kind: "ask" } }).alone, undefined);
});

test("The workflow says how each step went, and which work came back", () => {
  const part = (id: string, step: ResultStep["step"], more = {}) =>
    review(first, 1, { id, step, runId: run, use: "auto", ...more });
  const hour = day / 24;
  const steps = [
    part("a", "code", {
      ...{ startedAt: ago(3), endedAt: ago(2), ...paid(2) },
      waited: { place: hour, ci: 0, you: hour },
    }),
    part("b", "review", { ...paid(1), use: "reviewer", end: "failed" }),
    part("c", "review", {
      ...{ use: "reviewer", cost: {}, startedAt: ago(1.6) },
    }),
    part("d", "fix", { startedAt: ago(1), end: "failed" }),
    // It never started, so it did not run.
    part("e", "review", { startedAt: undefined, end: "skipped" }),
    part("f", undefined, { startedAt: ago(1.7) }),
    part("g", "code", { startedAt: ago(8) }),
    // Its tool refused this one, and the workflow ended before the other one.
    part("i", "conflicts", {
      ...{ startedAt: undefined, end: "unstarted", readyAt: ago(1) },
      reason: "Its tool did not start it.",
    }),
    part("j", "final", {
      ...{ startedAt: undefined, end: "unstarted", readyAt: ago(1) },
      reason: noTurn,
    }),
    part("h", "code", { projectId: uuid(8) }),
  ];
  const checks = [
    checked(1, { at: ago(1.5), answer: "back", sent: true }),
    // Its answer sent nothing back.
    checked(2, { at: ago(0.5), answer: "merge" }),
  ];
  const [code, reviews, fix, conflicts, ...rest] = workflowIn(
    of({ steps, checks }),
    project,
    7,
    now,
  );
  assert.deepEqual(rest, []);
  assert.deepEqual(
    [code.step, code.ran, code.worked, code.waited, code.cost.amount],
    ["code", 1, day, 2 * hour, 2],
  );
  assert.deepEqual([code.failed, code.returned], [0, 1]);
  assert.deepEqual(
    [reviews.step, reviews.ran, reviews.failed],
    ["review", 2, 1],
  );
  assert.deepEqual([reviews.cost.amount, reviews.cost.partial], [1, true]);
  assert.equal(reviews.returned, undefined);
  assert.deepEqual([fix.step, fix.failed, fix.returned], ["fix", 1, 0]);
  assert.deepEqual(
    [conflicts.step, conflicts.ran, conflicts.failed],
    ["conflicts", 0, 1],
  );
});
