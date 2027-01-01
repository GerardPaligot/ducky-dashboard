import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { pushedWork, type Pushed } from "./pushed.ts";

const open = { number: 7, state: "OPEN" as const };
const closed = { number: 5, state: "CLOSED" as const };
const merged = { number: 6, state: "MERGED" as const };

for (const [name, own, pulls, answer] of [
  ["Git did not answer", undefined, [], "unread"],
  ["Git did not answer, with a pull request", undefined, [open], "unread"],
  ["the default branch has everything", 0, [], "empty"],
  [
    "nothing is left, and nobody knows its pull requests",
    0,
    undefined,
    "empty",
  ],
  ["the code service did not answer", 2, undefined, "unread"],
  ["the branch has no pull request", 2, [], "none"],
  ["its pull request is open", 1, [open], { open: 7 }],
  ["an open one came after others", 1, [closed, merged, open], { open: 7 }],
  ["its pull request was closed", 1, [closed], "ended"],
  ["its pull request was merged", 1, [merged], "ended"],
] satisfies [
  string,
  number | undefined,
  Parameters<typeof pushedWork>[1],
  Pushed,
][])
  test(`A pushed branch when ${name}`, () => {
    assert.deepEqual(pushedWork(own, pulls), answer);
  });
