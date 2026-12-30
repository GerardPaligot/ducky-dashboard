import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { finalAnswer } from "../shared/workflows-runs.ts";
import { play } from "./forever-explore.fixture.ts";
import { proveKinds } from "./forever-prove.fixture.ts";
import { rules } from "./forever-search.fixture.ts";
import { merged } from "./forever-tables.fixture.ts";
import { begin, check, now, pass } from "./forever.fixture.ts";

// No workflow that Ducky merges can wait or repeat forever in silence.
proveKinds(merged);

// The day of a merge would hide that this limit is gone.
test("Ducky asks for a merge only so often", async () => {
  begin({ name: "lost", ...merged["a merge that gets lost"] });
  await play(
    rules,
    ...["the task, ends with nothing", "the author writes the code"],
    ...["opens the pull request", "CI passes", "says merge"],
  );
  for (let minutes = 0; minutes < 20 * 60; minutes += 10) {
    pass(10);
    await check();
  }
  assert.equal(now().merges.length, 3);
  assert.match(JSON.stringify(finalAnswer(now().run)), /3 times/);
});
