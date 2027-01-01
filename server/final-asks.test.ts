import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import {
  answer,
  ask,
  back,
  checkers,
  lastState,
  merge,
  mergeable,
  proof,
  pushes,
  reportOf,
  sendsReport,
  setMerger,
  verdictOf,
  written,
} from "./final.fixture.ts";
import { type ApprovedLaunch } from "../shared/schema/launch.ts";
import { author } from "../shared/schema/workflows.ts";
import {
  automatic,
  lead,
  uuid,
  world,
  type World,
} from "./workflows.fixture.ts";

// A final check of work that a reviewer read.
async function reviewed(
  t: TestContext,
  { settings, ...more }: Parameters<typeof written>[1] = {},
) {
  const w = await written(t, {
    ...more,
    settings: { review: [uuid(2)], ...settings },
  });
  await w.observe();
  const [{ requestId: reviewer }] = w.request.workflow!.review!;
  w.end(w.agent(reviewer));
  w.pass(3);
  await w.observe();
  assert.equal(checkers(w).length, 1, JSON.stringify((await w.run()).state));
  return Object.assign(w, { reviewer, before: w.state.started.length });
}

const last = (w: World) => w.state.started.at(-1)!;

const events = async (w: World) =>
  (await w.run()).checks!.map((c) => c.events.map((e) => e.kind));

test("A reviewer that is asked for a proof reports it, and another check decides", async (t) => {
  const w = await reviewed(t);
  await answer(w, { ...proof, reviewer: w.reviewer });
  await w.observe();
  assert.equal(w.state.started.length, w.before + 1);
  assert.equal(w.state.sent.length, 0);
  const { prompt, requestId } = last(w);
  assert.match(prompt, /asks for a proof\. Its reason:\n> Nobody measured/);
  assert.match(prompt, /Point 1:\n> The list opens in one second\./);
  assert.match(prompt, /Check only these points/);
  const { assignments } = await w.read();
  const record = assignments!.find((a) => a.requestId === requestId)!;
  assert.deepEqual([record.profile, record.botId], ["reviewer", uuid(2)]);
  assert.equal(record.revision, w.state.pull!.headRefOid);
  // Another agent can work in the worktree of the first review since.
  assert.ok(record.workspaceId!.endsWith(requestId));
  const said = reportOf(record.revision, {
    ...{
      findings: [],
      checked: [{ what: "Time", how: "curl", result: "1 s" }],
    },
  });
  assert.equal((await sendsReport(w, prompt, said)).status, 200);
  // It still works, so nothing follows yet.
  await w.observe();
  assert.equal(checkers(w).length, 1);
  w.end(w.agent(requestId));
  w.pass(3);
  await w.observe();
  await w.observe();
  assert.equal(checkers(w).length, 2);
  assert.deepEqual(await events(w), [["sent", "outdated"], []]);
  const { body } = await ask(w);
  const { report } = body.reports.at(-1);
  assert.deepEqual([report.checked, report.ofThisCommit], [said.checked, true]);
  const [earlier] = body.earlierAnswers;
  assert.deepEqual([earlier.answer, earlier.points], ["review", proof.points]);
  assert.equal(body.canAsk.left, 1);
  await answer(w, merge);
  await w.observe();
  assert.equal(w.state.merges.length, 1);
});

test("Without a report and without a commit, another check still decides", async (t) => {
  for (const status of ["done", "failed"] as const) {
    const w = await reviewed(t);
    await answer(w, { ...proof, reviewer: w.reviewer });
    await w.observe();
    w.end(w.agent(last(w).requestId), { status });
    w.pass(3);
    for (const _ of [1, 2, 3]) await w.observe();
    assert.equal(checkers(w).length, 2, JSON.stringify(await w.run()));
    assert.equal(w.state.started.length, w.before + 1);
    const { body } = await ask(w);
    assert.equal(body.reports.at(-1).report, "No report");
    t.mock.timers.reset();
  }
});

test("Without a reviewer, who fixes the findings gets the points, else the author", async (t) => {
  for (const fix of [uuid(3), author]) {
    const w = await reviewed(t, { settings: { fix } });
    await answer(w, proof);
    await w.observe();
    const { prompt } = fix === author ? w.state.sent.at(-1)! : last(w);
    assert.match(prompt, /Point 1:\n> The list opens in one second\./);
    assert.match(prompt, /If every point holds, change nothing and push noth/);
    // No commit comes, and that is no failure.
    const said = reportOf(w.state.pull!.headRefOid);
    assert.equal((await sendsReport(w, prompt, said)).status, 200);
    w.end(w.agent(fix === author ? w.request.requestId : last(w).requestId));
    w.pass(3);
    await w.observe();
    await w.observe();
    assert.equal(checkers(w).length, 2, JSON.stringify((await w.run()).state));
    t.mock.timers.reset();
  }
});

test("A commit that comes meanwhile ends the ask as a new commit", async (t) => {
  const w = await reviewed(t);
  await answer(w, { ...proof, reviewer: w.reviewer });
  await w.observe();
  pushes(w);
  await w.observe();
  assert.equal(checkers(w).length, 1);
  w.end(w.agent(last(w).requestId));
  await w.observe();
  await w.observe();
  assert.equal(checkers(w).length, 2);
  const [{ events }] = (await w.run()).checks!;
  assert.deepEqual(
    events.map((e) => [e.kind, "reported" in e]),
    [
      ["sent", false],
      ["outdated", false],
    ],
  );
});

test("The third ask is refused, and it counts apart from the work that goes back", async (t) => {
  const w = await reviewed(t);
  for (const _ of [1, 2]) {
    await answer(w, { ...proof, reviewer: w.reviewer });
    await w.observe();
    w.end(w.agent(last(w).requestId));
    w.pass(3);
    await w.observe();
    await w.observe();
  }
  assert.equal(checkers(w).length, 3);
  assert.equal((await ask(w)).body.canAsk, undefined);
  const third = await ask(w, verdictOf(w, proof));
  assert.equal(third.status, 409);
  assert.match(third.body.error, /already asked 2 times/);
  // It can still answer, and send the work back.
  await answer(w, back);
  await w.observe();
  assert.equal(w.state.sent.length, 1);
});

test("The work can go back twice also after two asks, and the owner decides after six checks", async (t) => {
  const w = await reviewed(t);
  const ends = async (id: string) => {
    w.end(id);
    w.pass(3);
    await w.observe();
    await w.observe();
  };
  for (const _ of [1, 2]) {
    await answer(w, back);
    await w.observe();
    pushes(w);
    await ends(w.agent(w.request.requestId));
  }
  for (const _ of [1, 2]) {
    await answer(w, { ...proof, reviewer: w.reviewer });
    await w.observe();
    assert.equal(await lastState(w), "sent");
    await ends(w.agent(last(w).requestId));
  }
  assert.equal(checkers(w).length, 5);
  await answer(w, back);
  await w.observe();
  assert.match(
    await lastState(w),
    /^asks: Ducky already sent this work back 2/,
  );
});

test("Nobody is asked for a proof after a failed CI", async (t) => {
  const w = await reviewed(t);
  w.pull({ ci: "failed" });
  assert.equal((await ask(w)).body.canAsk, undefined);
  for (const reviewer of [w.reviewer, undefined]) {
    const asked = await ask(w, verdictOf(w, { ...proof, reviewer }));
    assert.equal(asked.status, 409);
    assert.match(asked.body.error, /CI failed/);
  }
  assert.equal((await w.run()).checks![0].answer, undefined);
  // The other answers do not depend on it.
  assert.equal((await ask(w, verdictOf(w, back))).status, 200);
});

test("Only a reviewer of the workflow can be asked", async (t) => {
  const w = await reviewed(t);
  const { body, status } = await ask(
    w,
    verdictOf(w, { ...proof, reviewer: uuid(2) }),
  );
  assert.equal(status, 409);
  assert.match(body.error, /not in `canAsk`/);
  for (const points of [[], Array(9).fill("One."), ["x".repeat(301)]])
    assert.equal(
      (await ask(w, verdictOf(w, { ...proof, points }))).status,
      400,
    );
  // The same answer again is a success, and another one is not.
  const given = verdictOf(w, { ...proof, reviewer: w.reviewer });
  for (const wanted of [200, 200])
    assert.equal((await ask(w, given)).status, wanted);
  const other = { ...given, points: ["Another one."] };
  assert.equal((await ask(w, other)).status, 409);
  assert.equal((await ask(w, verdictOf(w, back))).status, 409);
});

// Two reviewers read the work, but the rule of the second one leaves it out.
async function skipping(t: TestContext) {
  const w = await world(t, {
    ...{ ...automatic, review: [uuid(2), uuid(5)], final: lead },
  });
  const rule = { type: "rule", sourceId: w.root, botId: uuid(5) };
  await w.post("workflows", { ...rule, rule: { lines: 500 } });
  const request = await w.launch();
  await w.observe();
  w.write(request);
  await w.observe();
  w.end(w.agent(request.requestId));
  w.openPull(request, mergeable);
  await w.observe();
  return { request, w };
}

// Every reviewer that started ends, then the check starts.
async function checkedBy(w: World, { workflow }: ApprovedLaunch) {
  for (const { requestId } of workflow!.review!)
    if (w.state.started.some((s) => s.requestId === requestId))
      w.end(w.agent(requestId));
  w.pass(3);
  await w.observe();
  await w.observe();
  assert.equal(checkers(w).length, 1, JSON.stringify(await w.run()));
}

test("A reviewer that its rule skipped can be asked", async (t) => {
  const { request, w } = await skipping(t);
  const [first, second] = request.workflow!.review!;
  await checkedBy(w, request);
  const { body } = await ask(w);
  const [skipped] = body.skippedReviewers;
  assert.equal(skipped.bot, "Bot 5");
  assert.match(skipped.why, /500/);
  assert.deepEqual(
    body.canAsk.reviewers.map((r: { id: string }) => r.id),
    [first.requestId, second.requestId],
  );
  const before = w.state.started.length;
  await answer(w, { ...proof, reviewer: second.requestId });
  await w.observe();
  assert.equal(w.state.started.length, before + 1);
  assert.match(last(w).prompt, /Point 1:/);
});

test("A restart after the ask was stored and before the start repeats nothing", async (t) => {
  const w = await reviewed(t);
  // Between the answer and the check of each minute, which this is about.
  w.byMinute();
  await w.limit({ type: "mac", running: 1 });
  await w.plan("earlier", {
    ...w.approved({ taskId: "example/app#2" }),
    workflow: undefined,
  });
  await answer(w, { ...proof, reviewer: w.reviewer });
  w.end("earlier");
  await w.observe();
  const before = w.state.started.length;
  const [{ events }] = (await w.run(w.request.requestId)).checks!;
  const [sent] = events;
  assert.ok(sent.kind === "sent");
  assert.ok(!w.state.started.some((s) => s.requestId === sent.requestId));
  await w.restart();
  await w.limit({ type: "mac", running: 3 });
  await w.observe();
  assert.equal(w.state.started.length, before + 1);
  assert.equal(last(w).requestId, sent.requestId);
  await w.restart();
  await w.observe();
  assert.equal(w.state.started.length, before + 1);
});

test("After Stop, or while a switch is off, nobody is asked", async (t) => {
  const brakes: Record<string, (w: World) => Promise<unknown>> = {
    stop: async (w) =>
      w.post("workflows", { type: "stop", id: (await w.run()).id }),
    switch: (w) =>
      w.post("workflows", {
        type: "save",
        workflow: { ...w.workflow, on: false },
      }),
  };
  for (const [name, brake] of Object.entries(brakes)) {
    const w = await reviewed(t);
    // Between the answer and the check of each minute, which this is about.
    w.byMinute();
    await answer(w, { ...proof, reviewer: w.reviewer });
    await brake(w);
    await w.observe();
    await w.observe();
    assert.equal(w.state.started.length, w.before, name);
    assert.equal(checkers(w).length, 1);
    t.mock.timers.reset();
  }
});

test("The key of the asked reviewer takes its report only", async (t) => {
  const w = await reviewed(t);
  await setMerger(w, "you");
  await answer(w, { ...proof, reviewer: w.reviewer });
  await w.observe();
  const { prompt, requestId } = last(w);
  const said = reportOf(w.state.pull!.headRefOid, { findings: 1 });
  w.end(w.agent(requestId));
  w.pass(3);
  assert.equal((await sendsReport(w, prompt, said)).status, 401);
});

test("What the owner writes after an ask goes to the author, and not to the reviewer", async (t) => {
  const w = await reviewed(t);
  await answer(w, { ...proof, reviewer: w.reviewer });
  w.state.accounts = false;
  await w.observe();
  assert.match(await lastState(w), /^asks: Ducky could not ask the reviewer/);
  w.state.accounts = true;
  const { id, checks } = await w.run();
  const check = checks![0].requestId;
  const text = "Leave it as it is.";
  const reply = { type: "reply", id, check, text };
  assert.equal((await w.post("workflows", reply)).status, 200);
  await w.observe();
  assert.equal(w.state.started.length, w.before);
  const { id: agent, prompt } = w.state.sent.at(-1)!;
  assert.equal(agent, w.agent(w.request.requestId));
  assert.match(prompt, /The owner says:\n> Leave it as it is\./);
  assert.doesNotMatch(prompt, /Point 1:/);
});

test("A reviewer that the owner started after its rule skipped it is not named as skipped", async (t) => {
  const { request, w } = await skipping(t);
  const { requestId } = request.workflow!.review![1];
  const anyway = { type: "review", id: request.requestId, requestId };
  assert.equal((await w.post("workflows", anyway)).status, 200);
  await w.observe();
  await checkedBy(w, request);
  assert.deepEqual((await ask(w)).body.skippedReviewers, []);
});
