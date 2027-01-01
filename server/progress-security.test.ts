import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { progressLabel } from "../shared/progress.ts";
import {
  answer,
  checkers,
  merge,
  mergeable,
  setMerger,
} from "./final.fixture.ts";
import {
  automatic,
  byHand,
  lead,
  review,
  uuid,
  world,
  type World,
} from "./workflows.fixture.ts";
import { guarded } from "./guarded.fixture.ts";

const found = "A visitor can read every invoice.";
const none = "I checked the sign-in.\n\nOlder problems: none";
const some = `${found}\n\nOlder problems: some`;

// Bot 2 reviews the code before the Guardian, unless the Guardian is alone.
async function team(t: TestContext, alone = false) {
  const review = alone ? undefined : [uuid(2)];
  const w = await world(t, { ...automatic, review });
  await guarded(w);
  return w;
}

const label = async (w: World, id: string) =>
  progressLabel((await w.read()).agents.find((a) => a.id === id)!);

// Long enough for its agent to be at rest.
async function rest(w: World, minutes = 3) {
  w.pass(minutes);
  await w.observe();
}

// The Guardian ends alone in its workflow, with this answer.
async function reviewed(t: TestContext, text?: string) {
  const w = await team(t, true);
  const request = await w.reviewing();
  const id = review(request);
  if (text !== undefined) w.state.answers[id] = text;
  w.end(id);
  await rest(w);
  return { w, id, request };
}

test("An older problem needs the owner, who hears of it once", async (t) => {
  const { w, id } = await reviewed(t, some);
  assert.equal(await label(w, id), "Needs you");
  assert.deepEqual(await w.news(), ["agent-finished", "workflow-ready"]);
  await w.observe();
  await w.restart();
  await w.observe();
  assert.equal(await label(w, id), "Needs you");
  assert.deepEqual(await w.news(), ["agent-finished", "workflow-ready"]);
});

test("Without an older problem, only the workflow speaks", async (t) => {
  const { w, id } = await reviewed(t, none);
  assert.notEqual(await label(w, id), "Needs you");
  assert.deepEqual(await w.news(), ["workflow-ready"]);
});

test("A review that does not say if there is an older problem needs the owner", async (t) => {
  const { w, id } = await reviewed(t, "I checked the sign-in.");
  assert.equal(await label(w, id), "Needs you");
});

test("An answer is read once for each end, and its text stays with its agent", async (t) => {
  const { w, id } = await reviewed(t, some);
  await w.observe();
  await w.observe();
  assert.deepEqual(w.state.answered, [id]);
  assert.ok(!JSON.stringify(await w.read()).includes(found));
  const db = new DatabaseSync(w.dbPath, { readOnly: true });
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table'")
    .all();
  for (const { name } of tables)
    assert.ok(
      !JSON.stringify(db.prepare(`SELECT * FROM "${name}"`).all()).includes(
        found,
      ),
      String(name),
    );
  db.close();
  // It answers again, so there is another end.
  w.set(id, { status: "running" });
  await w.observe();
  w.state.answers[id] = none;
  w.end(id);
  await rest(w);
  assert.deepEqual(w.state.answered, [id, id]);
  assert.equal(await label(w, id), "To read");
});

test("One failed read is no alarm, and Ducky asks again at the next refresh", async (t) => {
  const { w, id } = await reviewed(t);
  assert.deepEqual(w.state.answered, [id]);
  w.state.answers[id] = none;
  await w.observe();
  await w.observe();
  assert.deepEqual(w.state.answered, [id, id]);
  assert.notEqual(await label(w, id), "Needs you");
  assert.deepEqual(await w.news(), ["workflow-ready"]);
});

test("An answer that cannot be read twice needs the owner, until Ducky has it", async (t) => {
  const { w, id } = await reviewed(t);
  await w.observe();
  await w.observe();
  assert.equal(await label(w, id), "Needs you");
  assert.deepEqual(w.state.answered, [id, id]);
  w.state.answers[id] = none;
  w.pass(6);
  await w.observe();
  await w.observe();
  assert.deepEqual(w.state.answered, [id, id, id]);
  assert.notEqual(await label(w, id), "Needs you");
});

test("A slow tool does not hold back a refresh, and its answer still counts", async (t) => {
  let give!: (text: string) => void;
  const slow = new Promise<string>((resolve) => (give = resolve));
  const w = await team(t, true);
  const id = review(await w.reviewing());
  w.state.answers[id] = slow;
  w.end(id);
  // It would wait forever for an answer that does not come.
  await rest(w);
  await w.observe();
  assert.deepEqual(w.state.answered, [id]);
  assert.notEqual(await label(w, id), "Needs you");
  // The workflow spoke for the review, and says nothing about this.
  assert.deepEqual(await w.news(), ["workflow-ready"]);
  give(some);
  await w.observe();
  await w.observe();
  assert.equal(await label(w, id), "Needs you");
  assert.deepEqual(await w.news(), ["workflow-ready", "agent-finished"]);
});

// The owner asks something, and the agent ends again with this answer.
async function ask(w: World, id: string, text: string) {
  w.set(id, { status: "running" });
  await w.observe();
  w.state.answers[id] = text;
  w.end(id);
  await rest(w);
  await w.observe();
}

const elsewhere = "The sign-in is in one file.";

test("A question to the agent after its review is no alarm, also after a restart", async (t) => {
  const { w, id } = await reviewed(t, none);
  await ask(w, id, elsewhere);
  assert.equal(await label(w, id), "To read");
  await w.restart();
  await ask(w, id, elsewhere);
  assert.equal(await label(w, id), "To read");
  await ask(w, id, some);
  assert.equal(await label(w, id), "Needs you");
});

test("A question to the agent just after its review is no alarm either", async (t) => {
  const w = await team(t, true);
  const id = review(await w.reviewing());
  w.state.answers[id] = none;
  w.end(id);
  await w.observe();
  await ask(w, id, elsewhere);
  assert.notEqual(await label(w, id), "Needs you");
});

test("An answer to a question that cannot be read is no alarm after a review that found none", async (t) => {
  const { w, id } = await reviewed(t, none);
  w.set(id, { status: "running" });
  await w.observe();
  delete w.state.answers[id];
  w.end(id);
  await rest(w);
  await w.observe();
  await w.observe();
  assert.ok(w.state.answered.length > 2);
  assert.notEqual(await label(w, id), "Needs you");
});

test("A review that never says if there is an older problem still needs the owner after a question", async (t) => {
  const { w, id } = await reviewed(t, "I checked the sign-in.");
  assert.equal(await label(w, id), "Needs you");
  await ask(w, id, elsewhere);
  assert.equal(await label(w, id), "Needs you");
});

test("A problem that was found still needs the owner after a question, until the owner reads the answer", async (t) => {
  const { w, id } = await reviewed(t, some);
  await ask(w, id, elsewhere);
  assert.equal(await label(w, id), "Needs you");
  await w.restart();
  await ask(w, id, elsewhere);
  assert.equal(await label(w, id), "Needs you");
  w.state.agents.find((a) => a.id === id)!.unread = false;
  await w.observe();
  assert.notEqual(await label(w, id), "Needs you");
});

test("A question just after the review does not hide a problem that the owner never saw", async (t) => {
  const w = await team(t, true);
  const id = review(await w.reviewing());
  w.state.answers[id] = some;
  w.end(id);
  await w.observe();
  assert.notEqual(await label(w, id), "Needs you");
  await ask(w, id, elsewhere);
  assert.equal(await label(w, id), "Needs you");
});

test("A problem that was found is not forgotten when its answer cannot be read after a restart", async (t) => {
  const { w, id } = await reviewed(t, some);
  delete w.state.answers[id];
  await w.restart();
  await w.observe();
  await w.observe();
  await w.observe();
  const { progress } = (await w.read()).agents.find((a) => a.id === id)!;
  assert.equal(progress!.kind, "needs-you");
  assert.match(JSON.stringify(progress), /Ducky could not read/);
});

test("While its tool is silent, nobody knows if the review ended", async (t) => {
  const w = await team(t, true);
  const id = review(await w.reviewing());
  w.state.answers[id] = some;
  const { orchestrator } = (await w.read()).agents.find((a) => a.id === id)!;
  w.state.down = [orchestrator];
  w.end(id);
  await rest(w);
  assert.deepEqual(w.state.answered, []);
  w.state.down = [];
  await rest(w);
  assert.equal(await label(w, id), "Needs you");
});

test("Once the owner read the answer or finished the agent, nothing more is needed", async (t) => {
  const { w, id } = await reviewed(t, some);
  const { updatedAt } = (await w.read()).agents.find((a) => a.id === id)!;
  const marked = (finished: boolean) =>
    w.post("finished", { agentId: id, updatedAt, finished });
  assert.equal((await marked(true)).status, 200);
  assert.equal(await label(w, id), "Finished");
  assert.equal((await marked(false)).status, 200);
  assert.equal(await label(w, id), "Needs you");
  w.state.agents.find((a) => a.id === id)!.unread = false;
  await w.observe();
  assert.notEqual(await label(w, id), "Needs you");
});

test("The label waits until its agent has rested, and the answer is read once", async (t) => {
  const w = await team(t);
  const request = await w.reviewing();
  const id = review(request, 1);
  w.state.answers[id] = some;
  w.end(id);
  await rest(w, 1);
  assert.equal(await label(w, id), "In a workflow");
  await rest(w);
  assert.equal(await label(w, id), "Needs you");
  assert.deepEqual(w.state.answered, [id]);
});

test("An answer that has no line yet is read again after the rest", async (t) => {
  const w = await team(t);
  const id = review(await w.reviewing(), 1);
  w.state.answers[id] = "I still read the code.";
  w.end(id);
  await rest(w, 1);
  await w.observe();
  assert.deepEqual(w.state.answered, [id]);
  w.state.answers[id] = none;
  await rest(w);
  await w.observe();
  assert.deepEqual(w.state.answered, [id, id]);
  assert.notEqual(await label(w, id), "Needs you");
});

test("A review that the owner started by hand says it too, with one notification", async (t) => {
  const w = await team(t, true);
  const work = await w.launch({ ...w.approved(), workflow: undefined });
  w.write(work);
  w.openPull(work);
  await w.observe();
  const before = await w.news();
  const { requestId } = await byHand(w, "security-reviewer");
  const id = w.agent(requestId);
  await w.observe();
  w.state.answers[id] = some;
  w.end(id);
  await w.observe();
  assert.equal(await label(w, id), "To read");
  await rest(w);
  assert.equal(await label(w, id), "Needs you");
  assert.deepEqual(await w.news(), [...before, "agent-finished"]);
});

test("Another review never has its answer read", async (t) => {
  const w = await world(t, automatic);
  const request = await w.reviewing();
  w.end(review(request));
  await rest(w);
  assert.deepEqual(w.state.answered, []);
});

test("A problem of the default branch still needs the owner after Ducky merged the pull request", async (t) => {
  const w = await world(t, {
    ...{ ...automatic, review: [uuid(2)], final: lead },
  });
  await guarded(w);
  w.sql("INSERT INTO merges VALUES (?,?)", "example/app", "squash");
  await setMerger(w, "lead");
  const request = await w.reviewing(mergeable);
  const id = review(request, 1);
  w.state.answers[id] = some;
  w.end(id);
  await rest(w);
  // The other reviewer still works, so the workflow goes on.
  assert.equal(await w.at(), "waiting review");
  assert.equal(await label(w, id), "Needs you");
  assert.deepEqual(await w.news(), ["agent-finished"]);
  w.end(review(request));
  await rest(w);
  assert.equal(checkers(w).length, 1);
  await answer(w, merge);
  await w.observe();
  await w.observe();
  assert.equal(w.state.merges.length, 1);
  assert.equal(await label(w, id), "Needs you");
  assert.deepEqual(await w.news(), ["agent-finished", "workflow-merged"]);
});

test("A stop of the workflow does not hide what one of its reviewers found", async (t) => {
  const w = await team(t);
  const request = await w.reviewing();
  await w.post("workflows", { type: "stop", id: request.requestId });
  const [first, second] = [review(request), review(request, 1)];
  w.state.answers[second] = some;
  w.end(second);
  w.end(first);
  await w.observe();
  // One of them speaks for both, until the Guardian has more to say.
  assert.deepEqual(await w.news(), ["agent-finished"]);
  await rest(w);
  await w.observe();
  assert.equal(await label(w, second), "Needs you");
  assert.deepEqual(await w.news(), ["agent-finished", "agent-finished"]);
  const items = (await w.read()).activity!.map((a) => a.item);
  assert.ok(items.includes("Agent:" + second));
});
