import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { folder } from "../../testing/folder.ts";
import {
  type OwnQuestion,
  type OwnStart,
  type ProjectEvent,
} from "../../shared/schema/own-bots.ts";
import { ownWorld, reader } from "../own-bots.fixture.ts";
import { uuid } from "../workflows.fixture.ts";
import { backUp, restore } from "./backups.ts";
import { formatOf } from "./format.ts";
import { openStores } from "./index.ts";

const projectId = uuid(1);

const event = (n: number): ProjectEvent => ({
  ...{ kind: "task-new", task: "example/app#" + n, title: "Issue " + n },
  causes: [],
});

const question = (more: Partial<OwnQuestion> = {}): OwnQuestion => ({
  ...{ id: uuid(5), projectId, createdAt: new Date().toISOString() },
  ...{ events: [1], bots: [], subjects: {} },
  state: { kind: "working", at: new Date().toISOString() },
  ...more,
});

const start = (n: number, events: number[]): OwnStart => ({
  ...{ id: uuid(n), projectId, botId: reader, on: "project", by: "chief" },
  ...{ why: "It fits.", events, causes: [reader] },
  ...{ createdAt: new Date().toISOString(), state: { kind: "asks" } },
});

const database = () => join(folder("db"), "ducky.sqlite");

test("The same state adds no second event, and a state that comes back does", (t) => {
  const stores = openStores(database());
  t.after(() => stores.close());
  const { ownBots } = stores;
  const note = (state: string) =>
    ownBots.note(
      projectId,
      [{ subject: "ci:7", state, event: event(1) }],
      [],
      Date.now(),
    );
  for (const state of ["failed", "failed", "passed", "failed"]) note(state);
  assert.equal(ownBots.newestEvent(projectId), 3);
  assert.equal(ownBots.states(projectId).get("ci:7")!.turn, 3);
});

test("An answer and its starts are saved together or not at all", (t) => {
  const stores = openStores(database());
  t.after(() => stores.close());
  const { ownBots } = stores;
  ownBots.ask(question(), 1);
  assert.equal(ownBots.cursor(projectId), 1);
  const answered = question({
    answer: { starts: [], no: [] },
    state: { kind: "answered", at: new Date().toISOString() },
  });
  // The second one uses an event that the first one used.
  assert.throws(() => ownBots.take([start(10, [1]), start(11, [1])], answered));
  assert.equal(ownBots.questions.get(uuid(5))!.answer, undefined);
  assert.deepEqual(ownBots.starts.open(), []);
  assert.equal(ownBots.usedBy(reader).size, 0);
  ownBots.take([start(10, [1])], answered);
  assert.deepEqual([...ownBots.usedBy(reader)], [1]);
  assert.equal(ownBots.starts.open().length, 1);
});

test("A new installation asks before each start, and a used one does not", () => {
  const path = database();
  const first = openStores(path);
  assert.equal(first.ownBots.asks(), true);
  first.close();
  // It stays, also once Ducky was used.
  const again = openStores(path);
  assert.equal(again.ownBots.asks(), true);
  again.close();
  const used = database();
  const before = openStores(used);
  before.projects.enable("/app");
  before.close();
  const db = new DatabaseSync(used);
  // As the release before this one left it.
  db.exec("DROP TABLE ownDefaults");
  db.close();
  const after = openStores(used);
  assert.equal(after.ownBots.asks(), false);
  after.close();
});

test("A bot with a job of the owner needs a newer release, and survives a restart", async (t) => {
  const o = await ownWorld(t, { jobs: {} });
  const format = () => {
    const db = new DatabaseSync(o.w.dbPath, { readOnly: true });
    const found = formatOf(db);
    db.close();
    return found;
  };
  assert.ok(format() < 38);
  await o.save(reader, {
    ...{ when: "A new task comes in.", on: "task", writes: true },
    ...{ asks: true, perDay: 3 },
  });
  assert.equal(format(), 38);
  await o.w.restart();
  const saved = (await o.w.read()).bots!.find((b) => b.id === reader)!;
  assert.equal(saved.job!.perDay, 3);
  assert.equal(saved.instructions, "Write what is missing.");
});

test("A restore of an older copy starts nothing twice", async (t) => {
  const o = await ownWorld(t);
  const copy = "copy.sqlite";
  backUp(o.w.dbPath, copy);
  assert.equal(basename(copy), copy);
  const id = o.newTask();
  await o.look();
  await o.answer();
  const [before] = [await o.last()];
  assert.equal(before.state.kind, "working");
  await o.own({ type: "pause", bot: reader, paused: true });
  await o.w.restart(() => restore(o.w.dbPath, copy));
  assert.deepEqual((await o.shown()).paused, [reader]);
  await o.own({ type: "pause", bot: reader, paused: false });
  o.w.pass(60);
  await o.look();
  assert.equal(o.choosers().length, 1);
  assert.equal(o.launched().length, 1);
  assert.deepEqual(
    o.events().map((e) => e.task),
    [id, before.taskId],
  );
  // The numbers go on, so no cursor hides an event.
  const next = o.newTask();
  await o.look();
  assert.equal(o.events().at(-1)!.task, next);
  assert.equal(o.choosers().length, 2);
});
