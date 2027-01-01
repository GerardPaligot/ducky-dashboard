import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { folder } from "../testing/folder.ts";
// @ts-expect-error The scripts have no types.
import { keepTimes, longestFirst, readTimes } from "./proof-times.mjs";

test("The proofs without a time start first, the largest before, then the longest", () => {
  const sizes: Record<string, number> = {
    small: 1,
    large: 9,
    fast: 5,
    slow: 2,
  };
  const names = ["fast", "small", "slow", "large"];
  assert.deepEqual(
    longestFirst(names, { fast: 3, slow: 20 }, (name: string) => sizes[name]),
    ["large", "small", "slow", "fast"],
  );
});

test("A run keeps the times of the other proofs, and a bad file counts as none", () => {
  const place = join(folder("times"), "shared");
  assert.deepEqual(readTimes(place), {});
  keepTimes({ plans: 9, tasks: 4 }, place);
  keepTimes({ tasks: 5 }, place);
  assert.deepEqual(readTimes(place), { plans: 9, tasks: 5 });
  writeFileSync(join(place, "proof-times.json"), "{");
  assert.deepEqual(readTimes(place), {});
});
