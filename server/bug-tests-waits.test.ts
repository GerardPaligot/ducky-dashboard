import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { comparisonPath } from "../shared/bug-tests.ts";
import { findingDays } from "../shared/local.ts";
import {
  comparing,
  errorOf,
  tested,
  type Tested,
} from "./bug-tests.fixture.ts";
import { found } from "./local.fixture.ts";
import { type Services } from "./services.ts";

const day = 1440;

const noteOf = (b: Tested) => {
  const { state } = b.test();
  return state.kind === "running" ? state.note : undefined;
};

const stateOf = (b: Tested) => b.jobs()[0].state;

const pause = async ({ w }: Tested, paused: boolean) => {
  const answer = await w.post("projects/pause", {
    ...{ projectId: w.project.id, role: "code", paused },
  });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
};

const begun = async (t: TestContext, more: object = { pulls: 1 }) => {
  const b = await tested(t);
  await b.begin(more);
  return b;
};

test("A paused code service starts no test, and holds one that runs", async (t) => {
  const b = await tested(t);
  await pause(b, true);
  const answer = await b.start();
  assert.equal(answer.status, 409);
  assert.match(errorOf(answer), /paused/);
  await pause(b, false);
  await b.begin({ pulls: 1 });
  await pause(b, true);
  await b.next();
  assert.match(noteOf(b)!, /paused/);
  assert.equal(b.launches().length, 0);
  await pause(b, false);
  await b.next();
  assert.equal(b.launches().length, 1);
});

test("A test waits while Ducky restarts for an update", async (t) => {
  const b = await begun(t);
  let busy = true;
  b.w.services.updates = {
    lastRun: () => undefined,
    hold: () => (busy ? undefined : () => {}),
  } as Services["updates"];
  await b.next();
  assert.match(noteOf(b)!, /restarting/);
  assert.equal(b.launches().length, 0);
  busy = false;
  await b.next();
  assert.equal(b.launches().length, 1);
});

test("A test that only waits for its own agents holds nothing back", async (t) => {
  const b = await begun(t);
  await b.next();
  await b.next();
  assert.deepEqual(b.test().state, { kind: "running" });
});

test("A tool that hides the project says nothing about its agent", async (t) => {
  const b = await begun(t);
  await b.next();
  for (const how of ["down", "hiding"] as const) {
    b.w.state[how] = ["paseo", "orca"];
    for (let i = 0; i < 3; i++) await b.next().catch(() => {});
    assert.equal(stateOf(b), "working", how);
    b.w.state[how] = [];
  }
  await b.next();
  assert.equal((await b.review([])).status, 200);
});

test("An agent that just ended can still have its answer on the way", async (t) => {
  const b = await begun(t);
  await b.next();
  b.w.end(b.w.agent(b.last().requestId));
  await b.w.observe();
  assert.equal(stateOf(b), "working");
  b.w.pass(10);
  await b.next();
  assert.equal(stateOf(b), "failed");
});

test("An answer that comes during a check wins", async (t) => {
  const b = await begun(t);
  await b.next();
  b.w.end(b.w.agent(b.last().requestId));
  const read = b.w.services.orchestrators.map((o) => o.completed!);
  // Ducky read that the agent still owes its answer, and then the answer is there.
  let sent = false;
  b.w.services.orchestrators.forEach((tool, i) => {
    tool.completed = async (...asked) => {
      if (!sent) {
        sent = true;
        b.store.change(b.test().id, (known) => ({
          ...known,
          cases: known.cases.map((one) => ({
            ...one,
            reviews: one.reviews.map((r) => ({
              ...r,
              ...{ state: "sent", found: [], digest: "x" },
            })),
          })),
        }));
      }
      return read[i](...asked);
    };
  });
  b.w.pass(10);
  await b.next();
  assert.equal(sent, true);
  assert.equal(b.jobs()[0].state, "sent");
  assert.equal(b.test().cases[0].leftOut, undefined);
});

test("A stop that the tool refuses is still a stop", async (t) => {
  const b = await begun(t, { pulls: 2 });
  await b.next();
  for (const tool of b.w.services.orchestrators)
    tool.stop = () => Promise.reject(Error("private"));
  const { id } = b.test();
  const { status } = await b.w.post("bug-tests", { type: "stop", id });
  assert.equal(status, 200);
  assert.equal(b.test().state.kind, "stopped");
  assert.equal((await b.show()).tests[0].working, 1);
});

test("A start whose account is gone goes back in the line at once", async (t) => {
  const b = await begun(t);
  b.w.state.accounts = false;
  await b.next();
  assert.equal(stateOf(b), "waiting");
  assert.equal(b.launches().length, 0);
});

test("Two tests at once start one agent at each check", async (t) => {
  const b = await begun(t);
  const again = b.test();
  const other = () => ({ id: crypto.randomUUID(), state: "waiting" as const });
  b.store.add({
    ...{ ...again, id: crypto.randomUUID() },
    createdAt: new Date(Date.parse(again.createdAt) - 1000).toISOString(),
    // It waits for longer, so it starts first.
    state: { kind: "running", queue: { since: "2026-01-01T10:00:00.000Z" } },
    cases: again.cases.map((one) => ({
      ...one,
      reviews: one.reviews.map(other),
      comparison: other(),
    })),
  });
  await b.next();
  assert.equal(b.w.state.started.length, 1);
  const [longest] = b.store.of(b.w.project.id);
  assert.equal(b.w.state.started[0].requestId, longest.cases[0].reviews[0].id);
});

test("Only a finding about nothing known, with its text, can be marked", async (t) => {
  const b = await begun(t);
  await b.finish();
  const { cases, id } = b.test();
  const [{ pull, reviews, rows }] = cases;
  const mark = (label: string) =>
    b.w.post("bug-tests", { type: "mark", id, pull, label, real: true });
  const about = rows!.find((r) => r.bug)!.labels[0];
  assert.equal((await mark(about)).status, 409);
  const [other] = rows!.find((r) => !r.bug)!.labels;
  assert.ok(reviews[0].found!.some((f) => f.label === other));
  // The texts go once a day, some time after the end of the test.
  b.w.pass((findingDays - 1) * day);
  await b.next();
  const textOf = () =>
    b.test().cases[0].reviews[0].found!.find((f) => f.label === other)!.text;
  assert.ok(textOf());
  b.w.pass(2 * day);
  await b.next();
  assert.equal(textOf(), undefined);
  assert.equal((await mark(other)).status, 409);
});

test("Without a comment to read, a comparison needs no account", async (t) => {
  const { b } = await comparing(t);
  b.store.change(b.test().id, (known) => ({
    ...known,
    cases: known.cases.map((one) => ({
      ...one,
      bugs: one.bugs.map(({ comment: _, ...bug }) => ({
        ...bug,
        text: { file: "a.ts", text: "It is empty." },
      })),
    })),
  }));
  b.w.services.readCommenter = () => Promise.reject(Error("private"));
  const { body, status } = await b.ask(comparisonPath, b.key());
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.read, undefined);
  assert.equal(body.bugs[0].text, "It is empty.");
});

test("A worktree that stays is not looked at again while the test goes on", async (t) => {
  const b = await begun(t, { pulls: 2 });
  await b.next();
  let asked = 0;
  for (const tool of b.w.services.orchestrators)
    tool.removeWorktree = async () => void asked++;
  await b.review([found("The list is empty.")]);
  b.w.end(b.w.agent(b.last().requestId));
  b.w.pass(10);
  await b.next();
  await b.next();
  await b.next();
  assert.ok(b.jobs()[0].worktree);
  assert.equal(b.test().state.kind, "running");
  assert.equal(asked, 1);
});

test("A stop just before the tool starts an agent starts none", async (t) => {
  const b = await tested(t, { tool: "orca" });
  await b.begin({ pulls: 1 });
  const { id } = b.test();
  let asked = 0;
  // Orca can make a start wait for its turn.
  b.w.state.queue = async () => {
    asked++;
    await b.w.post("bug-tests", { type: "stop", id });
  };
  await b.next();
  assert.equal(asked, 1);
  assert.equal(b.w.state.started.length, 0);
  assert.equal(b.test().state.kind, "stopped");
  // Nothing works for it, so the page says so at once.
  assert.equal(stateOf(b), "waiting");
});

test("A test that waited longer than a plan starts first", async (t) => {
  const b = await tested(t);
  await b.w.limit({ type: "mac", running: 1 });
  const start = async (after: string, taskId?: string) => {
    const request = {
      ...{ ...b.w.approved(taskId ? { taskId } : {}), workflow: undefined },
    };
    await b.w.plan(after, request);
    b.w.end(after);
    await b.next();
    return request.requestId;
  };
  const isStarted = (id: string) =>
    b.w.state.started.some((s) => s.requestId === id);
  const first = await start("one");
  await b.next();
  assert.equal(isStarted(first), true);
  await b.begin({ pulls: 1 });
  await b.next();
  assert.ok(noteOf(b));
  const later = await start("two", "example/app#2");
  b.w.end(b.w.agent(first));
  b.w.pass(10);
  await b.next();
  assert.equal(isStarted(later), false);
  await b.next();
  assert.equal(b.launches().length, 1);
  assert.equal(isStarted(later), false);
});

test("Ducky remembers that a tool hides the project while a test needs it", async (t) => {
  const b = await begun(t);
  await b.next();
  const { id } = b.w.project;
  assert.equal(b.projects.problemSince(id, "paseo"), undefined);
  b.w.state.hiding = ["paseo"];
  await b.next();
  assert.ok(b.projects.problemSince(id, "paseo"));
});

test("A start that nobody confirmed keeps its place until the test gives it up", async (t) => {
  const b = await tested(t);
  await b.w.limit({ type: "mac", running: 1 });
  await b.begin({ pulls: 1 });
  b.w.state.answer = () => Promise.reject(Error("private"));
  await b.next();
  b.w.state.answer = undefined;
  assert.equal(stateOf(b), "working");
  // It can work, so the page does not say that the test waits.
  assert.equal(noteOf(b), undefined);
  const { requestId } = await b.w.plan("before");
  b.w.end("before");
  await b.next();
  await b.next();
  b.w.pass(30);
  const isStarted = () =>
    b.w.state.started.some((s) => s.requestId === requestId);
  // The plans come before the tests in each check.
  await b.w.observe();
  assert.equal(isStarted(), false);
  await b.next();
  await b.next();
  assert.equal(isStarted(), true);
});
