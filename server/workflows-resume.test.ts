import { test } from "node:test";
import assert from "node:assert/strict";
import { launchBranch, launchPrompt } from "../shared/launch.ts";
import {
  type ApprovedLaunch,
  type LaunchRequest,
} from "../shared/schema/launch.ts";
import { type ProfileId } from "../shared/schema/profiles.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { backUp, restore } from "./storage/backups.ts";
import {
  automatic,
  git,
  noteOf,
  reasonOf,
  review,
  thread,
  uuid,
  world,
  type World,
} from "./workflows.fixture.ts";

const resume = async (w: World, more: object = {}) => {
  const { id } = await w.run();
  return w.post("workflows", { type: "resume", id, ...more });
};

// What the owner starts from the pull request, without the workflow.
async function byHand(
  w: World,
  profile: ProfileId,
  orchestrator: OrchestratorId = w.tool,
) {
  const pull = w.state.pull!;
  const request: LaunchRequest = {
    ...{ requestId: crypto.randomUUID(), orchestrator },
    ...{ projectId: w.project.id, provider: "codex", account: "codex" },
    ...{ instructions: "", profile, prNumber: pull.number },
    revision: pull.headRefOid,
  };
  const prompt = launchPrompt(request, {
    ...{ agents: [], issues: [], errors: {}, tasks: [], prs: [pull] },
    projects: [w.project],
  });
  const answer = await w.post("launch", { ...request, prompt });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  return request;
}

// A workflow whose reviewer failed.
async function failedReview(w: World) {
  const request = await w.reviewing();
  w.end(review(request), { status: "failed" });
  await w.observe();
  assert.match(await reasonOf(w), /The agent failed/);
  return request;
}

const push = (w: World, { requestId }: ApprovedLaunch) => {
  const branch = launchBranch(requestId);
  const head = git(
    w.root,
    ...["commit-tree", branch + "^{tree}", "-p", branch, "-m", "More"],
  );
  w.state.pull = { ...w.state.pull!, headRefOid: head };
};

test("A workflow that stopped continues from its step, with what was approved", async (t) => {
  const w = await world(t, { ...automatic, fix: uuid(3) });
  const request = await w.reviewing();
  w.state.threads = [thread(501)];
  w.end(review(request));
  w.state.accounts = false;
  await w.observe();
  assert.match(await reasonOf(w), /account/);
  // The cause is still there.
  assert.equal((await resume(w)).status, 200);
  assert.match(await noteOf(w), /in less than a minute/);
  await w.observe();
  assert.match(await reasonOf(w), /account/);
  assert.equal(w.state.started.length, 2);
  // Another bot in the workflow of the project changes nothing for this task.
  w.state.accounts = true;
  await w.post("workflows", {
    type: "save",
    workflow: { ...w.workflow, fix: "author" },
  });
  assert.equal((await resume(w)).status, 200);
  await w.observe();
  assert.equal(await w.at(), "waiting fix");
  assert.equal(w.state.started.length, 3);
  const { fix } = request.workflow!;
  assert.equal(w.state.started[2].requestId, fix!.requestId);
  assert.match(w.state.started[2].prompt, /Be brief/);
  w.end(w.agent(fix!.requestId));
  w.state.threads = [thread(501, { resolved: true })];
  w.pass(3);
  await w.observe();
  assert.equal(await w.at(), "ready");
});

test("Two clicks resume a workflow once, and an old page cannot do it again", async (t) => {
  const w = await world(t, automatic);
  await failedReview(w);
  const { state } = await w.run();
  assert.ok(state.kind === "stopped");
  const answers = await Promise.all([
    resume(w, { at: state.at }),
    resume(w, { at: state.at }),
  ]);
  assert.deepEqual(
    answers.map((a) => a.status),
    [200, 200],
  );
  w.pass(1);
  await w.observe();
  // The step was already started, so it does not start again.
  assert.match(await reasonOf(w), /The agent failed/);
  assert.equal(w.state.started.length, 2);
  assert.equal((await resume(w, { at: state.at })).status, 409);
  assert.match(await reasonOf(w), /The agent failed/);
});

for (const job of ["reviewer", "perf-reviewer"] as const)
  test(`Resume uses the review that the owner started since, as ${job}`, async (t) => {
    const w = await world(t, automatic);
    const request = await failedReview(w);
    w.pass(1);
    const own = await byHand(w, job);
    assert.equal((await resume(w)).status, 200);
    await w.observe();
    assert.equal(await w.at(), "waiting review");
    w.state.threads = [thread(501)];
    w.end(w.agent(own.requestId));
    await w.observe();
    // Its findings go to the author, as approved.
    assert.equal(await w.at(), "waiting fix");
    assert.equal(w.state.started.length, 3);
    assert.equal(w.state.sent.length, 2);
    assert.match(w.state.sent[1].prompt, /501/);
    // The task is ready only after that fix.
    await w.observe();
    assert.equal(await w.at(), "waiting fix");
    w.state.threads = [thread(501, { resolved: true })];
    w.end(w.agent(request.requestId));
    w.pass(3);
    await w.observe();
    const { state } = await w.run();
    assert.ok(state.kind === "ready", JSON.stringify(state));
    assert.deepEqual([state.open, state.fixed], [0, true]);
    assert.equal(w.state.sent.length, 2);
  });

test("Resume says what it cannot read in the review of the owner", async (t) => {
  const w = await world(t, automatic);
  const request = await failedReview(w);
  w.pass(1);
  const own = await byHand(w, "reviewer");
  w.end(w.agent(own.requestId));
  // The owner can archive it.
  w.state.agents = w.state.agents.filter(
    (a) => a.id !== w.agent(own.requestId),
  );
  w.pass(6);
  await resume(w);
  await w.observe();
  const { state } = await w.run();
  assert.ok(state.kind === "ready");
  assert.equal(state.open, undefined);
  assert.match(state.note ?? "", /Read the answer of its agent/);
  assert.equal(w.state.started.length, 3);
  assert.ok(request);
});

test("A review of the owner that is too old stops the workflow with its reason", async (t) => {
  const w = await world(t, automatic);
  const request = await failedReview(w);
  w.pass(1);
  const own = await byHand(w, "reviewer");
  w.end(w.agent(own.requestId));
  push(w, request);
  await resume(w);
  await w.observe();
  assert.match(await reasonOf(w), /new commits since the review started/);
  assert.equal(w.state.started.length, 3);
});

test("Resume uses the fix that the owner started since, and starts no other", async (t) => {
  const w = await world(t, { ...automatic, fix: uuid(3) });
  const request = await w.reviewing();
  w.state.threads = [thread(501), thread(502)];
  w.end(review(request));
  w.state.accounts = false;
  await w.observe();
  assert.match(await reasonOf(w), /account/);
  w.state.accounts = true;
  w.pass(1);
  const own = await byHand(w, "review-fixer");
  await resume(w);
  await w.observe();
  assert.equal(await w.at(), "waiting fix");
  w.state.threads = [thread(501, { resolved: true }), thread(502)];
  push(w, request);
  w.end(w.agent(own.requestId));
  w.pass(3);
  await w.observe();
  const { state } = await w.run();
  assert.ok(state.kind === "ready", JSON.stringify(state));
  assert.deepEqual([state.open, state.fixed], [1, true]);
  assert.equal(w.state.started.length, 3);
  assert.equal(w.state.sent.length, 1);
});

test("Resume finds the pull request that the owner opened for a failed author", async (t) => {
  const w = await world(t, automatic);
  const request = await w.launch();
  w.write(request);
  w.set(w.agent(request.requestId), { status: "failed" });
  await w.observe();
  assert.match(await reasonOf(w), /The agent failed/);
  await resume(w);
  await w.observe();
  assert.match(await reasonOf(w), /The agent failed/);
  w.openPull(request);
  await resume(w);
  await w.observe();
  assert.equal(await w.at(), "waiting review");
  assert.equal(w.state.sent.length, 0);
  assert.equal(w.state.started.length, 2);
});

test("Resume goes on after the owner solved the conflicts, within the same limit", async (t) => {
  const w = await world(t, { ...automatic, conflicts: uuid(4) });
  const conflict = { conflicts: true, baseRefOid: "b".repeat(40) };
  const request = await w.launch();
  w.write(request);
  await w.observe();
  w.end(w.agent(request.requestId));
  w.openPull(request, { ...conflict, intoDefault: true });
  await w.observe();
  assert.equal(await w.at(), "waiting conflicts");
  const [first] = request.workflow!.conflicts!.requestIds;
  w.end(w.agent(first), { status: "failed" });
  await w.observe();
  assert.match(await reasonOf(w), /The agent failed/);
  w.pass(1);
  const own = await byHand(w, "conflict-fixer");
  await resume(w);
  await w.observe();
  assert.match(await noteOf(w), /The agent that you asked/);
  assert.equal(w.state.started.length, 3);
  // GitHub can decide again at any time, and the agent can push in parts.
  w.state.pull = { ...w.state.pull!, conflicts: undefined };
  await w.observe();
  assert.equal(await w.at(), "waiting conflicts");
  push(w, request);
  w.state.pull = { ...w.state.pull!, conflicts: true };
  await w.observe();
  assert.match(await noteOf(w), /The agent that you asked/);
  push(w, request);
  w.state.pull = { ...w.state.pull!, conflicts: false };
  w.end(w.agent(own.requestId));
  w.pass(3);
  await w.observe();
  assert.equal(await w.at(), "waiting review");
  assert.equal(w.state.started.length, 4);
  const { conflicts } = await w.run();
  assert.deepEqual(conflicts!.requestIds, [first]);
});

test("Resume keeps the pause and the 14 days", async (t) => {
  const w = await world(t, { ...automatic, fix: uuid(3) });
  const request = await w.reviewing();
  w.state.threads = [thread(501)];
  w.end(review(request));
  w.state.accounts = false;
  await w.observe();
  w.state.accounts = true;
  await w.post("plans", { type: "pause", paused: true });
  await resume(w);
  await w.observe();
  assert.match(await noteOf(w), /paused/);
  assert.equal(w.state.started.length, 2);
  w.pass(15 * 24 * 60);
  await w.observe();
  assert.match(await reasonOf(w), /14 days/);
  await resume(w);
  await w.observe();
  assert.match(await reasonOf(w), /14 days/);
  assert.equal(w.state.started.length, 2);
});

test("Resume waits while three agents work", async (t) => {
  const w = await world(t, { ...automatic, fix: uuid(3) });
  const request = await w.reviewing();
  w.state.threads = [thread(501)];
  w.end(review(request));
  w.state.accounts = false;
  await w.observe();
  const { id } = await w.run();
  assert.match(await reasonOf(w, id), /account/);
  w.state.accounts = true;
  // Each of them opens its pull request.
  const others = [];
  for (const n of [2, 3, 4]) {
    const other = await w.launch(w.approved({ taskId: "example/app#" + n }));
    w.write(other);
    others.push(other);
  }
  await w.observe();
  const { length } = w.state.started;
  await w.post("workflows", { type: "resume", id });
  await w.observe();
  const { state } = await w.run(id);
  assert.ok(state.kind === "waiting", JSON.stringify(state));
  assert.match(state.note!, /3 agents that Ducky started/);
  assert.equal(w.state.started.length, length);
  w.end(w.agent(others[0].requestId));
  w.pass(3);
  await w.observe();
  await w.observe();
  assert.equal(w.state.started.length, length + 1);
});

test("A project that is removed stops its workflow, which can continue once it is back", async (t) => {
  const w = await world(t, automatic);
  const request = await w.launch();
  await w.post("projects/remove", { sourceId: w.root });
  await w.observe();
  await w.post("projects", { sourceId: w.root });
  assert.match(await reasonOf(w), /not in Ducky any more/);
  await resume(w);
  w.write(request);
  await w.observe();
  assert.equal(await w.at(), "waiting open");
  assert.equal(w.state.sent.length, 1);
});

test("Nothing brings back a workflow that ended", async (t) => {
  const refused = async (w: World, id: string) => {
    const answer = await w.post("workflows", { type: "resume", id });
    assert.equal(answer.status, 409);
    assert.match(answer.body.error, /cannot continue/);
    await w.observe();
    assert.notEqual((await w.run(id))?.state.kind, "waiting");
  };
  for (const end of ["stop", "dismiss", "replace", "close", "merge"]) {
    const w = await world(t, automatic);
    const { requestId: id } = await failedReview(w);
    if (end === "stop") {
      await resume(w);
      await w.post("workflows", { type: "stop", id });
    }
    if (end === "dismiss") await w.post("workflows", { type: "dismiss", id });
    if (end === "replace") await w.launch();
    if (end === "close" || end === "merge") {
      w.state.pullState = end === "close" ? "CLOSED" : "MERGED";
      await w.observe();
    }
    await refused(w, id);
    if (end === "close") {
      // Opened again, it has something to continue.
      w.state.pullState = "OPEN";
      await w.observe();
      assert.equal((await resume(w)).status, 200);
    }
    t.mock.timers.reset();
  }
});

test("After a restore, Resume repeats no message to the author", async (t) => {
  const w = await world(t, automatic);
  const request = await w.reviewing();
  w.state.threads = [thread(501)];
  const [author] = w.state.agents.splice(0, 1);
  w.end(review(request));
  await w.observe();
  assert.match(await reasonOf(w), /no longer in Paseo/);
  await backUp(w.dbPath, "copy.sqlite");
  w.state.agents.push(author);
  await resume(w);
  await w.observe();
  assert.equal(w.state.sent.length, 2);
  await w.restart(() => void restore(w.dbPath, "copy.sqlite"));
  await w.post("plans", { type: "pause", paused: false });
  w.end(w.agent(request.requestId));
  await resume(w);
  w.pass(3);
  await w.observe();
  assert.equal(w.state.sent.length, 2);
  assert.equal(await w.at(), "ready");
});

test("A tool that hides the review of the owner needs the owner in the end", async (t) => {
  const w = await world(t, automatic);
  await failedReview(w);
  w.pass(1);
  await byHand(w, "reviewer", "orca");
  await resume(w);
  await w.observe();
  assert.equal(await w.at(), "waiting review");
  const kind = async () => {
    await w.observe();
    const { state } = await w.run();
    return state.kind === "waiting" && state.project;
  };
  w.state.hiding = ["orca"];
  assert.equal(await kind(), "checking");
  w.pass(6);
  assert.equal(await kind(), "missing");
  assert.equal((await w.news()).at(-1), "project-missing");
  w.state.hiding = [];
  assert.equal(await kind(), undefined);
});

test("A tool that hides the fix of the owner needs the owner in the end", async (t) => {
  const w = await world(t, { ...automatic, conflicts: uuid(4) });
  const request = await w.launch();
  w.write(request);
  await w.observe();
  w.end(w.agent(request.requestId));
  w.openPull(request, {
    ...{ conflicts: true, baseRefOid: "b".repeat(40), intoDefault: true },
  });
  await w.observe();
  const [first] = request.workflow!.conflicts!.requestIds;
  w.end(w.agent(first), { status: "failed" });
  await w.observe();
  assert.match(await reasonOf(w), /The agent failed/);
  w.pass(1);
  await byHand(w, "conflict-fixer", "orca");
  await resume(w);
  await w.observe();
  assert.match(await noteOf(w), /The agent that you asked/);
  w.state.hiding = ["orca"];
  await w.observe();
  w.pass(6);
  await w.observe();
  assert.match(await noteOf(w), /Orca does not list this project/);
  assert.equal((await w.news()).at(-1), "project-missing");
  assert.equal(w.state.started.length, 3);
});

test("Resume reads the text of the owner's review, at the commit of that review", async (t) => {
  const w = await world(t, automatic);
  const request = await failedReview(w);
  w.pass(1);
  push(w, request);
  const own = await byHand(w, "reviewer");
  w.state.inText = [own.revision!];
  w.end(w.agent(own.requestId));
  await resume(w);
  w.pass(3);
  await w.observe();
  const { state } = await w.run();
  assert.ok(state.kind === "ready", JSON.stringify(state));
  assert.equal(state.open, undefined);
  assert.match(state.note ?? "", /findings in its text/);
});

test("A resumed workflow that ends at its first check is news again", async (t) => {
  const w = await world(t, automatic);
  const request = await failedReview(w);
  assert.deepEqual(await w.news(), ["workflow-stopped"]);
  w.pass(1);
  await resume(w);
  await w.observe();
  assert.match(await reasonOf(w), /The agent failed/);
  assert.deepEqual(await w.news(), ["workflow-stopped", "workflow-stopped"]);
  // Nothing new happened since, also for a restart.
  w.pass(1);
  await w.restart();
  await w.observe();
  assert.equal((await w.news()).length, 2);
  w.set(review(request), { status: "done" });
  w.pass(3);
  await resume(w);
  await w.observe();
  assert.equal(await w.at(), "ready");
  assert.deepEqual((await w.news()).slice(2), ["workflow-ready"]);
});

const team = { ...automatic, review: [2, 5, 6].map(uuid) };

const reviewsOf = async (w: World) =>
  (await w.run()).steps.flatMap((step) => step.review ?? []);

const account = (w: World, value: string) =>
  w.sql(
    "UPDATE workflowRuns SET record=json_set(record,'$.next.review[1].account',?)",
    value,
  );

// The first reviewer works, the second one could not start and the third one waits.
async function missingReviewer(w: World) {
  const request = await w.launch();
  account(w, "gone");
  w.write(request);
  await w.observe();
  w.end(w.agent(request.requestId));
  w.openPull(request);
  await w.observe();
  assert.match(await reasonOf(w), /^Bot 5: .*account/);
  assert.deepEqual(await reviewsOf(w), ["working", "failed", "waiting"]);
  return request;
}

test("Resume starts only the reviewers that did not start, and sends the findings once", async (t) => {
  const w = await world(t, team);
  const request = await missingReviewer(w);
  w.state.threads = [thread(501)];
  w.end(review(request));
  w.pass(3);
  await w.observe();
  account(w, "codex");
  await resume(w);
  await w.observe();
  assert.deepEqual(await reviewsOf(w), ["done", "working", "working"]);
  assert.deepEqual(
    w.state.started.slice(1).map((s) => s.requestId),
    request.workflow!.review!.map((r) => r.requestId),
  );
  assert.equal(w.state.sent.length, 1);
  w.state.threads.push(thread(502));
  w.end(review(request, 1));
  w.end(review(request, 2));
  w.pass(3);
  await w.observe();
  assert.equal(await w.at(), "waiting fix");
  assert.equal(w.state.sent.length, 2);
  assert.match(w.state.sent[1].prompt, /501, 502/);
  assert.deepEqual(await w.news(), ["workflow-stopped"]);
});

for (const last of ["reviewer", "review of the owner"])
  test(`Reviews of the owner replace the missing reviewers, and a ${last} that ends last is waited for`, async (t) => {
    const w = await world(t, team);
    const request = await missingReviewer(w);
    w.pass(1);
    const first = await byHand(w, "reviewer");
    w.pass(1);
    const second = await byHand(w, "reviewer");
    await resume(w);
    const { length } = w.state.started;
    w.state.threads = [thread(501)];
    const slow = [review(request), w.agent(first.requestId)];
    if (last === "reviewer") slow.reverse();
    for (const id of [w.agent(second.requestId), ...slow]) {
      await w.observe();
      assert.equal(await w.at(), "waiting review");
      assert.equal(w.state.sent.length, 1);
      w.end(id);
      w.pass(3);
    }
    await w.observe();
    assert.equal(await w.at(), "waiting fix");
    assert.equal(w.state.sent.length, 2);
    assert.equal(w.state.started.length, length);
  });

test("A review of the owner on a new commit replaces the reviewers of the older one", async (t) => {
  const w = await world(t, team);
  const request = await missingReviewer(w);
  w.end(review(request));
  w.pass(1);
  push(w, request);
  const own = await byHand(w, "reviewer");
  await resume(w);
  await w.observe();
  assert.equal(await w.at(), "waiting review");
  w.end(w.agent(own.requestId), { status: "failed" });
  await w.observe();
  assert.match(await reasonOf(w), /^The review that you started: The agent/);
  w.end(w.agent(own.requestId));
  w.pass(3);
  await resume(w);
  await w.observe();
  assert.equal(await w.at(), "ready");
  // The author, one reviewer and the review of the owner.
  assert.equal(w.state.started.length, 3);
});

for (const stopped of [false, true])
  test(`A reviewer whose tool hides the project did not fail, in a workflow that ${stopped ? "stopped" : "goes on"}`, async (t) => {
    const w = await world(t, { ...automatic, review: [2, 5].map(uuid) });
    w.bots.find((b) => b.id === uuid(5))!.settings.orchestrator = "orca";
    await w.post("bots", { type: "save", bots: w.bots });
    const request = await w.reviewing();
    if (stopped) {
      w.end(review(request), { status: "failed" });
      await w.observe();
    }
    w.state.hiding = ["orca"];
    w.pass(6);
    await w.observe();
    const first = stopped ? "failed" : "working";
    assert.deepEqual(await reviewsOf(w), [first, "working"]);
    w.state.hiding = [];
    w.end(review(request, 1));
    w.pass(3);
    await w.observe();
    assert.deepEqual(await reviewsOf(w), [first, "done"]);
  });
