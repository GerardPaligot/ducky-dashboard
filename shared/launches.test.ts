import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { justEnded } from "./launches.fixture.ts";
import { endedLaunch, hasRested, settledAfter } from "./launches.ts";
import { assignment } from "./schema/launch.ts";

test("A proof ends the two minutes of its own end only", () => {
  const { end, shown, other } = justEnded();
  assert.equal(hasRested(end), false);
  assert.equal(hasRested(end, shown), true);
  assert.equal(hasRested(end, other), false);
  assert.equal(hasRested(undefined, shown), false);
  assert.equal(hasRested(end - settledAfter, other), true);
});

test("The page and the server give the same answer for the same record", () => {
  const { launch, work, shown, other } = justEnded();
  for (const [record, ended] of [
    [{ ...launch, shown }, true],
    [{ ...launch, shown: other }, false],
    [launch, false],
  ] as const) {
    // What the server saved, as the page reads it.
    const read = assignment.parse(JSON.parse(JSON.stringify(record)));
    assert.equal(!!endedLaunch(record, work), ended);
    assert.equal(!!endedLaunch(read, work), ended);
  }
});
