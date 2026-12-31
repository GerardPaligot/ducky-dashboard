import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { amountOf, type Usage } from "./prices.ts";

const million = 1_000_000;

const usage = (more: Partial<Usage> = {}): Usage => ({
  ...{ model: "sample-1", at: "2026-06-15T12:00:00.000Z" },
  ...{ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWriteLong: 0 },
  ...more,
});

const rates = {
  ...{ input: 2, output: 10, cacheRead: 0.5, cacheWrite: 3, cacheWriteLong: 4 },
};

const near = (found: number | undefined, wanted: number) =>
  assert.ok(
    found !== undefined && Math.abs(found - wanted) < 1e-9,
    `${found} is not ${wanted}`,
  );

test("Each kind of token has its own price", () => {
  const known = { "sample-1": [{ from: "2026-01-01", ...rates }] };
  for (const [kind, price] of Object.entries(rates))
    near(amountOf(usage({ [kind]: million }), known), price);
  near(
    amountOf(
      usage({ input: million, output: 200_000, cacheRead: 4 * million }),
      known,
    ),
    2 + 2 + 2,
  );
});

test("A message keeps the price of its day after a change", () => {
  const known = {
    "sample-1": [
      { from: "2026-01-01", ...rates },
      { from: "2026-07-01", ...rates, input: 1 },
    ],
  };
  const on = (at: string) => amountOf(usage({ at, input: million }), known);
  near(on("2026-06-30T23:59:59.999Z"), 2);
  near(on("2026-07-01T00:00:00.000Z"), 1);
  // Before the first known price.
  near(on("2025-12-01T00:00:00.000Z"), 2);
});

test("A larger prompt has the other price for all its tokens", () => {
  const known = {
    "sample-1": [
      {
        ...{ from: "2026-01-01", ...rates },
        above: { tokens: 100, ...rates, input: 4, output: 20 },
      },
    ],
  };
  const of = (more: Partial<Usage>) =>
    amountOf(usage({ output: million, ...more }), known);
  near(of({ input: 40, cacheRead: 30, cacheWrite: 30 }), 10 + 0.000185);
  near(
    of({ input: 40, cacheRead: 30, cacheWrite: 30, cacheWriteLong: 1 }),
    20 + 0.000269,
  );
});

test("Without a price, there is no amount", () => {
  const known = {
    "sample-1": [{ from: "2026-01-01", input: 2, output: 10, cacheRead: 0.5 }],
  };
  assert.equal(
    amountOf(usage({ model: "sample-2", input: 1 }), known),
    undefined,
  );
  assert.equal(amountOf(usage({ cacheWrite: 1 }), known), undefined);
  assert.equal(amountOf(usage({ input: 1, fast: true }), known), undefined);
  assert.equal(amountOf(usage({ model: "constructor", input: 1 })), undefined);
});

test("A name with a day or a size of the context is the same model", () => {
  const price = amountOf(usage({ model: "claude-haiku-4-5", input: million }));
  near(price, 1);
  for (const model of ["claude-haiku-4-5-20251001", "claude-haiku-4-5[1m]"])
    assert.equal(amountOf(usage({ model, input: million })), price);
});

test("Fast mode has a higher price", () => {
  const of = (fast?: boolean) =>
    amountOf(usage({ model: "claude-opus-5-6", output: million, fast }))!;
  near(of(true), 2 * of());
});

test("The models of Google have the price of the day", () => {
  const of = (model: string, day: string, more: Partial<Usage>) =>
    amountOf(usage({ model, at: day + "T12:00:00.000Z", ...more }));
  const each = (model: string, day: string) =>
    (["input", "output", "cacheRead", "cacheWrite"] as const).map((kind) =>
      Number(of(model, day, { [kind]: 100_000 })!.toFixed(6)),
    );
  assert.deepEqual(
    each("gemini-3.8-flash", "2026-12-31"),
    [0.075, 0.375, 0.0075, 0.075],
  );
  assert.deepEqual(
    each("gemini-3.8-flash", "2027-01-01"),
    [0.15, 0.75, 0.015, 0.15],
  );
  // Only the write to the cache changes.
  assert.deepEqual(each("gemini-4-carbon", "2027-01-11"), [0.4, 2, 0.02, 0.4]);
  assert.deepEqual(each("gemini-4-carbon", "2027-01-12"), [0.4, 2, 0.02, 0.5]);
  const pro = (input: number) =>
    of("gemini-3.1-pro", "2026-12-31", { input, output: million });
  near(pro(200_000), 0.4 + 12);
  near(pro(200_001), 0.800004 + 18);
});
