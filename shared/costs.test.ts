import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addCosts,
  contextOf,
  costOf,
  designNote,
  noCost,
  periodOf,
  type Spent,
} from "./costs.ts";
import { type Cost } from "./schema/costs.ts";

const tokens = { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 };
const twice = { input: 2, output: 4, cacheRead: 6, cacheWrite: 8 };

test("A total adds each kind of token and the amounts", () => {
  const cost: Cost = { tokens, amount: 1.5 };
  assert.deepEqual(addCosts([cost, cost]), { tokens: twice, amount: 3 });
  assert.deepEqual(addCosts([]), noCost);
});

test("A total with an unknown part says that it is not complete", () => {
  const cost: Cost = { tokens, amount: 1.5 };
  assert.deepEqual(addCosts([cost, undefined]), { ...cost, partial: true });
  assert.deepEqual(addCosts([cost, { tokens, partial: true }]), {
    ...{ tokens: twice, amount: 1.5, partial: true },
  });
});

test("A total of unknown parts has no amount, not 0", () => {
  assert.equal(addCosts([undefined]).amount, undefined);
  const unpriced = addCosts([{ tokens, partial: true }, noCost]);
  assert.equal(unpriced.amount, undefined);
  assert.deepEqual(unpriced.tokens, tokens);
});

test("The two kinds of writes to the cache are one number of tokens", () => {
  const cost = costOf({
    ...{ model: "claude-haiku-4-5", at: "2026-12-27T10:00:00.000Z" },
    ...{ input: 0, output: 0, cacheRead: 0 },
    ...{ cacheWrite: 1_000_000, cacheWriteLong: 1_000_000 },
  });
  assert.equal(cost.tokens.cacheWrite, 2_000_000);
  assert.equal(cost.amount, 1.25 + 2);
  assert.equal(cost.partial, undefined);
});

test("A model without a price has its tokens and no amount", () => {
  const cost = costOf({
    ...{ model: "sample-1", at: "2026-12-27T10:00:00.000Z" },
    ...{ input: 5, output: 0, cacheRead: 0, cacheWrite: 0, cacheWriteLong: 0 },
  });
  assert.equal(cost.tokens.input, 5);
  assert.deepEqual([cost.amount, cost.partial], [undefined, true]);
});

const spending = (model: string, input: number, fast?: true) =>
  costOf({
    ...{ model, at: "2026-12-27T10:00:00.000Z", input, output: 1, fast },
    ...{ cacheRead: 0, cacheWrite: 0, cacheWriteLong: 0 },
  });

test("A total names each model without a price, with its tokens", () => {
  const total = addCosts([
    addCosts([spending("sample-1", 1), spending("claude-haiku-4-5", 9)]),
    ...[spending("sample-2", 99), spending("sample-1", 3), undefined],
  ]);
  assert.deepEqual(total.unpriced, [
    { model: "sample-2", tokens: 100 },
    { model: "sample-1", tokens: 6 },
  ]);
  assert.equal(total.partial, true);
  // One with a price, and one that used nothing, have no such list.
  for (const cost of [
    addCosts([spending("claude-haiku-4-5", 1)]),
    addCosts([undefined]),
    costOf({
      ...{ model: "sample-1", at: "2026-12-27T10:00:00.000Z", input: 0 },
      ...{ output: 0, cacheRead: 0, cacheWrite: 0, cacheWriteLong: 0 },
    }),
  ])
    assert.equal("unpriced" in cost, false);
});

test("A model that has no price only at its speed says so", () => {
  const { unpriced } = addCosts([
    ...[spending("gpt-6.2-sol", 1, true), spending("sample-1", 4, true)],
    spending("gpt-6.2-sol", 1, true),
  ]);
  assert.deepEqual(unpriced, [
    { model: "sample-1", tokens: 5 },
    { model: "gpt-6.2-sol", tokens: 4, speed: true },
  ]);
});

test("A model that has no price only for its writes does not blame its speed", () => {
  const { unpriced } = costOf({
    ...{ model: "gpt-5.5", at: "2026-12-27T10:00:00.000Z", input: 1 },
    ...{ output: 0, cacheRead: 0, cacheWrite: 1, cacheWriteLong: 0 },
  });
  assert.deepEqual(unpriced, [{ model: "gpt-5.5", tokens: 2 }]);
});

test("A bot that nobody could read stays in its period, and works once for each launch", () => {
  const spent = (
    botId: string | undefined,
    launch: string,
    days: number,
    cost?: Cost,
  ): Spent => ({
    ...{ at: new Date(Date.now() - days * 86_400_000).toISOString(), cost },
    turn: { launch, botId, step: "auto" },
  });
  const one: Cost = { tokens, amount: 1 };
  const period = periodOf(
    7,
    [
      ...[spent("a", "1", 1, one), spent("a", "1", 2, one)],
      ...[spent("a", "2", 3, one), spent("b", "3", 1)],
      // It used nothing.
      ...[spent("c", "4", 1, noCost), spent("a", "5", 10, one)],
      spent("a", "6", 20, one),
    ],
    [],
  );
  const shown = (bots = period.bots) =>
    bots.map((b) => [b.botId, b.cost.amount, b.times]);
  assert.deepEqual(shown(), [
    ["a", 3, 2],
    ["b", undefined, 1],
  ]);
  assert.deepEqual(shown(period.before!.bots), [["a", 1, 1]]);
  assert.equal(period.total.partial, true);
  assert.equal(periodOf(undefined, [], []).before, undefined);
});

test("The tasks with a design are compared with the others once there are five of each", () => {
  const now = new Date().toISOString();
  const tasks = (count: number, designed: boolean, amount: number) =>
    Array.from({ length: count }, () => ({
      ...{ at: now, designed, cost: { tokens, amount } },
    }));
  const note = (designed: number, others: number) =>
    designNote(
      periodOf(
        30,
        [],
        [...tasks(designed, true, 2), ...tasks(others, false, 4)],
      ),
    );
  const both = [...tasks(5, true, 2), ...tasks(6, false, 4)];
  const { designs } = periodOf(30, [], both);
  assert.deepEqual(designs, {
    with: { count: 5, average: 2 },
    without: { count: 6, average: 4 },
  });
  assert.equal(note(0, 9), undefined);
  for (const [designed, others] of [
    [4, 9],
    [9, 4],
  ])
    assert.match(note(designed, others)!, /too early to compare/);
  assert.doesNotMatch(note(5, 5)!, /too early/);
  // The two groups are never the same.
  for (const text of [note(1, 1), note(5, 5)])
    assert.match(text!, /Small tasks often have no design/);
});

const sized = (
  agentId: string,
  largest?: number,
  compactions?: number,
  botId = "a",
): Spent => ({
  ...{ at: new Date().toISOString(), cost: { tokens, amount: 1 } },
  ...(largest !== undefined && { largest }),
  ...(compactions !== undefined && { compactions }),
  turn: { agentId, botId, step: "auto" },
});

test("The context of an agent leaves out its helper agents", () => {
  const helper = { ...sized("1", 900, 5), by: "agent-x" };
  assert.deepEqual(
    contextOf([sized("1", 100, 0), sized("1", 300, 0), helper]),
    { largest: 300, compactions: 0 },
  );
  assert.deepEqual(contextOf([helper]), {});
  // A compaction has no message of its own.
  const twice = [sized("1", undefined, 1), sized("1", undefined, 1)];
  assert.deepEqual(contextOf([sized("1", 100, 0), ...twice]), {
    largest: 100,
    compactions: 2,
  });
});

test("What nobody knows of a context is absent, and never 0", () => {
  assert.deepEqual(contextOf([]), {});
  assert.deepEqual(contextOf([sized("1"), sized("1")]), {});
  assert.deepEqual(contextOf([sized("1", 100, 0), sized("1", 200)]), {
    largest: 200,
  });
});

test("A bot has the median context and the average of the compactions of its agents", () => {
  const usual = (...spent: Spent[]) =>
    periodOf(7, spent, []).bots.map((b) => [b.botId, b.largest, b.compactions]);
  const three = [sized("1", 900, 3), sized("2", 100, 0), sized("3", 301, 1)];
  // The second launch of an agent is not another agent.
  assert.deepEqual(usual(...three, sized("1", 500, 0)), [["a", 301, 4 / 3]]);
  // The middle of two, rounded.
  assert.deepEqual(usual(...three, sized("4", 400, 0)), [["a", 351, 1]]);
  // One without an answer is left out.
  assert.deepEqual(usual(...three, sized("5"), sized("6", 301)), [
    ["a", 301, 4 / 3],
  ]);
  assert.deepEqual(usual(sized("7")), [["a", undefined, undefined]]);
});
