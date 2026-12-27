import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
// @ts-expect-error The scripts have no types.
import { waitForCI } from "./wait.mjs";

const commit = "a".repeat(40);
const older = "b".repeat(40);
const run = { databaseId: 7, status: "in_progress", conclusion: "" };
const ended = (conclusion: string) => ({
  ...run,
  status: "completed",
  conclusion,
});

// What GitHub says from each second on, until the next one. An error is no answer.
type Answers<T> = Record<number, T | Error | undefined>;
type Mergeable = "MERGEABLE" | "CONFLICTING" | "UNKNOWN";

// Runs the wait with a clock of its own, and says when it ended and what it asked.
async function wait({
  pull,
  runs = {},
  took = 0,
}: {
  pull: Answers<Mergeable | { headRefOid: string; mergeable: Mergeable }>;
  runs?: Answers<object>;
  // How many seconds GitHub needs for each answer.
  took?: number;
}) {
  let seconds = 0;
  const asked: number[] = [];
  const latest = <T>(answers: Answers<T>) => {
    seconds += took;
    const from = Object.keys(answers).map(Number);
    const last = from.filter((at) => at <= seconds).at(-1);
    const answer = last === undefined ? undefined : answers[last];
    if (answer instanceof Error) throw answer;
    return answer;
  };
  const { result, run } = await waitForCI({
    commit,
    now: () => seconds * 1000,
    sleep: async (time: number) => {
      assert.ok(time > 0);
      seconds += time / 1000;
    },
    readPull: async () => {
      asked.push(seconds);
      const mergeable = latest(pull);
      return typeof mergeable === "string"
        ? { headRefOid: commit, mergeable }
        : mergeable;
    },
    readRun: async () => latest(runs),
  });
  return { result, run, seconds, asked };
}

const silent = Error("private");

test("Conflicts from before the push end the wait at once, without a run", async () => {
  const { result, seconds } = await wait({ pull: { 0: "CONFLICTING" } });
  assert.deepEqual([result, seconds], ["conflicts", 0]);
});

test("Conflicts that GitHub finds after some seconds end the wait then", async () => {
  const { result, seconds } = await wait({
    pull: { 0: "UNKNOWN", 15: "CONFLICTING" },
  });
  assert.deepEqual([result, seconds], ["conflicts", 20]);
});

test("Conflicts that come while CI runs do not end the wait", async () => {
  for (const pull of [
    { 0: "MERGEABLE", 20: "CONFLICTING" } as const,
    // The wait can also start after them.
    { 0: "CONFLICTING" } as const,
  ]) {
    const { result, seconds } = await wait({
      pull,
      runs: { 0: run, 400: ended("success") },
    });
    assert.equal(result, "passed");
    assert.ok(seconds >= 400 && seconds <= 430, String(seconds));
  }
});

test("While GitHub does not decide, it is asked for one minute at most", async () => {
  const later = await wait({
    pull: { 0: "UNKNOWN" },
    runs: { 90: run, 300: ended("success") },
  });
  assert.equal(later.result, "passed");
  const never = await wait({ pull: { 0: "UNKNOWN" } });
  assert.deepEqual([never.result, never.seconds], ["none", 120]);
  for (const { asked } of [later, never]) {
    assert.ok(asked.length > 1);
    assert.ok(asked.at(-1)! < 60);
  }
});

test("An answer about another commit counts as no decision", async () => {
  const stale = { headRefOid: older, mergeable: "CONFLICTING" } as const;
  const later = await wait({
    pull: { 0: stale, 20: "MERGEABLE" },
    runs: { 30: run, 300: ended("success") },
  });
  assert.equal(later.result, "passed");
  assert.equal(later.asked.at(-1), 20);
  const never = await wait({ pull: { 0: stale } });
  assert.equal(never.result, "none");
});

test("Without conflicts, no run after two minutes ends the wait", async () => {
  const { result, seconds, asked } = await wait({ pull: { 0: "MERGEABLE" } });
  assert.deepEqual([result, seconds], ["none", 120]);
  assert.deepEqual(asked, [0]);
});

test("Silence is never taken for an answer without a run", async () => {
  const never = await wait({ pull: { 0: silent }, runs: { 0: silent } });
  assert.deepEqual([never.result, never.seconds], ["silent", 1200]);
  // It knows the conflicts, but not if a run started before them.
  const known = await wait({
    pull: { 0: "CONFLICTING" },
    runs: { 0: silent, 300: run, 600: ended("success") },
  });
  assert.equal(known.result, "passed");
  const back = await wait({
    pull: { 0: "MERGEABLE" },
    runs: { 100: silent, 200: undefined },
  });
  assert.deepEqual([back.result, back.seconds], ["none", 200]);
});

test("A read that fails during the run changes nothing", async () => {
  const { result } = await wait({
    pull: { 0: "MERGEABLE" },
    runs: { 0: run, 100: silent, 200: ended("success") },
  });
  assert.equal(result, "passed");
});

test("Without a result after 20 minutes, the wait ends with the run", async () => {
  for (const runs of [{ 0: run }, { 0: run, 600: silent }]) {
    const late = await wait({ pull: { 0: "MERGEABLE" }, runs });
    assert.deepEqual(
      [late.result, late.run, late.seconds],
      ["late", run, 1200],
    );
  }
  // Also when each answer is slow.
  const slow = await wait({ pull: { 0: silent }, runs: { 0: run }, took: 20 });
  assert.equal(slow.result, "late");
  assert.ok(slow.seconds < 1260, String(slow.seconds));
});

test("Only a success is a run that passed", async () => {
  for (const conclusion of ["failure", "cancelled", "timed_out", "skipped"]) {
    const found = await wait({
      pull: { 0: "MERGEABLE" },
      runs: { 0: run, 60: ended(conclusion) },
    });
    assert.equal(found.result, "failed");
    assert.equal(found.run.conclusion, conclusion);
  }
});
