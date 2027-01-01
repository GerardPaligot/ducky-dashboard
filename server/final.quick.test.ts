import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkLimit } from "../shared/final.ts";
import { type Check, type CheckEvent } from "../shared/schema/checks.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { decideFinal, type FinalFacts } from "./final.ts";

const start = Date.parse("2026-03-10T10:00:00.000Z");
const minute = 60_000;
const at = new Date(start).toISOString();
const id = "00000000-0000-4000-8000-000000000001";
const head = "a".repeat(40);

const check = (more: Partial<Check> = {}): Check => ({
  ...{ requestId: id, head, base: "main", at, events: [], ...more },
});
const answer = (kind: "merge" | "back"): Check["answer"] => ({
  ...{ kind, at, reason: "Because." },
});
const sent: CheckEvent = { kind: "sent", at, to: "author", requestId: id };
const outdated: CheckEvent = { kind: "outdated", at };

// What Ducky does this many minutes after it saw the commit.
const decide = (
  checks: Check[],
  {
    pull,
    ...facts
  }: Partial<Omit<FinalFacts, "pull">> & {
    pull?: Partial<FinalFacts["pull"]>;
  } = {},
  minutes = 5,
) =>
  decideFinal(
    {
      ...{ id, createdAt: at, next: {}, checks },
      pull: { number: 7, url: "https://github.com/example/app/pull/7" },
      state: { kind: "waiting", step: "final" },
    } as unknown as Run,
    {
      ...{ now: start + minutes * minute, seenAt: start, merges: true },
      turn: { kind: "none" },
      code: { kind: "done", rested: true },
      pull: {
        ...{ number: 7, head, into: "main", ci: "passed" },
        ...{ conflicts: false, ...pull },
      },
      ...facts,
    },
  );

const asks = (next: ReturnType<typeof decide>, reason: RegExp) => {
  assert.ok(next.kind === "note" && next.event.kind === "asked");
  assert.match(next.event.reason, reason);
};

for (const [name, pull, next] of [
  [
    "is a draft",
    { draft: true },
    {
      ...{ kind: "wait", you: true },
      note: "#7 is a draft. Mark it ready for review.",
    },
  ],
  [
    "has conflicts",
    { conflicts: true },
    {
      ...{ kind: "wait", you: true },
      note: "#7 has conflicts. Solve them, then the final check follows.",
    },
  ],
  [
    "has conflicts or not, and nobody knows",
    { conflicts: undefined },
    {
      kind: "wait",
      note: "GitHub has not decided if the pull request has conflicts. Ducky waits.",
    },
  ],
  [
    "waits for its CI",
    { ci: "pending" },
    { kind: "wait", note: "CI is running.", ci: true },
  ],
  // The check reads why it failed.
  ["failed its CI", { ci: "failed" }, { kind: "check" }],
  ["passed its CI", {}, { kind: "check" }],
] as const)
  test(`The final check of a pull request that ${name}`, () => {
    assert.deepEqual(decide([], { pull }, 1), next);
  });

test("A pull request without CI is checked after two minutes", () => {
  const pull = { ci: undefined };
  const waits = {
    ...{ kind: "wait", ci: true },
    note: "Ducky waits for CI to start.",
  };
  assert.deepEqual(decide([], { pull }, 1.9), waits);
  assert.deepEqual(decide([], { pull }, 2), { kind: "check" });
});

test("The third time, the owner decides instead of an agent", () => {
  const back = check({ answer: answer("back") });
  const before = { ...back, events: [sent, outdated] };
  const turn = { kind: "done", rested: true } as const;
  assert.deepEqual(decide([before, back], { turn }), { kind: "send" });
  asks(
    decide([before, before, back], { turn }),
    /^Ducky already sent this work back 2 times, and something is still missing\. Because\.$/,
  );
});

for (const [name, turn, reason] of [
  [
    "ended",
    { kind: "done", rested: true },
    /^The final check gave no answer\. Its agent ended without one\.$/,
  ],
  [
    "was stopped",
    { kind: "lost", reason: "The agent was stopped." },
    /^The final check gave no answer\. The agent was stopped\.$/,
  ],
  [
    "failed",
    { kind: "lost", reason: "The agent failed.", failed: true },
    /^The final check gave no answer\. The agent failed\.$/,
  ],
] as const)
  test(`An agent that ${name} without an answer never means Merge`, () => {
    asks(decide([check()], { turn }), reason);
  });

test("A failed check starts again once, and never beyond the limit", () => {
  const turn = { kind: "lost", reason: "It failed.", failed: true } as const;
  const again = (checks: Check[]) => decide(checks, { turn, again: true });
  const reason = "The final check gave no answer. It failed.";
  const now = new Date(start + 5 * minute).toISOString();
  const restarted = { kind: "again", at: now, failed: reason };
  const row = (count: number) => [
    ...Array.from({ length: count - 1 }, () => check({ events: [outdated] })),
    check(),
  ];
  assert.deepEqual(again(row(checkLimit - 1)), {
    ...{ kind: "note", event: restarted },
  });
  asks(again(row(checkLimit)), /^The final check gave no answer/);
  // It already took the place of one that failed.
  const failed = check({ events: [{ kind: "again", at, failed: reason }] });
  asks(again([failed, check()]), /^The final check gave no answer/);
});

test("GitHub does not decide forever", () => {
  const merge = [check({ answer: answer("merge") })];
  const turn = { kind: "done", rested: true } as const;
  const after = (minutes: number, conflicts?: boolean) =>
    decide(merge, { turn, pull: { conflicts } }, minutes);
  assert.deepEqual(after(30), {
    kind: "wait",
    note: "GitHub has not decided if the pull request has conflicts. Ducky waits.",
  });
  asks(after(31), /^GitHub does not say if the pull request has conflicts\.$/);
  assert.deepEqual(after(31, false), { kind: "merge" });
});
