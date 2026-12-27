import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { type PR } from "./schema/pulls.ts";
import {
  canStep,
  circle,
  inOrder,
  stepLabel,
  withoutStep,
} from "./roadmaps.ts";
import { type After } from "./schema/roadmaps.ts";

const node = (key: string, ...after: After) => ({ key, after });
const merged = (step: string) => ({ step, until: "merged" as const });
const finished = (step: string) => ({ step, until: "finished" as const });

test("Without a step, what waited for it keeps its place in the order", () => {
  const steps = [
    node("a"),
    node("b", merged("a")),
    node("c", finished("b"), finished("a")),
  ];
  // It waits once for each step, and for the later of two events.
  assert.deepEqual(withoutStep(steps, "b"), [
    node("a"),
    node("c", merged("a")),
  ]);
  assert.deepEqual(withoutStep(steps, "a"), [
    node("b"),
    node("c", finished("b")),
  ]);
});

test("Each step comes after those that it waits for", () => {
  const steps = [
    node("c", merged("a"), finished("b")),
    node("b", merged("a")),
    node("d"),
    node("a"),
  ];
  assert.deepEqual(
    inOrder(steps).map((s) => s.key),
    ["d", "a", "b", "c"],
  );
  assert.equal(circle(steps), undefined);
  assert.deepEqual(circle([node("a", merged("b")), node("b", merged("a"))]), [
    "a",
    "b",
  ]);
});

test("Only a job that starts from a task can be a step", () => {
  assert.ok(canStep("auto"));
  for (const job of [
    ...(["reviewer", "review-fixer", "conflict-fixer"] as const),
    ...(["project-chat", "project-lead"] as const),
  ])
    assert.ok(!canStep(job), job);
});

test("A step is ready to merge only when Ducky can merge its pull request", () => {
  const url = "https://github.com/example/app/pull/7";
  const labelWith = (more?: Partial<PR>) =>
    stepLabel(
      { state: { kind: "ready" }, pull: { number: 7, url } },
      more
        ? [
            {
              ...{ number: 7, url, title: "Change", branch: "work" },
              ...{ baseRefName: "main", intoDefault: true, mine: true },
              ...{ ci: "passed", review: "approved", mergeState: "allowed" },
              ...{ updatedAt: "", ...more },
            } as PR,
          ]
        : [],
    ).label;
  assert.equal(labelWith({}), "Ready to merge");
  const others: Partial<PR>[] = [
    { draft: true },
    { ci: "failed" },
    { conflicts: true },
  ];
  for (const more of [...others, undefined])
    assert.equal(labelWith(more), "Pull request open");
});
