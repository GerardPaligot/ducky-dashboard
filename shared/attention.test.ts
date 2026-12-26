import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { prReasons, readyLabel } from "./attention.ts";
import { type PR } from "./schema/pulls.ts";

const pr: PR = {
  number: 27,
  title: "Topic",
  branch: "topic",
  url: "https://github.com/example/app/pull/27",
  mine: true,
  ci: "passed",
  conflicts: false,
  review: "approved",
  mergeState: "allowed",
};

test("A pull request is ready to merge when only the merge is left", () => {
  assert.deepEqual(prReasons(pr), [readyLabel]);
  assert.deepEqual(prReasons({ ...pr, review: "pending" }), [readyLabel]);
  assert.deepEqual(prReasons(pr, { number: 26 }), []);
  const others: Partial<PR>[] = [
    { mine: false },
    { draft: true },
    { ci: "pending" },
    { ci: undefined },
    { conflicts: true },
    { mergeState: "approval" },
    { mergeState: undefined },
    { review: "changes" },
  ];
  for (const change of others)
    assert.ok(
      !prReasons({ ...pr, ...change }).includes(readyLabel),
      JSON.stringify(change),
    );
});
