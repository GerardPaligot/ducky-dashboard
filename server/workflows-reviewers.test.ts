import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { noRoom } from "../shared/plans.ts";
import { type ApprovedLaunch } from "../shared/schema/launch.ts";
import { type Workflow } from "../shared/schema/workflows.ts";
import { backUp, restore } from "./storage/backups.ts";
import {
  automatic,
  noteOf,
  reasonOf,
  review,
  thread,
  uuid,
  world,
  type World,
} from "./workflows.fixture.ts";
import { memory } from "./repositories.fixture.ts";

// Bot 2 and Bot 5 post on GitHub, and Bot 6 does not.
const team = (t: TestContext, ...bots: number[]) =>
  world(t, { ...automatic, review: bots.map(uuid) });

const reviewsOf = async (w: World, id?: string) =>
  (await w.run(id)).steps.flatMap((step) => step.review ?? []);

// The reviewers that were started, in their order.
const startedReviews = (w: World, { workflow }: ApprovedLaunch) =>
  w.state.started
    .map((s) => workflow!.review!.findIndex((r) => r.requestId === s.requestId))
    .filter((place) => place >= 0);

// The agent of another task takes one of the three places.
async function takePlace(w: World) {
  const other = await w.launch(w.approved({ taskId: "example/app#2" }));
  w.write(other);
  await w.observe();
  assert.equal(w.state.agents[0].id, w.agent(other.requestId));
  assert.equal(w.state.agents[0].status, "running");
  return other;
}

for (const tool of ["paseo", "orca"] as const)
  test(`Two reviewers in ${tool} work together, and the author gets their findings once`, async (t) => {
    const review2 = [uuid(2), uuid(5)];
    const w = await world(t, { ...automatic, review: review2 }, tool);
    const request = await w.reviewing();
    const { headRefOid } = w.state.pull!;
    const [, ...started] = w.state.started;
    for (const { prompt } of started) assert.ok(prompt.includes(headRefOid!));
    const places = w.state.agents.slice(1).map((a) => a.path);
    assert.equal(new Set(places).size, 2);
    for (const path of places) assert.equal(memory.id(path!).length, 40);
    assert.deepEqual(await reviewsOf(w), ["working", "working"]);

    w.state.threads = [thread(501)];
    w.end(review(request));
    w.pass(3);
    await w.observe();
    await w.observe();
    assert.equal(w.state.sent.length, 1);
    assert.deepEqual(await reviewsOf(w), ["done", "working"]);
    const first = (await w.read()).agents.find((a) => a.id === review(request));
    assert.equal(first!.progress!.kind, "followed");

    // The comments of the last one can come late.
    w.end(review(request, 1));
    await w.observe();
    assert.equal(w.state.sent.length, 1);
    w.state.threads.push(thread(502));
    w.pass(3);
    await w.observe();
    await w.observe();
    assert.equal(w.state.sent.length, 2);
    assert.match(w.state.sent[1].prompt, /501, 502/);
    assert.equal(await w.at(), "waiting fix");
    assert.deepEqual(await w.news(), []);

    w.end(w.agent(request.requestId));
    w.state.threads[0].resolved = true;
    w.pass(3);
    await w.observe();
    const { state } = await w.run();
    assert.ok(state.kind === "ready");
    assert.deepEqual([state.open, state.fixed], [1, true]);
    assert.deepEqual(await w.news(), ["workflow-ready"]);
  });

test("A reviewer without room starts later, on the same commit and before any fix of conflicts", async (t) => {
  const w = await world(t, {
    ...automatic,
    ...{ review: [2, 5, 6].map(uuid), conflicts: uuid(4) },
  });
  await takePlace(w);
  const request = await w.launch();
  w.write(request);
  await w.observe();
  w.end(w.agent(request.requestId));
  w.openPull(request, { conflicts: false });
  await w.observe();
  assert.deepEqual(startedReviews(w, request), [0, 1]);
  assert.equal(await noteOf(w), noRoom);
  const states = ["working", "working", "waiting"];
  assert.deepEqual(await reviewsOf(w, request.requestId), states);

  // A crash, then conflicts, come between.
  w.pull({ conflicts: true });
  await w.restart();
  await w.observe();
  assert.deepEqual(startedReviews(w, request), [0, 1]);
  w.end(review(request));
  await w.observe();
  assert.deepEqual(startedReviews(w, request), [0, 1, 2]);
  assert.match(
    w.state.started.at(-1)!.prompt,
    new RegExp(w.state.pull!.headRefOid!),
  );
  assert.equal(w.state.started.length, 5);
});

test("A reviewer that fails stops the workflow, and the other one goes on in silence", async (t) => {
  const w = await team(t, 2, 5, 6);
  await takePlace(w);
  const request = await w.launch();
  w.write(request);
  await w.observe();
  w.end(w.agent(request.requestId));
  w.openPull(request);
  await w.observe();
  assert.deepEqual(startedReviews(w, request), [0, 1]);
  const sent = w.state.sent.length;
  w.state.threads = [thread(501)];
  w.end(review(request, 1), { status: "failed" });
  await w.observe();
  assert.equal(await reasonOf(w), "Bot 5: The agent failed.");
  assert.deepEqual(await reviewsOf(w), ["working", "failed", "waiting"]);
  assert.deepEqual(await w.news(), ["workflow-stopped"]);
  w.end(review(request));
  w.pass(3);
  await w.observe();
  await w.observe();
  assert.deepEqual(await reviewsOf(w), ["done", "failed", "waiting"]);
  assert.deepEqual(startedReviews(w, request), [0, 1]);
  assert.equal(w.state.sent.length, sent);
  assert.deepEqual(await w.news(), ["workflow-stopped"]);
  // What the owner asks it later is other work, also when it fails.
  w.set(review(request), { status: "running" });
  await w.observe();
  w.end(review(request), { status: "failed" });
  await w.observe();
  assert.deepEqual(await w.news(), ["workflow-stopped", "agent-failed"]);
});

test("Reviewers whose end is not known ask for the owner once", async (t) => {
  const w = await team(t, 2, 5);
  const request = await w.reviewing();
  w.state.completed = Error("private");
  w.end(review(request));
  w.end(review(request, 1));
  w.pass(3);
  await w.observe();
  await w.observe();
  assert.match(await noteOf(w), /^Bot 2: Paseo cannot tell/);
  assert.deepEqual(await reviewsOf(w), ["unsure", "unsure"]);
  assert.deepEqual(await w.news(), ["agent-finished"]);
});

test("The owner stops the workflow while one reviewer works and another one waits", async (t) => {
  const w = await team(t, 2, 5, 6);
  await takePlace(w);
  const request = await w.launch();
  w.write(request);
  await w.observe();
  w.end(w.agent(request.requestId));
  w.openPull(request);
  await w.observe();
  const id = request.requestId;
  assert.equal((await w.post("workflows", { type: "stop", id })).status, 200);
  // This one is stopped by hand too.
  w.end(review(request));
  w.state.completed = false;
  w.pass(2);
  await w.observe();
  await w.observe();
  assert.deepEqual(startedReviews(w, request), [0, 1]);
  assert.deepEqual(await reviewsOf(w, id), ["failed", "working", "waiting"]);
});

for (const how of ["stop", "merge"])
  test(`Reviewers that go on after a ${how} by the owner are one notification`, async (t) => {
    const w = await team(t, 2, 5, 6);
    const request = await w.reviewing();
    const id = request.requestId;
    if (how === "stop") await w.post("workflows", { type: "stop", id });
    else w.state.pullState = "MERGED";
    await w.observe();
    assert.equal((await w.run()).dismissed, true);
    assert.equal(await w.at(), "stopped review");
    w.end(review(request), { status: "failed" });
    await w.observe();
    w.pass(3);
    await w.observe();
    assert.deepEqual(await w.news(), []);
    // A question cannot wait for the others.
    w.set(review(request, 1), { status: "waiting" });
    await w.observe();
    assert.deepEqual(await w.news(), ["agent-waiting"]);
    w.end(review(request, 1));
    w.end(review(request, 2));
    await w.observe();
    assert.deepEqual(await w.news(), ["agent-waiting", "agent-failed"]);
    w.pass(3);
    await w.restart();
    await w.observe();
    await w.observe();
    assert.deepEqual(await reviewsOf(w), ["failed", "done", "done"]);
    assert.deepEqual(await w.news(), ["agent-waiting", "agent-failed"]);
  });

test("A reviewer that disappears after a stop does not hide the end of the other one", async (t) => {
  const w = await team(t, 2, 5);
  const request = await w.reviewing();
  await w.post("workflows", { type: "stop", id: request.requestId });
  w.end(review(request));
  await w.observe();
  assert.deepEqual(await w.news(), []);
  w.pass(6);
  const gone = review(request, 1);
  w.state.agents = w.state.agents.filter((a) => a.id !== gone);
  await w.observe();
  await w.observe();
  assert.deepEqual(await reviewsOf(w), ["done", "failed"]);
  assert.deepEqual(await w.news(), ["agent-finished"]);
});

test("A stop by the owner between two starts is a stop of the reviews", async (t) => {
  const w = await team(t, 2, 5, 6);
  const request = await w.launch();
  const id = request.requestId;
  w.write(request);
  await w.observe();
  w.end(w.agent(id));
  w.openPull(request);
  // The second reviewer is already starting.
  w.state.answer = async () => {
    if (startedReviews(w, request).length < 2) return;
    w.state.answer = undefined;
    assert.equal((await w.post("workflows", { type: "stop", id })).status, 200);
  };
  await w.observe();
  await w.observe();
  assert.equal(await w.at(), "stopped review");
  assert.equal(await reasonOf(w), "You stopped it.");
  assert.deepEqual(startedReviews(w, request), [0, 1]);
  assert.deepEqual(await reviewsOf(w), ["working", "working", "waiting"]);
  w.end(review(request));
  await w.observe();
  assert.deepEqual(await w.news(), []);
  w.end(review(request, 1));
  await w.observe();
  assert.deepEqual(await w.news(), ["agent-finished"]);
});

test("A push between two starts, or after a crash there, stops at the review", async (t) => {
  for (const [crash, job] of [
    [false, "reviewer"],
    [true, "reviewer"],
    [false, "perf-reviewer"],
  ] as const) {
    const w = await team(t, 2, 5);
    w.bots.find((b) => b.id === uuid(5))!.job = job;
    await w.post("bots", { type: "save", bots: w.bots });
    const request = await w.launch();
    w.write(request);
    await w.observe();
    w.end(w.agent(request.requestId));
    w.openPull(request);
    const push = () => (w.state.pull!.headRefOid = "b".repeat(40));
    if (!crash) w.state.answer = async () => void push();
    await w.observe();
    if (crash) {
      w.sql(
        "UPDATE workflowRuns SET record=json_set(record,'$.state',json(?))",
        JSON.stringify({ kind: "waiting", step: "open" }),
      );
      push();
    }
    await w.observe();
    assert.equal(await w.at(), "stopped review");
    assert.match(await reasonOf(w), /^The pull request has new commits/);
    t.mock.timers.reset();
  }
});

test("A reviewer that cannot start stops the workflow and is named", async (t) => {
  const w = await team(t, 2, 5, 6);
  const request = await w.launch();
  w.sql(
    "UPDATE workflowRuns SET record=json_set(record,'$.next.review[1].account','gone')",
  );
  w.write(request);
  await w.observe();
  w.end(w.agent(request.requestId));
  w.openPull(request);
  await w.observe();
  await w.observe();
  assert.match(await reasonOf(w), /^Bot 5: .*account/);
  assert.deepEqual(startedReviews(w, request), [0]);
  assert.deepEqual(await reviewsOf(w), ["working", "failed", "waiting"]);
});

test("A new commit before the last review ends stops the workflow", async (t) => {
  const w = await team(t, 2, 5);
  const request = await w.reviewing();
  w.end(review(request));
  await w.observe();
  w.state.pull!.headRefOid = "b".repeat(40);
  await w.observe();
  assert.match(await reasonOf(w), /new commits since the review/);
  assert.equal(w.state.sent.length, 1);
});

test("A crash or a restored database starts no reviewer twice", async (t) => {
  const w = await team(t, 2, 5);
  const request = await w.launch();
  w.write(request);
  await w.observe();
  w.end(w.agent(request.requestId));
  w.openPull(request);
  backUp(w.dbPath, "before.sqlite");
  await w.observe();
  assert.deepEqual(startedReviews(w, request), [0, 1]);
  // What a process that is killed leaves behind: the state from before.
  w.sql(
    "UPDATE workflowRuns SET record=json_set(record,'$.state',json(?))",
    JSON.stringify({ kind: "waiting", step: "code" }),
  );
  await w.restart();
  await w.observe();
  await w.observe();
  assert.equal(await w.at(), "waiting review");
  assert.deepEqual(startedReviews(w, request), [0, 1]);

  await w.restart(() => {
    rmSync(w.dbPath);
    restore(w.dbPath, "before.sqlite");
  });
  await w.post("workflows", { type: "resume", id: request.requestId });
  await w.post("plans", { type: "pause", paused: false });
  await w.observe();
  await w.observe();
  assert.match(await reasonOf(w), /^Bot 2: .*already started/);
  assert.deepEqual(startedReviews(w, request), [0, 1]);
});

test("The review of a bot that does not post stays with its agent", async (t) => {
  const w = await team(t, 2, 6);
  const request = await w.reviewing();
  w.state.threads = [thread(501)];
  w.end(review(request));
  w.end(review(request, 1));
  w.pass(3);
  await w.observe();
  assert.equal(w.state.sent.length, 2);
  w.end(w.agent(request.requestId));
  w.state.threads[0].resolved = true;
  w.pass(3);
  await w.observe();
  const { state } = await w.run();
  assert.ok(state.kind === "ready");
  assert.equal(state.open, 0);
  assert.equal(
    state.note,
    "The review of Bot 6 is in the answer of its agent.",
  );
});

test("Only the reviewers that the owner kept for the task start", async (t) => {
  for (const kept of [[uuid(5)], []]) {
    const w = await team(t, 2, 5);
    const request = await w.launch(w.approved({}, kept));
    w.write(request);
    await w.observe();
    w.end(w.agent(request.requestId));
    w.openPull(request);
    await w.observe();
    await w.observe();
    assert.equal(w.state.started.length, 1 + kept.length);
    assert.equal(await w.at(), kept.length ? "waiting review" : "ready");
    t.mock.timers.reset();
  }
});

test("A reviewer that the workflow does not have is refused", async (t) => {
  const w = await team(t, 2);
  const good = w.approved();
  const [first] = good.workflow!.review!;
  const other = {
    ...{ ...first, requestId: crypto.randomUUID() },
    bot: { ...first.bot!, id: uuid(5) },
  };
  for (const reviewers of [[first, other], [other], [first, first]])
    assert.equal(
      (
        await w.post("launch", {
          ...good,
          workflow: { ...good.workflow, review: reviewers },
        })
      ).status,
      409,
    );
  assert.equal(w.state.started.length, 0);
});

test("A backup from before several reviewers can be restored, and its task goes on", async (t) => {
  const w = await world(t, automatic);
  const request = await w.reviewing();
  w.sql(
    "UPDATE workflows SET record=json_set(record,'$.review',json_extract(record,'$.review[0]'))",
  );
  w.sql(
    "UPDATE workflowRuns SET record=json_set(record,'$.next.review',json_extract(record,'$.next.review[0]'))",
  );
  backUp(w.dbPath, "older.sqlite");
  await w.restart(() => {
    restore(w.dbPath, "older.sqlite");
    // The release that wrote it cannot read a list.
    const db = new DatabaseSync(w.dbPath);
    const [row] = db
      .prepare(
        "SELECT json_type(record, '$.next.review') type FROM workflowRuns",
      )
      .all();
    db.close();
    assert.equal(row.type, "object");
  });
  assert.deepEqual((await w.read()).workflows!.saved[0].review, [uuid(2)]);
  await w.observe();
  assert.equal(w.state.started.length, 2);
  w.state.threads = [thread(501)];
  w.end(review(request));
  await w.observe();
  assert.equal(await w.at(), "waiting fix");
  assert.equal(w.state.sent.length, 2);
});

test("A trigger takes up to three reviewers, and a deleted one leaves the others", async (t) => {
  const w = await team(t, 2, 5, 6);
  const save = async (review: number[]) => {
    const workflow: Workflow = { ...w.workflow, review: review.map(uuid) };
    return (await w.post("workflows", { type: "save", workflow })).status;
  };
  assert.equal(await save([2, 2]), 400);
  assert.equal(await save([2, 5, 6, 7]), 400);
  assert.equal(await save([2, 3]), 409);
  const saved = async () => (await w.read()).workflows!.saved[0].review;
  assert.deepEqual(await saved(), [2, 5, 6].map(uuid));
  await w.post("bots", { type: "delete", id: uuid(5) });
  assert.deepEqual(await saved(), [2, 6].map(uuid));
});
