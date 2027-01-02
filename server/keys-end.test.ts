import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { type CompletionEvent } from "../shared/schema/completions.ts";
import { opening } from "./branches.fixture.ts";
import { tested } from "./bug-tests.fixture.ts";
import { answers, asked, choosing, questions } from "./choices.fixture.ts";
import {
  asking,
  complete,
  finished,
  investigating,
  judges,
  judging,
} from "./completions.fixture.ts";
import { createContext } from "./context.ts";
import { approval, approving, readers } from "./designs.fixture.ts";
import {
  ask,
  checkers,
  checking,
  keyOf,
  mergeable,
  question,
  reportOf,
  sendsReport,
  verdictOf,
} from "./final.fixture.ts";
import { createKeyCleaner } from "./keys-end.ts";
import { readCall } from "../shared/call.ts";
import { newKey } from "./keys.ts";
import { hashOf } from "./leads.ts";
import { found, local } from "./local.fixture.ts";
import { leadWorld } from "./roadmaps.fixture.ts";
import { backUp } from "./storage/backups.ts";
import { openStores } from "./storage/index.ts";
import { inCompass, inGarden, inLesson } from "./outages.fixture.ts";
import { answer as unblock, looks, planned } from "./unblock.fixture.ts";
import { automatic, world, type World } from "./workflows.fixture.ts";

type Scene = Pick<World, "dbPath">;

const keysOf = ({ dbPath }: Scene) => dbPath.replace(/\.sqlite$/, "-keys");

const filesOf = (w: Scene) =>
  existsSync(keysOf(w)) ? readdirSync(keysOf(w)) : [];

const hasFile = (w: Scene, key: string) =>
  filesOf(w).some((name) =>
    readFileSync(join(keysOf(w), name), "utf8").includes(key),
  );

const header = (key: string) => `Authorization: Bearer ${key}\n`;

// The file that a start or a message of this key left.
function put(w: Scene, key = newKey(), content = header(key)) {
  mkdirSync(keysOf(w), { recursive: true });
  const name = crypto.randomUUID() + ".header";
  writeFileSync(join(keysOf(w), name), content);
  return key;
}

function storesOf(t: TestContext, w: Scene) {
  const stores = openStores(w.dbPath);
  t.after(() => stores.close());
  return stores;
}

// The removal alone, so that nothing else changes the records that a test wrote.
function removalOf(t: TestContext, w: World) {
  const ducky = createContext(w.services);
  t.after(() => ducky.close());
  const asked = { times: 0 };
  const listed = () => (asked.times++, ducky.directory());
  // Each new one can ask the tools at once.
  const fresh = () => {
    const clean = createKeyCleaner();
    return () => clean(ducky, listed);
  };
  return { ducky, asked, fresh };
}

const cleanerOf = (t: TestContext, w: World) => removalOf(t, w).fresh();

// Sets when the file of this key was written.
function writtenAt(w: Scene, key: string, at: number) {
  const name = filesOf(w).find((n) =>
    readFileSync(join(keysOf(w), n), "utf8").includes(key),
  )!;
  utimesSync(join(keysOf(w), name), new Date(at), new Date(at));
}

type Resting = Pick<
  World,
  "dbPath" | "end" | "observe" | "pass" | "set" | "state"
>;

// The file of one answer that Ducky has stays while its agent works and just after.
async function goesAfterRest(w: Resting, key: string, agent: string) {
  assert.ok(hasFile(w, key), "no file");
  w.set(agent, { status: "running" });
  w.pass(11);
  await w.observe();
  assert.ok(hasFile(w, key), "gone while its agent works");
  w.end(agent);
  await w.observe();
  assert.ok(hasFile(w, key), "gone just after");
  w.pass(11);
  await w.observe();
  assert.ok(!hasFile(w, key), "still there");
}

test("The file of a final check goes once Ducky has its answer", async (t) => {
  const w = await checking(t);
  const { prompt, id } = checkers(w).at(-1)!;
  const key = keyOf(prompt);
  const sent = await ask(w, verdictOf(w, question), key);
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  await goesAfterRest(w, key, id);
});

test("The file of a review goes once Ducky has it", async (t) => {
  const w = await local(t);
  await w.writes();
  await w.commits();
  const key = await w.reviewKey();
  assert.equal((await w.sends([], key)).status, 200);
  const step = (await w.task()).steps.find((s) => s.id === "review")!;
  await goesAfterRest(w, key, w.agent(step.requestId!));
});

test("The file of an answer to findings goes once Ducky has it", async (t) => {
  const w = await local(t);
  await w.writes();
  await w.commits();
  await w.reviews([found("The list is empty.")]);
  await w.observe();
  const key = w.fixKey();
  await w.fixes();
  // Ducky then asks the author to send the work.
  await w.observe();
  await goesAfterRest(w, key, w.author);
});

// The author got the message to open its pull request, which has the key of its report.
async function reporting(t: TestContext) {
  const n = await opening(t, { review: undefined });
  const { w } = n;
  return {
    w,
    key: keyOf(n.prompt),
    agent: w.agent(n.request.requestId),
    async report() {
      w.openPull(n.request, mergeable);
      const report = reportOf(w.state.pull!.headRefOid);
      const { status, body } = await sendsReport(w, n.prompt, report);
      assert.equal(status, 200, JSON.stringify(body));
    },
  };
}

test("The file of a report goes once Ducky has it", async (t) => {
  const { w, key, agent, report } = await reporting(t);
  await report();
  await goesAfterRest(w, key, agent);
});

test("The file of a review of a test goes once Ducky has it", async (t) => {
  const b = await tested(t);
  await b.begin({ pulls: 1 });
  await b.next();
  const { requestId } = b.last();
  const key = b.key();
  assert.equal((await b.review([found("The list is empty.")])).status, 200);
  await goesAfterRest(b.w, key, b.w.agent(requestId));
});

test("The file of a comparison goes once Ducky has it", async (t) => {
  const b = await tested(t);
  // With a second pull request, the test goes on after this answer.
  await b.begin({ pulls: 2 });
  await b.next();
  await b.review([found("The list is empty.")]);
  b.w.end(b.w.agent(b.last().requestId));
  await b.next();
  const { requestId } = b.last();
  const key = b.key();
  const sent = await b.compare(b.rowsOf(b.test().cases[0].pull));
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  await goesAfterRest(b.w, key, b.w.agent(requestId));
});

test("The file of a choice of reviewers goes once Ducky has it", async (t) => {
  const w = await choosing(t);
  await asked(w);
  const { prompt, id } = questions(w).at(-1)!;
  await answers(w, "Bot 5");
  await goesAfterRest(w, keyOf(prompt), id);
});

test("The file of a look at a blocked agent goes once Ducky has it", async (t) => {
  const l = await planned(t);
  l.stops();
  await l.look();
  const { prompt, id } = looks(l.w).at(-1)!;
  await unblock(l.w);
  await goesAfterRest(l.w, keyOf(prompt), id);
});

test("The file of a look at a design goes once Ducky has it", async (t) => {
  const s = await approving(t);
  await s.reading();
  const { prompt, id } = readers(s).at(-1)!;
  await s.answer(approval);
  await goesAfterRest(s, keyOf(prompt), id);
});

test("The file of a check of a result goes once Ducky has it", async (t) => {
  const e = await judging(t);
  const { prompt, id } = judges(e).at(-1)!;
  await e.judge({ answer: "keep", reason: "The code is left." });
  await goesAfterRest(e, keyOf(prompt), id);
});

// An agent that ends its turn with a question rests too.
async function waitsForItsAnswer(w: Resting, key: string, agent: string) {
  w.end(agent);
  await w.observe();
  w.pass(60);
  await w.observe();
  assert.ok(hasFile(w, key), "gone at rest");
  w.set(agent, { status: "running" });
  w.pass(60);
  await w.observe();
  assert.ok(hasFile(w, key), "gone at work");
}

async function goesAfterAMonth(w: Resting, key: string, agent: string) {
  w.end(agent);
  w.pass(31 * 24 * 60);
  await w.observe();
  assert.ok(!hasFile(w, key), "still there");
}

test("A writer that asked something can still send its report", async (t) => {
  const { w, key, agent, report } = await reporting(t);
  await waitsForItsAnswer(w, key, agent);
  await report();
});

test("A report that never comes loses its file after 30 days", async (t) => {
  const { w, key, agent } = await reporting(t);
  await goesAfterAMonth(w, key, agent);
});

async function fixing(t: TestContext) {
  const w = await local(t);
  await w.writes();
  await w.commits();
  await w.reviews([found("The list is empty.")]);
  await w.observe();
  return { w, key: w.fixKey() };
}

test("A fixer that asked something can still answer", async (t) => {
  const { w, key } = await fixing(t);
  await waitsForItsAnswer(w, key, w.author);
  await w.fixes();
});

test("Findings that nobody answers lose their file after 30 days", async (t) => {
  const { w, key } = await fixing(t);
  await goesAfterAMonth(w, key, w.author);
});

for (const status of ["failed", "done"] as const)
  test(`An agent without an answer that is ${status} ${status === "failed" ? "loses" : "keeps"} its file once its workflow is dismissed`, async (t) => {
    const w = await local(t);
    await w.writes();
    await w.commits();
    const key = await w.reviewKey();
    const step = (await w.task()).steps.find((s) => s.id === "review")!;
    w.end(w.agent(step.requestId!), { status });
    const clean = cleanerOf(t, w);
    w.pass(11);
    await clean();
    assert.ok(hasFile(w, key), "gone before the workflow is dismissed");
    storesOf(t, w).workflows.change(w.request.requestId, { dismissed: true });
    w.pass(11);
    await clean();
    assert.equal(hasFile(w, key), status === "done");
  });

test("A tool that does not answer removes nothing", async (t) => {
  const w = await checking(t);
  const { prompt, id } = checkers(w).at(-1)!;
  await ask(w, verdictOf(w, question), keyOf(prompt));
  w.end(id);
  w.state.down = ["paseo"];
  w.pass(11);
  await w.observe();
  assert.ok(hasFile(w, keyOf(prompt)));
});

test("A file that is held, or that Ducky did not name, stays, and a broken one goes", async (t) => {
  const w = await world(t);
  put(w, "a", "no header");
  writeFileSync(join(keysOf(w), "notes.header"), "no header");
  await w.observe();
  assert.deepEqual(filesOf(w), ["notes.header"]);
});

test("A conversation that another one replaces loses its file", async (t) => {
  const l = await leadWorld(t);
  await l.w.observe();
  assert.ok(hasFile(l.w, l.key));
  await l.ok("chats", l.talk({ replaces: l.conversation.id }));
  await l.w.observe();
  assert.ok(!hasFile(l.w, l.key));
  assert.equal(filesOf(l.w).length, 1);
});

test("A new message replaces the key of an end, and a completed task ends it", async (t) => {
  const e = await investigating(t);
  const first = keyOf(e.given());
  await e.ends(asking);
  await e.look();
  assert.ok(hasFile(e, first));
  await e.click("send", { text: "Yes, they do." });
  await e.look();
  const second = keyOf(e.given());
  assert.ok(!hasFile(e, first));
  await e.ends(finished);
  await e.look();
  assert.ok(hasFile(e, second), "gone during the check");
  await e.judge(complete);
  await e.look();
  assert.ok(!hasFile(e, second));
});

const at = () => new Date().toISOString();

test("The key of an end stays while Ducky checks, and counts again after over", async (t) => {
  const w = await world(t);
  const stores = storesOf(t, w);
  const clean = cleanerOf(t, w);
  const id = crypto.randomUUID();
  stores.completions.add({
    ...{ id, projectId: w.project.id, taskId: "example/app#1" },
    ...{ title: "Issue 1", createdAt: at(), events: [] },
  });
  const key = put(w);
  stores.completions.saveKey(id, hashOf(key));
  const note = (event: CompletionEvent) =>
    assert.ok(stores.completions.note(id, stores.completions.get(id)!, event));
  const requestId = crypto.randomUUID();
  for (const event of [
    { kind: "checking", at: at(), requestId, digest: "first" },
    { kind: "judged", at: at(), requestId, answer: "keep", reason: "Fine." },
    { kind: "over", at: at(), reason: "Newer work." },
  ] as const) {
    note(event);
    await clean();
    assert.ok(hasFile(w, key), "gone at " + event.kind);
  }
  note({ kind: "completed", at: at(), by: "you" });
  await clean();
  assert.ok(!hasFile(w, key));
});

// A work whose completion is over, which a correction of its goal opens again. With
// `workflow`, it keeps the one of the project.
async function overWork(t: TestContext, workflow?: true) {
  const w = await world(t);
  const approved = w.approved();
  const { requestId: work } = await w.launch(
    workflow ? approved : { ...approved, workflow: undefined },
  );
  const stores = storesOf(t, w);
  if (!stores.completions.get(work))
    stores.completions.add({
      ...{ id: work, projectId: w.project.id, taskId: "example/app#1" },
      ...{ title: "Issue 1", createdAt: at(), events: [] },
    });
  const note = (event: CompletionEvent) =>
    assert.ok(
      stores.completions.note(work, stores.completions.get(work)!, event),
    );
  note({ kind: "over", at: at(), reason: "Newer work." });
  return { w, work, stores, note, clean: cleanerOf(t, w) };
}

test("The key of a conversation of a task stays after over, until the task is completed", async (t) => {
  const { w, work, stores, note, clean } = await overWork(t);
  const id = crypto.randomUUID();
  stores.talks.add({
    ...{ id, work, projectId: w.project.id, title: "Issue 1" },
    ...{ orchestrator: "paseo", at: at(), actions: [] },
  });
  const key = put(w);
  stores.talks.saveKey(id, hashOf(key));
  await clean();
  assert.ok(hasFile(w, key));
  note({ kind: "completed", at: at(), by: "you" });
  await clean();
  assert.ok(!hasFile(w, key));
});

test("The key of a branch name stays after over, until its work is merged", async (t) => {
  const { w, work, stores, clean } = await overWork(t);
  const key = put(w);
  stores.branches.saveKey(work, hashOf(key), false);
  await clean();
  assert.ok(hasFile(w, key), "gone after over");
  const id = crypto.randomUUID();
  stores.talks.add({
    ...{ id, work, projectId: w.project.id, title: "Issue 1" },
    ...{ orchestrator: "paseo", at: at(), actions: [] },
  });
  stores.talks.end(id);
  await clean();
  assert.ok(!hasFile(w, key));
});

test("The key of a branch name stays while its pull request is closed", async (t) => {
  const w = await world(t);
  const { requestId } = await w.launch();
  const stores = storesOf(t, w);
  const clean = cleanerOf(t, w);
  const key = put(w);
  stores.branches.saveKey(requestId, hashOf(key), false);
  stores.workflows.change(requestId, {
    state: { kind: "stopped", step: "review", reason: "Closed.", closed: true },
  });
  await clean();
  assert.ok(hasFile(w, key));
});

test("The key of a lead stays while its teammate has another job", async (t) => {
  const l = await leadWorld(t);
  const clean = cleanerOf(t, l.w);
  await l.ok("bots", { type: "save", bots: [{ ...l.bot, kind: "assistant" }] });
  await clean();
  assert.ok(hasFile(l.w, l.key));
  await l.ok("bots", { type: "delete", id: l.bot.id });
  await clean();
  assert.ok(!hasFile(l.w, l.key));
});

test("After 30 days a file goes, but for a conversation that is open", async (t) => {
  const l = await leadWorld(t);
  const stores = storesOf(t, l.w);
  const { requestId } = await l.w.launch({
    ...l.w.approved(),
    workflow: undefined,
  });
  const key = put(l.w);
  stores.branches.saveKey(requestId, hashOf(key), true);
  const clean = cleanerOf(t, l.w);
  await clean();
  assert.ok(hasFile(l.w, key));
  l.w.pass(31 * 24 * 60);
  await clean();
  assert.ok(!hasFile(l.w, key));
  assert.ok(hasFile(l.w, l.key));
});

test("A restart keeps the files that count, and removes the others", async (t) => {
  const l = await leadWorld(t);
  const { w } = l;
  await w.restart();
  await w.observe();
  assert.ok(hasFile(w, l.key));
  assert.equal((await l.ask("GET")).status, 200);
  // One ended before the stop, and one during it.
  const before = put(w);
  await w.restart(() => storesOf(t, w).roadmaps.removeKey(l.conversation.id));
  await w.observe();
  assert.ok(!hasFile(w, before));
  assert.ok(!hasFile(w, l.key));
});

test("Nothing goes while an update restarts Ducky", async (t) => {
  const w = await world(t);
  const run = { active: true, step: "restart" };
  w.services.updates = {
    lastRun: () => run,
  } as unknown as World["services"]["updates"];
  const clean = cleanerOf(t, w);
  const key = put(w);
  await clean();
  assert.ok(hasFile(w, key));
  run.active = false;
  await clean();
  assert.ok(!hasFile(w, key));
});

test("An agent from before the update can still use its key", async (t) => {
  const l = await leadWorld(t);
  const key = "o".repeat(43);
  storesOf(t, l.w).roadmaps.saveKey(l.conversation.id, hashOf(key));
  await l.w.observe();
  const authorization = "Bearer " + key;
  const got = await l.ask("GET", undefined, { authorization });
  assert.equal(got.status, 200);
});

test("A copy of the database has no key, and no file goes with it", async (t) => {
  const l = await leadWorld(t);
  backUp(l.w.dbPath, "copy.sqlite");
  const copies = join(dirname(l.w.dbPath), "backups");
  for (const name of readdirSync(copies)) {
    assert.doesNotMatch(name, /header/);
    assert.ok(!readFileSync(join(copies, name)).includes(l.key));
  }
});

test("Without an answer, the work keeps its file while its agent only rests", async (t) => {
  const w = await world(t, automatic);
  const request = await w.launch();
  const key = keyOf(w.state.started[0].prompt);
  w.end(w.agent(request.requestId));
  w.pass(60);
  await w.observe();
  assert.ok(hasFile(w, key));
});

// A final check that Ducky has the answer of, and the message that asked for it.
async function answered(t: TestContext) {
  const w = await checking(t);
  const { prompt, id } = checkers(w).at(-1)!;
  const key = keyOf(prompt);
  const sent = await ask(w, verdictOf(w, question), key);
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  const stores = storesOf(t, w);
  const record = stores.projects.assignment(
    stores.checks.ownerOf(hashOf(key))!,
  )!;
  const old = () => writtenAt(w, key, Date.now() - 60 * 60_000);
  return { w, key, agent: id, record, old };
}

test("A file goes only once its agent rested since the message", async (t) => {
  const { w, key, agent, record, old } = await answered(t);
  const { fresh } = removalOf(t, w);
  const long = new Date(Date.parse(record.createdAt) - 60 * 60_000);
  const kept = async (why: string) => {
    await fresh()();
    assert.ok(hasFile(w, key), why);
  };
  old();
  // Its last change is older than the message, which is new.
  w.set(agent, { status: "done", updatedAt: long.toISOString() });
  await kept("gone just after the message");
  w.pass(11);
  old();
  w.set(agent, { status: "done", updatedAt: record.previousUpdate });
  await kept("gone before the agent got the message");
  w.set(agent, { status: "done" });
  await kept("gone just after the agent ended");
  w.pass(11);
  writtenAt(w, key, Date.now());
  await kept("gone while the file is new");
  old();
  await fresh()();
  assert.ok(!hasFile(w, key));
});

test("Ducky asks its tools at most once in 10 minutes, and only for a file", async (t) => {
  const { w, agent, old } = await answered(t);
  const { asked, fresh } = removalOf(t, w);
  const clean = fresh();
  w.set(agent, { status: "running" });
  await clean();
  assert.equal(asked.times, 0, "asked for a new file");
  old();
  await clean();
  await clean();
  assert.equal(asked.times, 1);
  w.pass(11);
  await clean();
  assert.equal(asked.times, 2);
});

test("A file stays when Ducky cannot look up its key", async (t) => {
  const w = await world(t);
  const { ducky, fresh } = removalOf(t, w);
  const key = put(w);
  ducky.findLead = () => {
    throw Error("private");
  };
  await fresh()();
  assert.ok(hasFile(w, key));
});

test("A file stays while its start is still under way", async (t) => {
  const w = await world(t);
  const { ducky, fresh } = removalOf(t, w);
  let during: number | undefined;
  w.state.answer = async () => {
    await fresh()();
    during = filesOf(w).length;
  };
  const key = newKey();
  const agent = { id: "a" } as Parameters<
    (typeof ducky.services.orchestrators)[number]["send"]
  >[0];
  w.state.agents.push({ id: "a" } as World["state"]["agents"][number]);
  await ducky.services.orchestrators[0].send(
    ...([agent, readCall(key, "/api/end"), async () => {}] as const),
    { none: "the message of this test" },
  );
  assert.equal(during, 1);
  // No record has this key, so it goes afterwards.
  await fresh()();
  assert.equal(filesOf(w).length, 0);
});

test("The key of a branch name goes once its workflow is dismissed", async (t) => {
  const { w, work, stores, clean } = await overWork(t, true);
  const key = put(w);
  stores.branches.saveKey(work, hashOf(key), false);
  await clean();
  assert.ok(hasFile(w, key));
  stores.workflows.change(work, { dismissed: true });
  await clean();
  assert.ok(!hasFile(w, key));
});

// Their lookup asks for the project, which the owner can remove and add again.
for (const scene of [inLesson, inGarden, inCompass])
  test(`The file of a key stays while its agent works: ${scene.name}`, async (t) => {
    const scened = await scene(t);
    // Each of these scenes is a whole world.
    const w = scened.w as World;
    const [, path, sent] = scened.asked.find(([, , headers]) => headers)!;
    const key = sent!.authorization!.slice("Bearer ".length);
    const agent = w.agent(w.state.started.at(-1)!.requestId);
    const kept = async (why: string, minutes: number) => {
      w.pass(minutes);
      await w.observe();
      assert.ok(hasFile(w, key), why);
    };
    await kept("gone while its agent works", 0);
    const post = async (to: string, body: object) =>
      assert.equal((await w.post(to, body)).status, 200);
    await post("projects/remove", { sourceId: w.root });
    // Right after the start. Later, Ducky stops the work without its project.
    await kept("gone without its project", 0);
    await post("projects", {
      ...{ sourceId: w.root, workspaceId: w.root },
      tasks: { tracker: "github" },
    });
    assert.equal((await ask(w, undefined, key, path)).status, 200);
    await kept("gone while its agent still works", 11);
    w.end(agent);
    for (let i = 0; i < 3; i++) {
      w.pass(11);
      await w.observe();
    }
    assert.ok(!hasFile(w, key), "still there after its work stopped");
  });
