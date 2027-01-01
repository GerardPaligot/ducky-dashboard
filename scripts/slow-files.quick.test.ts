import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
// @ts-expect-error The scripts have no types.
import { judge, table } from "./slow-files.mjs";

const rules = "See .agents/docs/quality.md#quick-tests-and-service-tests.";
const look = (given: object) =>
  judge({
    times: {},
    limit: 10,
    listed: {},
    exists: () => true,
    ci: true,
    ...given,
  });
const old = (seconds: number, why = "It was slow.") => ({
  "old.test.ts": { seconds, why },
});

test("Every run names the files over the limit, the slowest first", () => {
  const times = { "a.test.ts": 10, "b.test.ts": 14.24, "c.test.ts": 29.96 };
  const slow = [
    `c.test.ts took 30.0 s, and the limit is 10 s. ${rules}`,
    `b.test.ts took 14.2 s, and the limit is 10 s. ${rules}`,
  ];
  for (const ci of [true, false])
    assert.deepEqual(look({ times, ci }), { slow, problems: [], again: [] });
});

for (const { name, times, listed, exists, problems, again = [] } of [
  {
    name: "A file over three times the limit",
    times: { "new.test.ts": 41, "other.test.ts": 30 },
    problems: [
      `new.test.ts took 41.0 s in CI, and the limit there is 30 s. Divide it, or make it faster. ${rules}`,
    ],
    again: ["new.test.ts"],
  },
  {
    name: "A file of the list that got slower",
    times: { "old.test.ts": 48 },
    listed: old(41),
    problems: [
      "old.test.ts took 48.0 s in CI, and had 41 s. It can only get faster.",
    ],
    again: ["old.test.ts"],
  },
  {
    name: "A file of the list that is as slow as before",
    times: { "old.test.ts": 41 },
    listed: old(41),
    problems: [],
  },
  {
    name: "A file of the list between the two limits",
    times: { "old.test.ts": 10.1 },
    listed: old(41),
    problems: [],
  },
  {
    name: "A file of the list that is fast now",
    times: { "old.test.ts": 10 },
    listed: old(41),
    problems: [
      "Remove old.test.ts from scripts/slow-files.json: it does not need it any more.",
    ],
  },
  {
    name: "A file of the list that is gone",
    listed: old(41),
    exists: () => false,
    problems: [
      "Remove old.test.ts from scripts/slow-files.json: it does not need it any more.",
    ],
  },
  {
    name: "A file of the list that another machine runs",
    times: { "new.test.ts": 1 },
    listed: old(41),
    problems: [],
  },
  {
    name: "A file of the list without a reason",
    listed: old(41, " "),
    problems: ["Say in scripts/slow-files.json why old.test.ts is slow."],
  },
])
  test(`${name} ${problems.length ? "is refused, but only" : "is not refused"} in CI`, () => {
    const given = {
      times: times ?? {},
      listed: listed ?? {},
      exists: exists ?? (() => true),
    };
    const found = look(given);
    assert.deepEqual(found.problems, problems);
    assert.deepEqual(found.again, again);
    assert.deepEqual(look({ ...given, ci: false }), {
      slow: found.slow,
      problems: [],
      again: [],
    });
  });

test("The table has the slowest file first", () => {
  assert.equal(
    table({ "a.test.ts": 0.24, "b.test.ts": 123.46 }),
    " 123.5 s  b.test.ts\n   0.2 s  a.test.ts",
  );
});
