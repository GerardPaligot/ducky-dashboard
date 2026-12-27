import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { canStep, circle, inOrder, withoutStep } from "./roadmaps.ts";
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
