import "../testing/setup.ts";
import { after, leadWorld, step, task } from "./roadmaps.fixture.ts";
import { type LeadWorld } from "./roadmaps.fixture.ts";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { setPlace } from "./local.fixture.ts";
import { lead, uuid } from "./workflows.fixture.ts";

// What a step says beside its state.
const why = async (l: LeadWorld, n: number) => JSON.stringify(await l.step(n));

// Runs once, while Ducky waits for the task tracker.
function duringRead(l: LeadWorld, act: () => Promise<unknown>) {
  const { services } = l.w;
  const { readTaskDetail } = services;
  services.readTaskDetail = async (...asked) => {
    services.readTaskDetail = readTaskDetail;
    await act();
    return readTaskDetail(...asked);
  };
}

const stop = async (l: LeadWorld) => {
  const { id } = (await l.approved())!;
  assert.equal((await l.send({ type: "stop", id })).status, 200);
};

for (const [name, spoil] of Object.entries({
  failed: (l: LeadWorld, id: string) => l.w.end(id, { status: "failed" }),
  "was stopped": (l: LeadWorld, id: string) => {
    l.w.end(id);
    l.w.state.completed = false;
  },
  "is gone": (l: LeadWorld, id: string) => {
    const { agents } = l.w.state;
    agents.splice(
      agents.findIndex((a) => a.id === id),
      1,
    );
  },
}))
  test(`A step that waits for an agent that ${name} never waits without a way out`, async (t) => {
    const l = await leadWorld(t);
    await l.run([step(1), step(2, { after: after(["step-1", "finished"]) })]);
    const pull = await l.openPull(1);
    spoil(l, l.w.agent((await l.step(1)).launchId));
    l.w.pass(10);
    await l.look();
    assert.equal(await l.states(), "1 held, 2 waiting", await why(l, 1));
    // The merge ends the first step, however its agent ended.
    l.w.state.completed = true;
    l.merge(pull);
    await l.look();
    assert.equal(await l.states(), "1 done, 2 working");
  });

for (const confirmed of [true, false])
  test(`A start that is ${confirmed ? "" : "not "}confirmed after a stop is still on the card`, async (t) => {
    const l = await leadWorld(t);
    const { state } = l.w;
    await l.propose([step(1)]);
    await l.approve();
    state.answer = async () => {
      state.answer = undefined;
      await stop(l);
      if (!confirmed) throw Error("private");
    };
    await l.look();
    assert.equal((await l.approved())!.state.kind, "stopped");
    assert.equal(await l.states(), confirmed ? "1 working" : "1 unconfirmed");
    assert.equal(l.started().length, 1);
    if (confirmed) return;
    assert.match(
      (await l.problems([step(1)]))[0],
      /does not know if an earlier step started an agent/,
    );
    // The owner looked at it.
    const { id } = (await l.approved())!;
    await l.send({ type: "dismiss", id });
    assert.equal((await l.propose([step(1)])).status, 200);
  });

test("A stop during the approval of a new version is never lost", async (t) => {
  const l = await leadWorld(t);
  await l.run([step(1), step(2, { after: after("step-1") })]);
  await l.propose([step(3)]);
  duringRead(l, () => stop(l));
  const answer = await l.approve();
  assert.equal(answer.status, 409);
  assert.match(answer.body.error, /was stopped meanwhile/);
  await l.look();
  assert.equal((await l.approved())!.state.kind, "stopped");
  assert.equal(l.started().length, 1);
  // The owner now knows.
  assert.equal((await l.approve()).status, 200);
});

test("Without a step that the owner left out, the next one waits for what it waited for", async (t) => {
  const l = await leadWorld(t);
  await l.run([
    step(1),
    step(2, { after: after("step-1") }),
    step(3, { after: after("step-2") }),
  ]);
  const { id } = (await l.approved())!;
  // It waited too long.
  l.w.pass(15 * 24 * 60);
  await l.look();
  assert.equal(await l.states(), "1 working, 2 stopped, 3 stopped");
  const { launchId } = await l.step(2);
  await l.send({ type: "leave", id, launchId });
  await l.send({
    ...{ type: "retry", id, launchId: (await l.step(3)).launchId },
  });
  await l.look();
  assert.equal(await l.states(), "1 working, 2 left, 3 waiting");
  // The card says what it waits for now.
  assert.deepEqual((await l.step(3)).after, after("step-1"));
  await l.finish(1);
  assert.equal(await l.states(), "1 done, 2 left, 3 working");
});

test("A project that its tool hides for a while keeps its plan waiting", async (t) => {
  const l = await leadWorld(t);
  await l.run([step(1), step(2, { after: after("step-1") })]);
  l.w.state.hiding = ["paseo", "orca"];
  await l.look();
  l.w.pass(6);
  await l.look();
  l.w.state.hiding = [];
  await l.finish(1);
  assert.equal(await l.states(), "1 done, 2 working");
});

test("A step does not join an agent that the owner started on its task", async (t) => {
  const l = await leadWorld(t);
  await l.run([step(1), step(2, { after: after("step-1") })]);
  const mine = await l.busy(2);
  await l.finish(1);
  assert.equal((await l.step(2)).state.kind, "stopped");
  assert.match(await why(l, 2), /An agent already works on this task/);
  l.w.end(l.w.agent(mine.requestId));
  l.w.pass(10);
  const { id } = (await l.approved())!;
  const { launchId } = await l.step(2);
  assert.equal((await l.send({ type: "retry", id, launchId })).status, 200);
  await l.look();
  assert.equal((await l.step(2)).state.kind, "working");
});

test("A second pull request from the branch of a step counts", async (t) => {
  const l = await leadWorld(t);
  await l.run([step(1), step(2, { after: after("step-1") })]);
  await l.write(1);
  const first = await l.openPull(1);
  await l.look();
  first.state = "CLOSED";
  await l.look();
  assert.equal((await l.step(1)).state.kind, "held");
  l.merge(await l.openPull(1, { number: 90 }));
  await l.look();
  assert.equal(await l.states(), "1 done, 2 working");
  assert.equal((await l.step(1)).pull!.number, 90);
});

test("Try again starts nothing for work that is there in the meantime", async (t) => {
  const l = await leadWorld(t);
  await l.run([step(1)]);
  const { launchId } = await l.step(1);
  l.w.end(l.w.agent(launchId), { status: "failed" });
  await l.look();
  assert.equal(await l.states(), "1 held");
  const { id } = (await l.approved())!;
  const retry = () => l.send({ type: "retry", id, launchId });
  l.w.state.githubDown = true;
  l.merge(await l.openPull(1));
  l.w.state.githubDown = false;
  assert.equal((await retry()).status, 409);
  await l.look();
  assert.equal(await l.states(), "1 done");
  assert.equal(l.started().length, 1);
});

test("The message does not go out after a stop", async (t) => {
  const l = await leadWorld(t);
  l.w.write(await l.busy(4));
  await l.look();
  const agentId = l.w.agent(l.started()[0]);
  const message = { agentId, text: "Add a test.", reason: "It has none." };
  await l.propose([step(1)], { message });
  const { id, version } = (await l.proposed())!;
  const { services, state } = l.w;
  const { readTaskDetail } = services;
  let stopped = false;
  services.readTaskDetail = async (...asked) => {
    // The first read after the approval is the one for the message.
    if (!stopped && (await l.approved())?.state.kind === "running") {
      stopped = true;
      await stop(l);
    }
    return readTaskDetail(...asked);
  };
  await l.send({ type: "approve", id, version });
  assert.ok(stopped);
  assert.equal(state.sent.length, 0);
  const sent = (await l.approved())!.message!.state;
  assert.deepEqual(sent, {
    kind: "failed",
    reason: "The plan was stopped before Ducky could send it.",
  });
});

test("An edit of a step still says that its task changed", async (t) => {
  const l = await leadWorld(t);
  await l.propose([step(1)]);
  Object.assign(l.tasks.get(task(1))!, { digest: "second", title: "Other" });
  const { id, version, steps } = (await l.proposed())!;
  const [{ key, botId }] = steps;
  const { status } = await l.send({
    ...{ type: "edit", id, version, message: true },
    steps: [{ key, botId, direction: "Keep it small.", after: [] }],
  });
  assert.equal(status, 200);
  const [now] = (await l.proposed())!.steps;
  assert.deepEqual([now.title, now.changes], ["Other", ["Its task changed."]]);
});

test("A plan of a removed project keeps no place", async (t) => {
  const l = await leadWorld(t);
  await l.run([step(1), step(2, { after: after("step-1") })]);
  await l.ok("projects/remove", { sourceId: l.w.root });
  await l.look();
  const { openStores } = await import("./storage/index.ts");
  const stores = openStores(l.w.dbPath);
  const { createStarts } = await import("./starts.ts");
  assert.deepEqual(createStarts(stores).list(), []);
  assert.equal(stores.roadmaps.list()[0].state.kind, "stopped");
});

test("A new version does not repeat the news about a step that still needs the owner", async (t) => {
  const l = await leadWorld(t);
  await l.run([step(1), step(2, { after: after("step-1") })]);
  l.w.end(l.w.agent((await l.step(1)).launchId), { status: "failed" });
  await l.look();
  await l.propose([step(3)]);
  assert.equal((await l.approve()).status, 200);
  await l.look();
  const news = await l.w.news();
  assert.equal(news.filter((k) => k === "roadmap-attention").length, 1);
});

test("A new version cannot give a task to a second agent when its step starts meanwhile", async (t) => {
  const l = await leadWorld(t);
  await l.run([step(1), step(2, { after: after("step-1") })]);
  const other = step(2, { key: "other", after: after("step-1") });
  assert.equal((await l.propose([other])).status, 200);
  await l.finish(1);
  assert.equal(await l.states(), "1 done, 2 working");
  // The first answer shows the new version. The second click is for that one.
  assert.equal((await l.approve()).status, 409);
  assert.match(
    (await l.proposed())!.steps[0].problem!,
    /“step-2” already writes the code of this task/,
  );
  assert.equal((await l.approve()).status, 409);
  await l.look();
  assert.equal(l.started().length, 2);
});

test("A new version keeps a step that the owner tried again", async (t) => {
  const l = await leadWorld(t);
  await l.run([step(1), step(2, { after: after("step-1") })]);
  const { launchId } = await l.step(1);
  l.w.end(l.w.agent(launchId), { status: "failed" });
  await l.look();
  assert.equal(await l.states(), "1 held, 2 waiting");
  await l.propose([step(3, { after: after("step-1") })]);
  const { id } = (await l.approved())!;
  assert.equal((await l.send({ type: "retry", id, launchId })).status, 200);
  assert.equal(await l.states(), "1 waiting, 2 waiting");
  assert.equal((await l.approve()).status, 409);
  const answer = await l.approve();
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.equal(await l.states(), "1 waiting, 3 waiting");
  await l.look();
  assert.equal(await l.states(), "1 working, 3 waiting");
});

test("A step that was tried again does not come back after a stop", async (t) => {
  const l = await leadWorld(t);
  await l.run([step(1)]);
  const { launchId } = await l.step(1);
  l.w.end(l.w.agent(launchId), { status: "failed" });
  await l.look();
  const { id } = (await l.approved())!;
  await l.send({ type: "retry", id, launchId });
  await l.propose([step(3)]);
  await stop(l);
  await l.approve();
  assert.equal((await l.approve()).status, 200);
  await l.look();
  assert.equal(await l.states(), "3 working");
});

// How many times Ducky lists the agents, and reads a task, in some checks.
async function countReads(l: LeadWorld, checks: number) {
  const { orchestrators } = l.w.services;
  const [paseo] = orchestrators;
  const { inventory } = paseo;
  const { readTaskDetail } = l.w.services;
  const count = { lists: 0, tasks: 0 };
  paseo.inventory = (...asked) => {
    count.lists++;
    return inventory(...asked);
  };
  l.w.services.readTaskDetail = (...asked) => {
    count.tasks++;
    return readTaskDetail(...asked);
  };
  for (let i = 0; i < checks; i++) await l.w.observe();
  paseo.inventory = inventory;
  l.w.services.readTaskDetail = readTaskDetail;
  return count;
}

test("Ducky lists the agents once more only for a plan that needs it", async (t) => {
  const l = await leadWorld(t);
  const usual = (await countReads(l, 4)).lists;
  await l.propose([step(1)]);
  assert.equal((await countReads(l, 4)).lists, usual);
  await l.approve();
  await l.look();
  assert.ok((await countReads(l, 4)).lists > usual);
  await l.finish(1);
  assert.equal(await l.states(), "1 done");
  await l.propose([step(2), step(3, { after: after("step-2") })]);
  await l.approve();
  await l.look();
  await l.finish(2);
  await stop(l);
  await l.finish(3);
  assert.equal(await l.states(), "2 done, 3 done");
  assert.equal((await l.approved())!.state.kind, "stopped");
  assert.equal((await countReads(l, 4)).lists, usual);
});

test("A comparison that failed is not repeated at each check", async (t) => {
  const l = await leadWorld(t);
  await l.propose([step(1)]);
  l.more.tasksDown = true;
  l.w.pass(6);
  assert.equal((await countReads(l, 4)).tasks, 1);
  l.more.tasksDown = false;
  l.tasks.get(task(1))!.digest = "second";
  l.w.pass(6);
  await l.look();
  assert.deepEqual((await l.proposed())!.steps[0].changes, [
    "Its task changed.",
  ]);
});

test("A step keeps who chooses its reviewers as the owner approved it", async (t) => {
  const review = [2, 5].map(uuid);
  const l = await leadWorld(t, { openPR: true, review, final: lead });
  const choose = (chooses?: "lead") => setPlace(l.w, { in: "github", chooses });
  await l.propose([step(1), step(2, { after: after(["step-1", "finished"]) })]);
  await choose("lead");
  assert.equal((await l.approve()).status, 409);
  for (const { changes, chooses } of (await l.proposed())!.steps)
    assert.deepEqual(
      [changes, chooses],
      [["Who chooses its reviewers changed."], "lead"],
    );
  assert.equal((await l.approve()).status, 200);
  await l.look();
  await choose();
  await l.write(1);
  await l.look();
  const db = new DatabaseSync(l.w.dbPath, { readOnly: true });
  const runs = db.prepare("SELECT record FROM workflowRuns").all();
  db.close();
  assert.deepEqual(
    runs.map((r) => JSON.parse(String(r.record)).chooses),
    ["lead", "lead"],
  );
});

test("With one reviewer, nobody chooses the reviewers of a step", async (t) => {
  const l = await leadWorld(t, {
    openPR: true,
    review: [uuid(2)],
    final: lead,
  });
  await setPlace(l.w, { in: "github", chooses: "lead" });
  await l.propose([step(1)]);
  assert.equal((await l.proposed())!.steps[0].chooses, "all");
});
