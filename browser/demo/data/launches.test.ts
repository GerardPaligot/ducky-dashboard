import { test } from "node:test";
import assert from "node:assert/strict";

test("the agents of the demo comparison start at the same time", async (t) => {
  // A clock that moves at each read, as it can on a slow machine.
  let now = Date.now();
  t.mock.method(Date, "now", () => now++);
  const { assignments } = await import("./launches.ts");
  const times = assignments.filter((a) => a.comparison).map((a) => a.createdAt);
  assert.equal(times.length, 2);
  assert.equal(times[0], times[1]);
});
