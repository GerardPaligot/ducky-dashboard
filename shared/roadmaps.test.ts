import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { type PR } from "./schema/pulls.ts";
import {
  stepUse,
  stepUses,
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

test("Without a step, nothing waits for code that it did not wait for itself", () => {
  const code = (step: string) => ({ step, until: "code" as const });
  const waitsAfter = (own: After) =>
    withoutStep([node("a"), node("b", code("a")), node("c", ...own)], "b").at(
      -1,
    )!.after;
  assert.deepEqual(waitsAfter([merged("b")]), [merged("a")]);
  assert.deepEqual(waitsAfter([finished("b")]), [merged("a")]);
  // The task of "a" can block the one of "c", which nobody checked.
  assert.deepEqual(waitsAfter([code("b")]), [merged("a")]);
  assert.deepEqual(waitsAfter([code("b"), code("a")]), [code("a")]);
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

test("A step offers what a bot can do on a task, and never what can push", () => {
  assert.deepEqual(stepUses("implementer"), ["auto", "investigator"]);
  assert.deepEqual(stepUses("optimizer"), ["perf-improver"]);
  assert.deepEqual(stepUses("documenter"), ["docs-writer"]);
  assert.deepEqual(stepUses("challenger"), ["challenger", "idea-evaluator"]);
  for (const kind of ["reviewer", "tester", "assistant", "chief"] as const)
    assert.deepEqual(stepUses(kind), [], kind);
});

test("A step keeps its use while its teammate can do it, else it gets the first one", () => {
  assert.equal(stepUse("implementer"), "auto");
  assert.equal(stepUse("implementer", "investigator"), "investigator");
  assert.equal(stepUse("optimizer", "investigator"), "perf-improver");
  assert.equal(stepUse("implementer", "review-fixer"), "auto");
  assert.equal(stepUse("reviewer", "auto"), undefined);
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
