import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { byPart } from "./results-parts.ts";
import { type ResultFinding } from "./schema/results.ts";

const finding = (id: string, part?: ResultFinding["part"]): ResultFinding => ({
  ...{ id, pull: 1, url: "https://github.com/example/app/pull/1#" + id },
  ...{ at: "2026-06-29T12:00:00.000Z", fate: "open", part },
});

test("The findings of each part add up to all of them, with those of before last", () => {
  const all = [
    finding("1"),
    finding("2", "documentation"),
    finding("3", "architecture"),
    finding("4", "documentation"),
    finding("5"),
  ];
  const rows = byPart(all);
  assert.deepEqual(
    rows.map(({ comments, part }) => [part, comments.map((f) => f.id)]),
    [
      ["architecture", ["3"]],
      ["documentation", ["2", "4"]],
      [undefined, ["1", "5"]],
    ],
  );
  assert.equal(rows.flatMap((r) => r.comments).length, all.length);
});

test("Findings without a part have no rows", () => {
  assert.deepEqual(byPart([finding("1"), finding("2")]), []);
  assert.deepEqual(byPart([]), []);
});
