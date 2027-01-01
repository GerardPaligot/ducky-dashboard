import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { OwnedFailure } from "../../server/sources/owner-command.ts";
import { readLines } from "./lines.ts";

const row = (more: object = {}) =>
  JSON.stringify({ id: "a1", title: "Fix the total", ...more });

const good = row({ id: "good" });

const read = (...lines: string[]) => readLines(lines.join("\n"), "");

function reasonOf(run: () => unknown) {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof OwnedFailure);
    assert.equal(error.kind, "failed");
    return error.reason;
  }
  assert.fail("It worked");
}

// The reason for this line beside a good one.
function refused(line: string) {
  const { rows, skipped } = read(good, line);
  assert.deepEqual(
    rows.map((r) => r.id),
    ["good"],
  );
  assert.equal(skipped.count, 1);
  return skipped.reasons[0];
}

test("A line gives each field that it has, and nothing else", () => {
  const whole = {
    ...{ id: "a1", title: "Fix the total", text: "One\nTwo", state: "done" },
    ...{ url: "https://example.com/1", labels: ["bug"], assignee: "Sam" },
    ...{ blockedBy: ["9", "b/2"], changedAt: "2026-01-31T09:00:00+01:00" },
  };
  assert.deepEqual(read(JSON.stringify({ ...whole, other: 1 })).rows, [whole]);
  assert.deepEqual(read(row()).rows, [{ id: "a1", title: "Fix the total" }]);
  assert.deepEqual(read(row({ id: 12, blockedBy: [9] })).rows, [
    { id: "12", title: "Fix the total", blockedBy: ["9"] },
  ]);
  assert.deepEqual(read("", row({ title: "  A  " }) + "\r", "").rows, [
    { id: "a1", title: "A" },
  ]);
});

test("A field with the wrong form leaves the line out, without its text", () => {
  const wrong: Record<string, unknown[]> = {
    title: ["", " ", 4, null, "a\nb", "a\u0007b", "x".repeat(501)],
    text: [4, null, "x".repeat(19_001)],
    state: ["closed", true, null],
    url: [
      ...["javascript:alert(1)", "example.com", "ftp://example.com/1"],
      ...["https://me:secret@example.com", "https://me@example.com"],
      ...["https://example.com/a b", "https://", "https:example.com"],
      "https://example.com/" + "x".repeat(2000),
    ],
    labels: ["bug", [""], ["x".repeat(101)], Array(21).fill("a"), [["a"]]],
    assignee: ["", 4, "x".repeat(201)],
    blockedBy: ["9", ["a b"], ["-rf"], Array(101).fill("9")],
    changedAt: ["today", "2026-01-31", "2026-01-31T09:00:00"],
  };
  for (const [name, values] of Object.entries(wrong))
    for (const value of values) {
      const reason = refused(row({ [name]: value }));
      assert.match(reason, RegExp(`^Line 2: \`${name}\` must `));
      assert.ok(!reason.includes("secret") && reason.length < 200);
    }
  assert.equal(
    refused(row({ state: "closed" })),
    "Line 2: `state` must be open or done.",
  );
  assert.equal(refused('{"id":"b"}'), "Line 2: `title` is missing.");
  assert.equal(refused('{"title":"b"}'), "Line 2: `id` is missing.");
  for (const line of ["no", "{", '"a"', "[1]", "null", "4"])
    assert.match(refused(line), /^Line 2: it (is not JSON|must be one JSON)/);
});

test("An ID cannot attack a command", () => {
  for (const id of [
    ...["", "-rf", "--help", "../a", "a/../b", "a/..", "..", ".", "/etc"],
    ...["a b", "a;b", "a\nb", "a\n", "$(a)", "`a`", "a'b", 'a"b', "a\\b"],
    ...["a|b", "a&b", "a*", "~a", "é", "a.", "a/", "a:", "x".repeat(129)],
    ...[-1, 1.5, true, null, ["a"], {}],
  ])
    assert.match(refused(row({ id })), /^Line 2: `id` must /, String(id));
  for (const id of ["a", "A-1", "#12", "_a", "a/b#3", "a:b", "a..b", "a-"])
    assert.equal(read(row({ id })).rows[0].id, id);
  assert.equal(read(row({ id: "x".repeat(128) })).rows.length, 1);
});

test("The same ID twice counts once, and its case matters", () => {
  const { rows, skipped } = read(row(), good, "", row(), row({ id: "A1" }));
  assert.deepEqual(
    rows.map((r) => r.id),
    ["a1", "good", "A1"],
  );
  assert.deepEqual(skipped, {
    count: 1,
    reasons: ["Line 4: the ID was already used on line 1."],
  });
});

test("A strange line changes nothing else", () => {
  const { rows } = read(
    '{"__proto__":{"id":"x"},"constructor":4,"id":"a1","title":"A"}',
  );
  assert.deepEqual(rows, [{ id: "a1", title: "A" }]);
  assert.equal(Object.getPrototypeOf(rows[0]), Object.prototype);
  assert.equal(({} as { id?: string }).id, undefined);
  assert.equal(
    refused('{"__proto__":{"id":"x","title":"A"}}').slice(0, 6),
    "Line 2",
  );
  const deep = "[".repeat(10_000) + "]".repeat(10_000);
  assert.match(refused(deep), /^Line 2: it /);
  assert.match(refused(`{"id":"b","title":"B","labels":${deep}}`), /`labels`/);
});

test("An error never looks like an empty list", () => {
  assert.deepEqual(readLines("\n \n", " \n"), {
    rows: [],
    skipped: { count: 0, reasons: [] },
  });
  assert.equal(
    reasonOf(() => readLines("", "first\nNo network\n")),
    "No network",
  );
  assert.equal(
    reasonOf(() => read("no", row({ id: "-a" }))),
    "Ducky understood no line. Line 1: it is not JSON.",
  );
  // What it says beside a good list is no failure.
  assert.equal(readLines(row(), "A warning").rows.length, 1);
});

test("A list is never cut", () => {
  const many = (count: number) =>
    Array.from({ length: count }, (_, i) => row({ id: "a" + i }));
  assert.equal(read(...many(1000)).rows.length, 1000);
  assert.equal(
    reasonOf(() => read(...many(1001))),
    "It gave more than 1,000 tasks.",
  );
  const { skipped } = read(good, ...Array(50).fill("no"));
  assert.equal(skipped.count, 50);
  assert.equal(skipped.reasons.length, 20);
});
