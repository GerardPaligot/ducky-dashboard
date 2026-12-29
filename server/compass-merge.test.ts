import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  answer,
  changes,
  checking,
  lastState,
  merge,
} from "./final.fixture.ts";

for (const [name, files, paths] of [
  ["changes the principles", changes("docs/principles.md")],
  ["adds the goals", changes("docs/goals.md", "added")],
  [
    "moves them away",
    [...changes("docs/goals.md", "removed"), ...changes("old.md", "added")],
  ],
  ["changes a file that the owner chose", changes("rules/how.md"), true],
] as const)
  test(`Only the owner merges a pull request that ${name}`, async (t) => {
    const w = await checking(t);
    if (paths)
      assert.equal(
        (
          await w.post("compass", {
            ...{ type: "paths", projectId: w.project.id },
            ...{ principles: "rules/how.md", goals: "rules/goals.md" },
          })
        ).status,
        200,
      );
    w.state.files = [...files];
    await answer(w, merge);
    await w.observe();
    assert.match(await lastState(w), /^asks: .*only you merge a change of/);
    assert.deepEqual(w.state.merges, []);
  });
