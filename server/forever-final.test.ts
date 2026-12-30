import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { sendBacks, timesSent } from "../shared/final.ts";
import { play } from "./forever-explore.fixture.ts";
import { proveKinds } from "./forever-prove.fixture.ts";
import { waitsForOwner } from "./forever-rules.fixture.ts";
import { rules } from "./forever-search.fixture.ts";
import { finals } from "./forever-tables.fixture.ts";
import { begin, now } from "./forever.fixture.ts";

// No workflow with a final check can wait or repeat forever in silence.
proveKinds(finals);

const toFinal = [
  ...["the task, ends with nothing", "the author writes the code"],
  ...["opens the pull request", "CI passes"],
];

// The limit of all the checks would hide that this one is gone.
test("The final check sends the work back only so often", async () => {
  begin({ name: "back", ...finals["merged by you"] });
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
  begin({ name: "commits", ...finals["merged by you"] });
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
