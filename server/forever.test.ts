import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { sendBacks, timesSent } from "../shared/final.ts";
import { finalAnswer } from "../shared/workflows-runs.ts";
import { play } from "./forever-explore.fixture.ts";
import { proveKinds } from "./forever-prove.fixture.ts";
import { waitsForOwner } from "./forever-rules.fixture.ts";
import { rules } from "./forever-search.fixture.ts";
import { kinds } from "./forever-tables.fixture.ts";
import { begin, check, now, pass } from "./forever.fixture.ts";

// No workflow can wait or repeat forever in silence.
proveKinds(kinds);

const toFinal = [
  ...["the task, ends with nothing", "the author writes the code"],
  ...["opens the pull request", "CI passes"],
];

// The limit of all the checks would hide that this one is gone.
test("The final check sends the work back only so often", async () => {
  begin({ name: "back", ...kinds["merged by you"] });
  await play(rules, ...toFinal);
  for (let i = 0; i < sendBacks; i++) {
    await play(rules, "sends the work back");
    assert.equal(waitsForOwner(now()), false);
    await play(rules, "pushes a correction", "CI passes");
  }
  await play(rules, "sends the work back");
  assert.equal(waitsForOwner(now()), true);
  assert.equal(timesSent(now().run), sendBacks);
});

test("New commits start only six final checks in a row", async () => {
  begin({ name: "commits", ...kinds["merged by you"] });
  await play(rules, ...toFinal);
  const another = [
    "somebody pushes a commit",
    ...["the final check ends with nothing", "CI passes"],
  ];
  for (let i = 1; i < 6; i++) await play(rules, ...another);
  assert.equal(now().run.checks?.length, 6);
  assert.equal(waitsForOwner(now()), false);
  await play(rules, ...another.slice(0, 2));
  assert.equal(now().run.checks?.length, 6);
  assert.equal(waitsForOwner(now()), true);
});

// The day of a merge would hide that this limit is gone.
test("Ducky asks for a merge only so often", async () => {
  begin({ name: "lost", ...kinds["a merge that gets lost"] });
  await play(rules, ...toFinal, "says merge");
  for (let minutes = 0; minutes < 20 * 60; minutes += 10) {
    pass(10);
    await check();
  }
  assert.equal(now().merges.length, 3);
  assert.match(JSON.stringify(finalAnswer(now().run)), /3 times/);
});
