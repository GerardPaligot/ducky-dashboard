import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createToolStates } from "./tool-states.ts";

const id = "computer-1a2b3c4d";
const last = "2026-01-01T00:00:00.000Z";

function world(t: TestContext, lastAt: string | null = last) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(last) + 60_000 });
  const states = createToolStates({
    lastAt: () => lastAt ?? undefined,
    nameOf: () => "Shed",
  });
  return {
    begin: states.begin,
    pass: (seconds: number) => t.mock.timers.tick(seconds * 1000),
    late: (asked = states.begin()) => (states.late("orca", id, asked), asked),
    heard: (asked = states.begin()) => states.heard("orca", id, asked),
    failed: (reason: string, asked = states.begin()) =>
      states.failed("orca", id, asked, reason),
    forget: () => states.forget("orca", id),
    now: () => states.of("orca", id),
    other: () => states.of("paseo", id),
  };
}

test("A late tool is slow until any answer comes", (t) => {
  const w = world(t);
  assert.deepEqual(w.now(), { kind: "answers" });
  const first = w.late();
  w.late();
  assert.deepEqual(w.now(), { kind: "slow" });
  assert.deepEqual(w.other(), { kind: "answers" });
  // The answer to the older question proves it too.
  w.heard(first);
  assert.deepEqual(w.now(), { kind: "answers" });
});

test("A tool without any answer for 2 minutes is silent, with its name", (t) => {
  const w = world(t);
  w.late();
  w.pass(119);
  w.late();
  assert.equal(w.now().kind, "slow");
  w.pass(1);
  assert.deepEqual(w.now(), {
    ...{ kind: "silent", since: last },
    reason: "Orca on Shed does not answer.",
  });
  w.heard();
  assert.equal(w.now().kind, "answers");
});

test("Without any list, it is silent since it was first late", (t) => {
  const w = world(t, null);
  const at = new Date().toISOString();
  w.late();
  w.pass(120);
  const now = w.now();
  assert.equal(now.kind === "silent" && now.since, at);
});

test("A clear failure stays when a later question is late, and ends with an answer", (t) => {
  const w = world(t);
  const older = w.begin();
  w.failed("Orca is closed.");
  w.pass(60);
  w.late();
  w.failed("Orca is still closed.");
  w.late();
  assert.deepEqual(w.now(), {
    ...{ kind: "silent", since: last },
    reason: "Orca is still closed.",
  });
  // It was right before it failed.
  w.heard(older);
  assert.equal(w.now().kind, "silent");
  w.heard();
  assert.equal(w.now().kind, "answers");
});

test("What an older question became says nothing after a newer answer", (t) => {
  const w = world(t);
  const [first, second] = [w.begin(), w.begin()];
  w.heard();
  w.failed("Orca is closed.", first);
  w.late(second);
  assert.deepEqual(w.now(), { kind: "answers" });
});

test("A lost connection leaves nothing", (t) => {
  const w = world(t);
  w.late();
  w.forget();
  assert.deepEqual(w.now(), { kind: "answers" });
  w.failed("Orca is closed.");
  w.forget();
  assert.deepEqual(w.now(), { kind: "answers" });
});
