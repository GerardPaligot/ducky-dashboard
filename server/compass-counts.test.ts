import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { countsOf } from "./compass-counts.ts";

const at = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString();

const check = (id: string, reason: string, decisions: string[] = []) => ({
  ...{ requestId: id, events: [] },
  answer: { kind: "back", at: at(1), reason, decisions },
});

type Written = { at: string; of: string };

const count = (
  checks: Record<string, object[]>,
  written: Written[],
  names = ["Offline first", "One photo"],
  reports: Record<string, string[]> = {},
  completions: object[] = [],
) =>
  countsOf(
    {
      workflows: {
        since: () =>
          Object.entries(checks).map(([id, checks]) => ({
            ...{ id, projectId: id === "other" ? "q" : "p", checks },
          })),
      },
      designs: { all: () => [] },
      completions: { list: () => completions },
      local: { reports: (id: string) => [{ principles: reports[id] }] },
    } as unknown as Parameters<typeof countsOf>[0],
    { written: () => written },
    "p",
    names,
  );

test("A principle counts once for each work, and what the owner then wrote is against it", () => {
  const said = check("c4", "Fine. (principle: Offline first)");
  const talked = { ...said, answer: { ...said.answer, talk: true } };
  const checks = {
    one: [
      check("c1", "Fine. (principle: Offline first)", [
        "A (principle: offline first!)",
        "B (no principle)",
      ]),
    ],
    two: [check("c2", "Fine. (principle: Offline first)")],
    three: [check("c3", "Old. (principle: Gone)")],
    // What it said in the conversation with the owner is no answer of the check.
    four: [talked],
    other: [check("c5", "Fine. (principle: Offline first)")],
  };
  const { none, principles } = count(checks, [
    { of: "check:c1:" + at(2), at: at(2) },
    // It came before, or is about something else.
    { of: "check:c2:" + at(0), at: at(0) },
    { of: "check:c9:" + at(5), at: at(5) },
  ]);
  assert.deepEqual(principles, [
    { name: "Offline first", named: 2, otherwise: 1 },
    { name: "One photo", named: 0, otherwise: 0 },
  ]);
  assert.equal(none, 1);
});

test("The names of a report count too, without a decision about them", () => {
  const { none, principles } = count({ one: [] }, [], undefined, {
    one: ["One photo", "none"],
  });
  assert.deepEqual(
    principles.map((p) => p.named),
    [0, 1],
  );
  assert.equal(none, 1);
});

test("The evaluation of an idea counts once, for the principle that it names", () => {
  const evaluation = (id: string, reason: string, note: string) => ({
    ...{ id, projectId: "p" },
    events: [{ kind: "evaluated", at: at(1), reason, principles: { note } }],
  });
  const { none, principles } = count({}, [], undefined, {}, [
    evaluation("one", "No.", "It asks for it (principle: Offline first)."),
    evaluation("two", "Yes. (principle: One photo)", "It fits."),
    evaluation("three", "Yes. (no principle)", "None. (no principle)"),
  ]);
  assert.deepEqual(
    principles.map((p) => p.named),
    [1, 1],
  );
  assert.equal(none, 1);
});
