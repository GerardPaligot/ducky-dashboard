import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkState, sendBacks, timesSent } from "../shared/final.ts";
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

test("Work that needs no commit has its next check by itself, and only so often", async () => {
  begin({ name: "description", ...kinds["merged by you, with answers"] });
  await play(rules, ...toFinal);
  for (let i = 0; i < sendBacks; i++) {
    await play(rules, "wants another description", "corrects the description");
    assert.equal(waitsForOwner(now()), false);
  }
  const { checks, blocks } = now().run;
  assert.equal(checks!.length, sendBacks + 1);
  assert.equal(new Set(checks!.map((c) => c.head)).size, 1);
  assert.equal(blocks, undefined);
  await play(rules, "wants another description");
  assert.equal(waitsForOwner(now()), true);
  assert.equal(timesSent(now().run), sendBacks);
});

const toBlocked = [
  ...[...toFinal, "sends the work back"],
  "who got the work back ends with nothing",
];

test("Nothing is left to do: the Chief of Staff starts the next check, and only so often", async () => {
  begin({ name: "nothing left", ...kinds["merged by you, with answers"] });
  await play(rules, ...toBlocked, "says that nothing is left");
  const works = () => now().launches.map((l) => l.profile);
  const before = works().length;
  assert.equal(works().at(-1), "final-checker");
  assert.equal(works().filter((p) => p === "block-fixer").length, 0);
  assert.equal(now().run.checks!.length, 2);
  await play(rules, ...toBlocked.slice(-2), "says that nothing is left");
  // Its message, the look and the check.
  assert.equal(works().length, before + 3);
  await play(rules, "sends the work back");
  assert.equal(waitsForOwner(now()), true);
  assert.equal(now().run.checks!.length, sendBacks + 1);
});

test("The owner starts the next check, or answers without new tries for the Chief of Staff", async () => {
  begin({ name: "owner", ...kinds["merged by you, with answers"] });
  await play(rules, ...toBlocked, "leaves it to the owner");
  const asked = now();
  await play(rules, "the owner says that nothing is left");
  assert.equal(now().run.checks!.length, 2);
  assert.equal(checkState(now().run.checks![1]).kind, "checking");
  rules.load(asked);
  await play(rules, "the owner answers the agent");
  const { length } = now().launches;
  await play(rules, "who got the work back ends with nothing");
  // Nobody looks at the same agent again, unless the owner asks for it.
  assert.equal(now().launches.length, length);
  assert.equal(now().run.state.kind, "ready");
  assert.equal(waitsForOwner(now()), true);
});

test("The owner can still have the same agent started again", async () => {
  begin({ name: "again", ...kinds["merged by you, with answers"] });
  await play(rules, ...toBlocked, "leaves it to the owner");
  await play(rules, "the owner answers the agent");
  const { length } = now().launches;
  await rules
    .eventsOf()
    .find((e) => e.name.includes("back ends with nothing"))!
    .run();
  rules.load({ ...now(), run: { ...now().run, again: true } });
  await play(rules);
  assert.equal(now().launches.length, length + 1);
  assert.equal(now().launches.at(-1)!.profile, "block-fixer");
});

test("The words of the owner to the author give the Chief of Staff no new tries either", async () => {
  begin({ name: "reply", ...kinds["merged by you, with answers"] });
  await play(rules, ...toBlocked, "says that nothing is left");
  await play(rules, ...toBlocked.slice(-2), "says that nothing is left");
  await play(rules, "sends the work back", "the owner writes to the author");
  const { length } = now().launches;
  await play(rules, "who got the work back ends with nothing");
  assert.equal(now().launches.length, length);
  assert.equal(now().run.state.kind, "ready");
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
