import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { comparisonPath } from "../shared/bug-tests.ts";
import { reviewPath } from "../shared/local.ts";
import { type BugTest } from "../shared/schema/bug-tests.ts";
import { tested, type Tested } from "./bug-tests.fixture.ts";
import { found } from "./local.fixture.ts";
import { uuid } from "./workflows.fixture.ts";

const noteOf = ({ state }: BugTest) =>
  state.kind === "running" ? state.note : undefined;

const states = (b: Tested) => b.jobs().map((j) => j.state);

// The agent that works now answers, and ends.
async function answers(b: Tested) {
  const { requestId } = b.last();
  assert.equal((await b.review([found("The list is empty.")])).status, 200);
  b.w.end(b.w.agent(requestId));
}

test("A restart before, during and after a start starts no agent twice", async (t) => {
  const b = await tested(t);
  await b.begin({ pulls: 1 });
  await b.w.restart();
  assert.equal(b.launches().length, 0);
  // Ducky stopped after it chose the agent, and before its tool was asked.
  await b.w.restart(() =>
    b.store.change(b.test().id, (known) => ({
      ...known,
      cases: known.cases.map((one) => ({
        ...one,
        reviews: one.reviews.map((r) => ({
          ...r,
          ...{ state: "working", startedAt: new Date().toISOString() },
        })),
      })),
    })),
  );
  await b.next();
  assert.deepEqual(states(b), ["working", "waiting"]);
  assert.equal(b.launches().length, 1);
  await b.w.restart();
  await b.next();
  await b.next();
  assert.equal(b.launches().length, 1);
  await answers(b);
  await b.w.restart();
  await b.next();
  assert.equal(b.launches().length, 2);
  await b.next();
  assert.equal(b.launches().length, 2);
});

test("A start that nobody confirmed is not tried again", async (t) => {
  const b = await tested(t);
  await b.begin({ pulls: 1 });
  b.w.state.answer = () => Promise.reject(Error("private"));
  await b.next();
  // It can work, so nothing waits for another try.
  assert.deepEqual(states(b), ["working", "waiting"]);
  assert.equal(noteOf(b.test()), undefined);
  b.w.state.answer = undefined;
  b.w.state.agents = [];
  for (let i = 0; i < 12; i++) await b.next();
  assert.equal(b.launches().length, 1);
  const { cases, state } = b.test();
  assert.equal(state.kind, "done");
  assert.ok(cases[0].leftOut);
  assert.equal(cases[0].leftOut!.includes("private"), false);
});

test("One agent starts at each check, and the comparison comes first", async (t) => {
  const b = await tested(t);
  await b.begin({ change: b.change() });
  await b.next();
  await b.next();
  assert.deepEqual(states(b), [
    ...["working", "working", "waiting"],
    ...["waiting", "waiting", "waiting"],
  ]);
  for (const { id } of b.test().cases[0].reviews) {
    await b.review([found("The list is empty.")], id);
    b.w.end(b.w.agent(id));
  }
  await b.next();
  assert.deepEqual(states(b), [
    ...["sent", "sent", "working"],
    ...["waiting", "waiting", "waiting"],
  ]);
});

test("An agent that fails leaves its pull request out for both versions", async (t) => {
  const b = await tested(t);
  await b.begin({ change: b.change() });
  await b.next();
  b.w.end(b.w.agent(b.last().requestId));
  for (let i = 0; i < 10; i++) b.w.pass(1);
  await b.finish();
  const [first, second] = b.test().cases;
  assert.match(first.leftOut!, /without an answer/);
  assert.equal(first.reviews[1].state, "waiting");
  assert.equal(second.leftOut, undefined);
  const [{ result }] = (await b.show()).tests;
  assert.equal(result.bugs, 1);
  assert.deepEqual(
    result.leftOut.map((l) => l.pull),
    [first.pull],
  );
});

for (const tool of ["paseo", "orca"] as const)
  test(`A stop keeps what is compared, ends the keys and starts nothing, in ${tool}`, async (t) => {
    const b = await tested(t, { tool });
    const stopped: string[] = [];
    // Orca cannot stop an agent.
    const paseo = b.w.services.orchestrators.find((o) => o.id === "paseo")!;
    paseo.stop = async ({ id }) => {
      stopped.push(id);
      b.w.end(id);
    };
    await b.begin();
    await b.next();
    await answers(b);
    await b.next();
    const [{ pull }] = b.test().cases;
    await b.compare(b.rowsOf(pull));
    b.w.end(b.w.agent(b.last().requestId));
    await b.next();
    const { requestId } = b.last();
    const { id } = b.test();
    assert.equal(
      (await b.w.post("bug-tests", { type: "stop", id })).status,
      200,
    );
    assert.deepEqual(
      stopped,
      tool === "paseo" ? [b.w.agent(requestId)] : [],
      tool,
    );
    assert.equal((await b.show()).tests[0].working, 1);
    // Its answer comes too late.
    const late = await b.review([found("Late.")]);
    assert.equal(late.status, 401);
    assert.equal((await b.ask(reviewPath, b.key())).status, 401);
    assert.equal((await b.ask(comparisonPath, b.key())).status, 401);
    const before = b.launches().length;
    if (tool === "orca") {
      await b.next();
      assert.equal((await b.show()).tests[0].working, 1);
      b.w.end(b.w.agent(requestId));
    }
    b.w.pass(10);
    await b.next();
    await b.next();
    assert.equal(b.launches().length, before);
    const [shown] = (await b.show()).tests;
    assert.equal(shown.working, 0);
    assert.equal(shown.state.kind, "stopped");
    assert.deepEqual(
      [shown.result.bugs, shown.result.versions[0].found],
      [1, 1],
    );
    // A second click, and the next test.
    assert.equal(
      (await b.w.post("bug-tests", { type: "stop", id })).status,
      200,
    );
    assert.equal((await b.start()).status, 200);
  });

test("Without a place, a test waits and says why", async (t) => {
  const b = await tested(t);
  await b.w.limit({ type: "mac", running: 1 });
  await b.begin();
  await b.next();
  const { state } = b.test();
  const since = state.kind === "running" && state.queue!.since;
  await b.next();
  await b.next();
  assert.equal(b.launches().length, 1);
  assert.ok(noteOf(b.test()));
  const waits = b.test().state;
  assert.ok(waits.kind === "running" && waits.queue!.by === "mac");
  assert.equal(waits.queue!.since, since);
  await answers(b);
  await b.next();
  assert.equal(b.launches().length, 2);
  assert.equal(noteOf(b.test()), undefined);
});

test("An account that is almost used makes a test wait", async (t) => {
  const b = await tested(t);
  const quota = (used: number) => [
    {
      ...{ provider: "codex" as const, account: "codex" },
      at: new Date().toISOString(),
      windows: [
        {
          ...{ kind: "session" as const, used },
          resetsAt: new Date(Date.now() + 3_600_000).toISOString(),
        },
      ],
    },
  ];
  b.w.state.quotas.paseo = quota(97);
  b.w.pass(20);
  await b.w.observe();
  await b.begin();
  await b.next();
  assert.equal(b.launches().length, 0);
  assert.ok(noteOf(b.test()));
  b.w.pass(120);
  b.w.state.quotas.paseo = quota(5);
  await b.next();
  await b.next();
  assert.ok(b.launches().length > 0);
});

test("Work that waited longer than the next agent of a test starts first", async (t) => {
  const b = await tested(t);
  await b.w.limit({ type: "mac", running: 1 });
  await b.begin();
  await b.next();
  // It is ready now, and the test has the only place.
  const plan = await b.w.plan("before");
  b.w.end("before");
  await b.next();
  await b.next();
  const planned = () =>
    b.w.state.started.some((s) => s.requestId === plan.requestId);
  assert.equal(planned(), false);
  for (let i = 0; i < 6 && !planned(); i++) {
    const { requestId } = b.last();
    const isReview = b
      .test()
      .cases.some((c) => c.reviews.some((r) => r.id === requestId));
    if (b.jobs().some((j) => j.id === requestId && j.state === "working")) {
      if (isReview) await b.review([found("The list is empty.")]);
      else await b.compare(b.rowsOf(b.test().cases[0].pull));
      b.w.end(b.w.agent(requestId));
    }
    await b.next();
  }
  assert.equal(planned(), true);
  assert.ok(states(b).includes("waiting"));
});

test("A project that is gone and a bot that nobody has end a test", async (t) => {
  const b = await tested(t);
  await b.begin();
  await b.next();
  await answers(b);
  // The Assistant compares.
  const saved = await b.w.post("bots", {
    ...{ type: "delete", id: uuid(41) },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  await b.next();
  const { state } = b.test();
  assert.ok(state.kind === "stopped", JSON.stringify(state));
  assert.match(state.reason, /no Assistant/);
});
