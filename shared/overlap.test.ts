import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { countFindings, countSent } from "./local.ts";
import { type Reporter, reportRows } from "./reports.ts";
import { type LocalFinding, type LocalWork } from "./schema/local.ts";
import {
  type Run,
  type RunState,
  type ShownRun,
  type StepId,
} from "./schema/workflows.ts";
import { runLabel, stepState } from "./workflows-words.ts";

// The corrections of a review in Ducky while one of its reviewers still works.

const at = "2026-01-01T00:00:00.000Z";
const commit = "a".repeat(40);

const finding = (id: string, more: Partial<LocalFinding> = {}) =>
  ({ id, at, commit, type: "fix", ...more }) as LocalFinding;

const send = (requestId: string, ...findings: string[]) => ({
  ...{ requestId, at, commit, findings },
});

test("The counts say what is in the last message and what waits for the next one", () => {
  const all = [
    finding("one", { answer: { kind: "fixed", at, commit } }),
    finding("two"),
    finding("three"),
    finding("four"),
    // Only to read.
    finding("five", { toRead: true, kind: "improvement" }),
  ];
  const cases: [LocalWork | undefined, number, number][] = [
    [undefined, 0, 0],
    // Without a message, nobody corrects and nothing waits.
    [{ sends: [] }, 0, 0],
    [{ sends: [send("a", "one")] }, 0, 3],
    [{ sends: [send("a", "one", "two")] }, 1, 2],
    // What an earlier message had is in no count of the last one.
    [{ sends: [send("a", "one", "two"), send("b", "three", "four")] }, 2, 0],
    [{ sends: [send("a", "two")], anyway: at }, 0, 0],
  ];
  for (const [work, correcting, queued] of cases)
    assert.deepEqual(countSent(work, all), { correcting, queued });
});

const shown = (
  step: StepId,
  local: { sends?: string[]; correcting?: number; queued?: number } = {},
) =>
  ({
    state: { kind: "waiting", step },
    pull: { number: 7, url: "" },
    local: {
      ...{ ...countFindings([]), sends: ["a"], correcting: 0, queued: 0 },
      ...local,
    },
    steps: [
      { id: "code" },
      { id: "review", review: "working" },
      { id: "fix" },
      { id: "open" },
    ],
  }) as unknown as ShownRun;

test("The review and the corrections each have their own state", () => {
  const cases = [
    [shown("review", { sends: [] }), "next", "Reviewing #7"],
    [shown("review"), "done", "Reviewing #7"],
    [
      shown("review", { correcting: 1 }),
      ...["now", "Reviewing and fixing the findings"],
    ],
    [shown("review", { queued: 1 }), "next", "Reviewing #7"],
    [
      shown("review", { correcting: 1, queued: 2 }),
      ...["now", "Reviewing and fixing the findings"],
    ],
    [shown("fix", { correcting: 1 }), "now", "Fixing the findings"],
    // Every finding has its answer, and the turn of the author is not over.
    [shown("fix"), "now", "Fixing the findings"],
  ] as [ShownRun, string, string][];
  for (const [run, fix, label] of cases) {
    assert.equal(stepState(run, "fix"), fix);
    assert.equal(runLabel(run).label, label);
  }
  assert.equal(stepState(cases[2][0], "review"), "now");
});

test("Who corrects now misses no report, and who corrected before does", () => {
  const launches = ["a", "b"].map((id): Reporter => ({
    id,
    use: "findings-fixer",
    step: "fix",
  }));
  const missing = (state: RunState, reported: string[] = []) => {
    const run = {
      ...{ state, next: { local: {} } },
      local: { sends: [send("a", "one"), send("b", "two")] },
    } as unknown as Run;
    const heads = reported.map((id) => ({ id, state: "passed" }));
    return reportRows(...([run, heads as never, launches] as const)).map(
      (r) => [r.id, r.state],
    );
  };
  const waiting = (step: StepId): RunState => ({ kind: "waiting", step });
  const older = [["a", "missing"]];
  assert.deepEqual(missing(waiting("review")), older);
  assert.deepEqual(missing(waiting("fix")), older);
  assert.deepEqual(missing(waiting("open")), [...older, ["b", "missing"]]);
  assert.deepEqual(missing(waiting("review"), ["b"]), [
    ...older,
    ["b", "passed"],
  ]);
});
