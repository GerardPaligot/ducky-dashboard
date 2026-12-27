import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { addCosts, costOf, noCost } from "./costs.ts";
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
