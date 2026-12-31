import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { type ProjectCosts } from "../../shared/schema/costs.ts";
import { noCost } from "../../shared/costs.ts";
import { type MainResult, resultsOf } from "../../shared/results.ts";
import {
  type ResultFinding,
  type Results,
  type ResultStep,
} from "../../shared/schema/results.ts";
import {
  amountText,
  botCostText,
  causeOf,
  changeText,
  costChange,
  eachChange,
  eachText,
  fixText,
  mainText,
  moneyChange,
  perBugText,
  problemsIn,
  reasonsOf,
  withVerdict,
} from "./results.ts";
import { timeText } from "../../shared/state/times.ts";

const minute = 60_000;
const day = 1440 * minute;
const projectId = "00000000-0000-4000-8000-000000000001";
const botId = "00000000-0000-4000-8000-000000000002";
const at = (days: number) => new Date(Date.now() - days * day).toISOString();

const step = (id: string, more?: Partial<ResultStep>): ResultStep => ({
  ...{ id, projectId, botId, use: "reviewer", pull: 1, asked: 0 },
  waited: { place: 0, ci: 0, you: 0 },
  readyAt: at(1),
  ...more,
});

const finding = (id: string, more?: Partial<ResultFinding>): ResultFinding => ({
  ...{ id, pull: 1, url: "https://example.com", at: at(1), fate: "fixed" },
  ...more,
});

const of = (more: Partial<Results>): Results => ({
  ...{ since: at(100), repository: "example/plants" },
  ...{ steps: [], findings: [], pulls: [], works: [], checks: [], causes: [] },
  workCauses: [],
  ...more,
});

test("a time has two units, and one that nobody measured is unknown", () => {
  assert.equal(timeText(undefined), "Unknown");
  assert.equal(timeText(0), "0 min");
  assert.equal(timeText(20_000), "Under 1 min");
  assert.equal(timeText(45 * minute), "45 min");
  assert.equal(timeText(200 * minute), "3 h 20 min");
  assert.equal(timeText(120 * minute), "2 h");
  assert.equal(timeText(day + 61 * minute), "1 day 1 h");
});

test("a cost that lacks a part is only the least, and an unknown one is never 0", () => {
  const known = { tokens: { ...noCost.tokens, output: 1000 }, amount: 3 };
  assert.equal(amountText(known), "$3.00");
  assert.equal(amountText({ ...known, partial: true }), "At least $3.00");
  assert.equal(amountText({ ...noCost, amount: undefined }), "Unknown");
  const bug = finding("1", { stepId: "a", importance: "bug" });
  const perBug = (cost: ResultStep["cost"], findings = [bug]) => {
    const done = step("a", { startedAt: at(1), end: "finished", cost });
    const other = step("b", { startedAt: at(1), end: "finished", cost: {} });
    const steps = [done, other];
    return perBugText(resultsOf(of({ steps, findings }), botId));
  };
  assert.equal(perBug({ known }), "At least $3.00");
  assert.equal(perBug({}), "Unknown");
  assert.equal(perBug({ known }, []), "No real bug");
});

test("the reasons of the steps that did not start count the same steps as the total", () => {
  const skipped = { end: "skipped", reason: "It is small." } as const;
  const results = of({
    steps: [
      step("a", { startedAt: at(1), end: "finished" }),
      step("b", skipped),
      step("c", skipped),
      step("d", { end: "skipped", reason: "It is text." }),
      step("e", { end: "unstarted" }),
      // Outside the period, and of another bot.
      step("f", { ...skipped, readyAt: at(40) }),
      step("g", { ...skipped, botId: projectId }),
      // Not a review, so it does not count for a bot that reviews.
      step("h", { ...skipped, use: "auto" }),
    ],
  });
  const { ends, left } = resultsOf(results, botId, { days: 30 });
  assert.deepEqual(reasonsOf(left), [
    { end: "skipped", reason: "It is small.", count: 2 },
    { end: "skipped", reason: "It is text.", count: 1 },
    { end: "unstarted", reason: "No reason is known", count: 1 },
  ]);
  assert.equal(ends.skipped, 3);
  assert.equal(ends.unstarted, 1);
});

test("findings of one problem are together, and one that nobody compared is alone", () => {
  const problems = problemsIn([
    finding("3", { at: at(1) }),
    finding("2", { at: at(2), problem: "x" }),
    finding("1", { at: at(3), problem: "x" }),
    // The same name in another pull request.
    finding("4", { at: at(0), problem: "x", pull: 2 }),
  ]);
  assert.deepEqual(
    problems.map((p) => p.map((f) => f.id)),
    [["1", "2"], ["3"], ["4"]],
  );
});

test("a fix says its size and what else it fixes", () => {
  const one = finding("1", { commit: "abc", lines: 1 });
  assert.equal(fixText(one, [one]), "1 line changed");
  assert.equal(
    fixText(one, [one, finding("2", { commit: "abc" })]),
    "1 line changed · The same commit fixes 1 other finding",
  );
  assert.equal(fixText(finding("3"), [one]), undefined);
});

test("a cause is found from the task and from its pull request", () => {
  const taskId = "example/plants#7";
  const cause = { projectId: "p", item: { taskId }, cause: 3, at: at(1) };
  const results = of({ causes: [cause] });
  assert.equal(causeOf(results, [{ pull: 9 }, { taskId }]), cause);
  assert.equal(causeOf(results, [{ pull: 9 }]), undefined);
});

test("a bot says its main result, and never a real bug that it did not find", () => {
  const review = (more: object) =>
    mainText({
      ...{ kind: "review", count: 25, bugs: 0, improvements: 0, tests: 0 },
      ...{ unjudged: 0, ...more },
    } as MainResult);
  assert.equal(mainText({ kind: "code", count: 1 }), "1 merged pull request");
  assert.equal(mainText({ kind: "code", count: 0 }), "No merged pull request");
  assert.equal(
    review({ bugs: 4, tests: 2 }),
    "4 real bugs in 25 reviewed pull requests",
  );
  assert.equal(
    review({ improvements: 3, tests: 1, unjudged: 2 }),
    "No real bug in 25 reviewed pull requests · 3 small improvements · 1 missing test · 2 not judged",
  );
  assert.equal(review({ count: 0 }), "No finished review");
  assert.equal(
    mainText({ kind: "check", count: 38, alone: 30 }),
    "38 final checks, 30 decided alone",
  );
  assert.equal(mainText({ kind: "other", count: 1 }), "Worked 1 time");
});

test("a change says how much, and two numbers that look the same are the same", () => {
  assert.equal(changeText(5, 3, String), "2 more than before");
  assert.equal(changeText(3, 5, String), "2 less than before");
  assert.equal(
    changeText(90 * minute, 30 * minute, timeText, minute),
    "1 h more than before",
  );
  assert.equal(
    moneyChange({ amount: 1.001 }, { amount: 1 }),
    "The same as before",
  );
  assert.equal(
    moneyChange({ amount: 1 }, { amount: 3 }),
    "$2.00 less than before",
  );
  const least = { amount: 3, partial: true } as const;
  assert.equal(moneyChange({ amount: 1 }, least), undefined);
  assert.equal(moneyChange(least, { amount: 1 }), undefined);
  assert.equal(moneyChange({ amount: undefined }, { amount: 1 }), undefined);
  assert.equal(eachText(least), "At least $3.00");
  assert.equal(eachText({ amount: undefined }), "Unknown");
});

test("a cost for each result is compared only with enough of them, and says why not", () => {
  const cost = { ...noCost, amount: 9 };
  const code = (count: number, amount: number): MainResult => ({
    ...{ kind: "code", count, each: { amount } },
  });
  const review = (count: number): MainResult => ({
    ...{ kind: "review", count, bugs: 1, improvements: 0, tests: 0 },
    ...{ unjudged: 0, each: { amount: 1 } },
  });
  const change = (now: number, before?: MainResult) =>
    eachChange(
      { cost, main: code(now, 2), before: { cost, main: before } },
      at(9),
    );
  assert.equal(change(20, code(20, 3)), "$1.00 less than before");
  assert.match(
    change(19, code(20, 3)),
    /^Not enough data\. A comparison needs 20 merged pull requests in/,
  );
  assert.match(change(20, code(19, 3)), /^Not enough data/);
  assert.match(change(20), /because Ducky counts since/);
  const nothing = { ...review(20), each: undefined };
  assert.equal(
    eachChange(
      { cost, main: review(20), before: { cost, main: nothing } },
      at(9),
    ),
    "None in the 30 days before.",
  );
  const main = code(20, 2);
  assert.match(
    costChange({ cost, main, before: {} as never }),
    /knows no work/,
  );
  assert.match(
    costChange({
      ...{ cost: { ...cost, partial: true }, main },
      before: { cost, main },
    }),
    /not complete/,
  );
});

test("the cost of a bot is unknown only when nobody could read it", () => {
  const cost = { ...noCost, amount: 3 };
  const other = "00000000-0000-4000-8000-000000000003";
  const data: ProjectCosts = {
    merged: [],
    periods: [
      {
        ...{ days: 30, total: cost, tasks: [], merged: { count: 0 } },
        designs: { with: { count: 0 }, without: { count: 0 } },
        bots: [{ botId, cost, times: 1 }],
      },
    ],
  };
  const text = (id: string, isUsed: boolean, more = {}) =>
    botCostText(
      { data, error: null, ...more },
      { botId: id, days: 30, isUsed },
    );
  assert.equal(text(botId, true), "$3.00");
  // It worked, and has no cost.
  assert.equal(text(other, true), "Unknown");
  assert.equal(text(other, false), "Not used");
  const none = { data: undefined };
  assert.equal(text(botId, true, none), "Reading…");
  assert.equal(text(botId, true, { ...none, error: new Error() }), "Unknown");
});

test("the choice of the owner shows before Ducky has it", () => {
  const old = of({
    findings: [
      finding("one", { problem: "p", importance: "test" }),
      finding("two", { problem: "p", importance: "test" }),
      finding("three", { problem: "q" }),
    ],
  });
  const judged = withVerdict(old, {
    ...{ type: "judge", projectId, pull: 1, id: "one", importance: "bug" },
  });
  // Both are about the same problem.
  assert.deepEqual(
    judged.findings.map((f) => [f.importance, f.byYou]),
    [
      ["bug", true],
      ["bug", true],
      [undefined, undefined],
    ],
  );
  const apart = withVerdict(old, {
    ...{ type: "group", projectId, pull: 1, id: "two" },
  });
  assert.equal(problemsIn(apart.findings).length, 3);
  const together = withVerdict(old, {
    ...{ type: "group", projectId, pull: 1, id: "three", with: "one" },
  });
  assert.equal(problemsIn(together.findings).length, 1);
  const item = { pull: 1 };
  const cause = { type: "cause", projectId, item } as const;
  const caused = withVerdict(old, { ...cause, cause: 8 });
  assert.equal(causeOf(caused, [item])?.cause, 8);
  assert.equal(causeOf(withVerdict(caused, cause), [item]), undefined);
  const own = { taskId: "third" };
  const work = { type: "cause-work", projectId, item: own } as const;
  const causes = (now: Results) => now.workCauses.map((c) => c.cause);
  const first = withVerdict(old, { ...work, cause: "first" });
  const second = withVerdict(first, { ...work, cause: "second" });
  assert.deepEqual([causes(first), causes(second)], [["first"], ["second"]]);
  assert.deepEqual(causes(withVerdict(second, work)), []);
});

test("a choice about a finding that is not there changes nothing", () => {
  const old = of({ findings: [finding("one")] });
  assert.equal(
    withVerdict(old, {
      ...{ type: "judge", projectId, pull: 2, id: "one", importance: "bug" },
    }),
    old,
  );
});
