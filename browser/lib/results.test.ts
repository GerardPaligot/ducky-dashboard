import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { noCost } from "../../shared/costs.ts";
import { resultsOf } from "../../shared/results.ts";
import {
  type ResultFinding,
  type Results,
  type ResultStep,
} from "../../shared/schema/results.ts";
import {
  amountText,
  causeOf,
  fixText,
  perBugText,
  problemsIn,
  reasonsOf,
  timeText,
} from "./results.ts";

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
  ...{ steps: [], findings: [], pulls: [], works: [], causes: [] },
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
  assert.deepEqual(reasonsOf(results, botId, { days: 30 }), [
    { end: "skipped", reason: "It is small.", count: 2 },
    { end: "skipped", reason: "It is text.", count: 1 },
    { end: "unstarted", reason: "No reason is known", count: 1 },
  ]);
  const { ends } = resultsOf(results, botId, { days: 30 });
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
