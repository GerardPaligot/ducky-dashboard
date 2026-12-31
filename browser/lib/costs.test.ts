import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { addCosts, noCost } from "../../shared/costs.ts";
import {
  compactionCount,
  contextText,
  costText,
  unpricedText,
} from "./costs.ts";

const tokens = {
  input: 200_000,
  output: 300_000,
  cacheRead: 11_000_000,
  cacheWrite: 700_000,
};

test("a cost has its amount and all its tokens", () => {
  assert.deepEqual(costText({ tokens, amount: 12.345 }), {
    main: "$12.35",
    more: "12.2M tokens",
  });
  assert.equal(costText({ tokens, amount: 0.004 }).main, "Under $0.01");
});

test("a cost without a known price shows its tokens and no amount", () => {
  assert.deepEqual(costText({ tokens, partial: true }), {
    main: "12.2M tokens",
    more: "No known price",
  });
});

test("a cost that lacks a part says so", () => {
  assert.match(
    costText({ tokens, amount: 3, partial: true }).more!,
    /Not complete/,
  );
});

test("each model without a price has a line with its tokens", () => {
  assert.deepEqual(
    unpricedText({
      ...{ tokens, partial: true },
      unpriced: [
        { model: "sample-1", tokens: 120_000 },
        { model: "sample-2", tokens: 1_000, speed: true },
        { model: "unknown", tokens: 50 },
      ],
    }),
    [
      "No price for sample-1: 120,000 tokens",
      "No price for sample-2 at its speed: 1,000 tokens",
      "No price for a model without a name: 50 tokens",
    ],
  );
  assert.deepEqual(unpricedText({ tokens, amount: 1 }), []);
});

test("what nobody could read is unknown, and never 0", () => {
  assert.deepEqual(costText(), { main: "Unknown" });
  assert.deepEqual(costText(addCosts([undefined, undefined])), {
    main: "Unknown",
  });
  // An agent that did nothing yet is known.
  assert.equal(costText(noCost).main, "$0.00");
});

test("the context of an agent says how often it was compacted", () => {
  const largest = 231_400;
  assert.deepEqual(
    [0, 1, 2].map((compactions) => contextText({ largest, compactions })),
    [
      "Largest context 231.4K · Never compacted",
      "Largest context 231.4K · Compacted once",
      "Largest context 231.4K · Compacted 2 times",
    ],
  );
});

test("a context that nobody knows is unknown, and never 0", () => {
  assert.equal(
    contextText({}),
    "Largest context: Unknown · Compactions: Unknown",
  );
  assert.equal(
    contextText({ largest: 140_000 }),
    "Largest context 140K · Compactions: Unknown",
  );
});

test("an average of few compactions does not read as none", () => {
  assert.deepEqual(
    [undefined, 0, 0.01, 0.04, 0.06, 0.5, 2].map(compactionCount),
    ["Unknown", "0.0", "<0.1", "<0.1", "0.1", "0.5", "2.0"],
  );
});
